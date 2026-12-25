import { BadRequestException, ForbiddenException } from '@nestjs/common';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import * as zlib from 'zlib';
import { checkUploadsAccess } from '../session/uploads-access-guard';
import {
  buildStoredName,
  deleteStoredFile,
  detectUpload,
  getTenantDir,
  getVerifiedOrgId,
  isActiveSvg,
  isValidOrgId,
  resolveStoredPath,
  safeExtension,
  saveTenantBuffer,
  saveTenantFileFromDisk, isSvgName } from './tenant-uploads';

// Real file signatures (first bytes), padded like a small real file.
const pad = (head: number[] | string, total = 64): Buffer => {
  const h = typeof head === 'string' ? Buffer.from(head, 'latin1') : Buffer.from(head);
  return Buffer.concat([h, Buffer.alloc(Math.max(0, total - h.length), 0x41)]);
};
const PNG = pad([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const JPG = pad([0xff, 0xd8, 0xff, 0xe0]);
const GIF = pad('GIF89a');
const WEBP = pad('RIFF\x24\x00\x00\x00WEBPVP8 ');
const PDF = pad('%PDF-1.7\n');
const DOCX = pad('PK\x03\x04\x14\x00\x00\x00\x08\x00[Content_Types].xml word/document.xml');
const XLSX = pad('PK\x03\x04\x14\x00\x00\x00\x08\x00[Content_Types].xml xl/workbook.xml');
const PPTX = pad('PK\x03\x04\x14\x00\x00\x00\x08\x00[Content_Types].xml ppt/presentation.xml');
const ZIP = pad('PK\x03\x04\x14\x00\x00\x00\x08\x00readme.txt');
const OLE = pad([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
const SVG = Buffer.from('<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" width="10" height="10"><path d="M0 0h10v10z"/></svg>');
const EXE = pad('MZ\x90\x00\x03\x00\x00\x00\x00\x00');

describe('isValidOrgId / getVerifiedOrgId', () => {
  it('accepts plain positive whole numbers only', () => {
    for (const ok of [1, 212, '212', 999999]) expect(isValidOrgId(ok)).toBe(true);
    for (const bad of [0, -1, 1.5, NaN, '0212', '0', '2e2', '212/..', '', ' 212', null, undefined, {}, [], '../1']) {
      expect(isValidOrgId(bad as any)).toBe(false);
    }
  });

  it('takes the org id from authContext only', () => {
    expect(getVerifiedOrgId({ authContext: { organizationId: 212 } })).toBe(212);
    expect(getVerifiedOrgId({ authContext: { organizationId: '212' } })).toBe(212);
  });

  it('refuses (403) when there is no verified organization', () => {
    for (const req of [{}, { authContext: {} }, { authContext: { organizationId: undefined } }, { authContext: { organizationId: '../1' } }, undefined as any]) {
      expect(() => getVerifiedOrgId(req)).toThrow(ForbiddenException);
    }
  });

  it('ignores an org id sent in the body or query', () => {
    const req: any = { body: { organizationId: 1 }, query: { orgId: 1 }, authContext: { organizationId: 212 } };
    expect(getVerifiedOrgId(req)).toBe(212);
    expect(() => getVerifiedOrgId({ body: { organizationId: 1 } } as any)).toThrow(ForbiddenException);
  });
});

describe('detectUpload — type is decided by the real content', () => {
  it.each([
    ['PNG', PNG, 'images', 'png'],
    ['JPEG', JPG, 'images', 'jpg'],
    ['GIF', GIF, 'images', 'gif'],
    ['WEBP', WEBP, 'images', 'webp'],
    ['SVG', SVG, 'images', 'svg'],
    ['PDF', PDF, 'documents', 'pdf'],
    ['DOCX', DOCX, 'documents', 'docx'],
    ['XLSX', XLSX, 'documents', 'xlsx'],
    ['PPTX', PPTX, 'documents', 'pptx'],
    ['old Office', OLE, 'documents', 'doc'],
    ['plain zip', ZIP, 'other', 'zip'],
    ['exe', EXE, 'other', 'bin'],
  ])('%s', (_n, buf, kind, ext) => {
    expect(detectUpload(buf as Buffer)).toEqual({ kind, ext });
  });

  it('the name and the browser type cannot change the folder', () => {
    expect(detectUpload(EXE, 'photo.png')).toEqual({ kind: 'other', ext: 'png' }); // content is not an image
    expect(detectUpload(PNG, 'report.pdf')).toEqual({ kind: 'images', ext: 'png' }); // content decides, name ignored
    expect(detectUpload(PDF, 'evil.html')).toEqual({ kind: 'documents', ext: 'pdf' });
  });

  it('plain text: csv/txt are documents, everything else is other', () => {
    const text = Buffer.from('a,b,c\n1,2,3\n');
    expect(detectUpload(text, 'data.csv')).toEqual({ kind: 'documents', ext: 'csv' });
    expect(detectUpload(text, 'notes.txt')).toEqual({ kind: 'documents', ext: 'txt' });
    expect(detectUpload(text, 'x.log')).toEqual({ kind: 'other', ext: 'log' });
    expect(detectUpload(text)).toEqual({ kind: 'other', ext: 'txt' });
  });

  it('html / script / dangerous names never keep their extension', () => {
    const html = Buffer.from('<html><script>alert(1)</script></html>');
    for (const name of ['a.html', 'a.htm', 'a.js', 'a.php', 'a.exe', 'a.svg', 'a.xml', 'a.HTML']) {
      const d = detectUpload(html, name);
      expect(d.kind).toBe('other');
      expect(['html', 'htm', 'js', 'php', 'exe', 'svg', 'xml']).not.toContain(d.ext);
    }
  });

  it('empty and binary-unknown content is other/bin', () => {
    expect(detectUpload(Buffer.alloc(0))).toEqual({ kind: 'other', ext: 'bin' });
    expect(detectUpload(Buffer.from([0, 1, 2, 3, 4]), 'weird.dat')).toEqual({ kind: 'other', ext: 'dat' });
  });
});

describe('safeExtension / buildStoredName', () => {
  it('keeps only short plain extensions', () => {
    expect(safeExtension('Report.PDF')).toBe('pdf');
    expect(safeExtension('a.b.docx')).toBe('docx');
    expect(safeExtension('x')).toBeNull();
    expect(safeExtension('x.')).toBeNull();
    expect(safeExtension('x.p h p')).toBeNull();
    expect(safeExtension('x.verylongextension')).toBeNull();
    expect(safeExtension('..\\..\\evil.html')).toBeNull();
    expect(safeExtension(undefined)).toBeNull();
  });

  it('builds a safe, unique name from the prefix', () => {
    const a = buildStoredName('policy', 'pdf');
    const b = buildStoredName('policy', 'pdf');
    expect(a).toMatch(/^policy-\d+-[0-9a-f]{12}\.pdf$/);
    expect(a).not.toBe(b);
    expect(buildStoredName('../../etc/passwd', 'png')).toMatch(/^etcpasswd-\d+-[0-9a-f]{12}\.png$/);
    expect(buildStoredName('', 'png')).toMatch(/^file-/);
    expect(buildStoredName('x', '../x')).toMatch(/\.bin$/);
    expect(buildStoredName('a'.repeat(100), 'png').split('-')[0].length).toBe(30);
  });
});

describe('getTenantDir', () => {
  it('builds <root>/<orgId>/<kind> and refuses bad input', () => {
    expect(getTenantDir(212, 'images', '/r')).toBe(path.join('/r', '212', 'images'));
    expect(() => getTenantDir('../1', 'images', '/r')).toThrow(ForbiddenException);
    expect(() => getTenantDir(212, '../x' as any, '/r')).toThrow(BadRequestException);
  });
});

describe('saving files', () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'tenant-uploads-'));
  });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  it('writes into uploads/<orgId>/<kind> and returns the path to store', async () => {
    const r = await saveTenantBuffer(PNG, { orgId: 212, prefix: 'logo', originalName: 'My Logo.png', root });
    expect(r.kind).toBe('images');
    expect(r.storedPath).toMatch(/^\/uploads\/212\/images\/logo-\d+-[0-9a-f]{12}\.png$/);
    expect(r.absolutePath).toBe(path.join(root, '212', 'images', path.basename(r.storedPath)));
    expect(fs.readFileSync(r.absolutePath).equals(PNG)).toBe(true);
    expect(r.size).toBe(PNG.length);
  });

  it('puts documents and other files in their own folders', async () => {
    expect((await saveTenantBuffer(PDF, { orgId: 7, root })).storedPath).toMatch(/^\/uploads\/7\/documents\/.+\.pdf$/);
    expect((await saveTenantBuffer(ZIP, { orgId: 7, root })).storedPath).toMatch(/^\/uploads\/7\/other\/.+\.zip$/);
  });

  it('ignores a hostile file name', async () => {
    const r = await saveTenantBuffer(PNG, { orgId: 5, originalName: '../../../evil.php', prefix: '../../x', root });
    expect(path.dirname(r.absolutePath)).toBe(path.join(root, '5', 'images'));
    expect(r.storedPath).toMatch(/^\/uploads\/5\/images\/x-\d+-[0-9a-f]{12}\.png$/);
  });

  it('never writes outside the tenant folder for a bad org id', async () => {
    for (const orgId of ['../1', '0212', 0, -5, '212/../1']) {
      await expect(saveTenantBuffer(PNG, { orgId: orgId as any, root })).rejects.toThrow(ForbiddenException);
    }
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it('enforces size, empty, and allowed kinds', async () => {
    await expect(saveTenantBuffer(PNG, { orgId: 1, root, maxBytes: 10 })).rejects.toThrow('too large');
    await expect(saveTenantBuffer(Buffer.alloc(0), { orgId: 1, root })).rejects.toThrow('empty');
    await expect(saveTenantBuffer(PDF, { orgId: 1, root, allowedKinds: ['images'] })).rejects.toThrow('not allowed');
    await expect(saveTenantBuffer(EXE, { orgId: 1, root, originalName: 'logo.png', allowedKinds: ['images'] })).rejects.toThrow('not allowed');
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it('allowedExtensions is stricter than allowedKinds', async () => {
    const only = { orgId: 1, root, allowedExtensions: ['pdf', 'png', 'jpg'] };
    expect((await saveTenantBuffer(PDF, only)).ext).toBe('pdf');
    expect((await saveTenantBuffer(PNG, only)).ext).toBe('png');
    await expect(saveTenantBuffer(DOCX, only)).rejects.toThrow('not allowed');
    await expect(saveTenantBuffer(SVG, only)).rejects.toThrow('not allowed');
    await expect(saveTenantBuffer(EXE, { ...only, originalName: 'a.pdf' })).rejects.toThrow('not allowed');
    expect(fs.readdirSync(path.join(root, '1')).sort()).toEqual(['documents', 'images']);
  });

  // SVG is never accepted: see the 'SVG is never accepted' block below.

  it('every save gets a new name (no overwrite)', async () => {
    const a = await saveTenantBuffer(PNG, { orgId: 1, prefix: 'a', root });
    const b = await saveTenantBuffer(PNG, { orgId: 1, prefix: 'a', root });
    expect(a.storedPath).not.toBe(b.storedPath);
    expect(fs.readdirSync(path.join(root, '1', 'images'))).toHaveLength(2);
  });

  describe('from a temporary file on disk', () => {
    const temp = () => path.join(root, 'tmp-upload.bin');

    it('moves it into the tenant folder and removes the temp file', async () => {
      fs.writeFileSync(temp(), PDF);
      const r = await saveTenantFileFromDisk(temp(), { orgId: 212, prefix: 'policy', originalName: 'p.pdf', root });
      expect(r.storedPath).toMatch(/^\/uploads\/212\/documents\/policy-.+\.pdf$/);
      expect(fs.readFileSync(r.absolutePath).equals(PDF)).toBe(true);
      expect(fs.existsSync(temp())).toBe(false);
    });

    it('removes the temp file when the content is refused', async () => {
      fs.writeFileSync(temp(), EXE);
      await expect(saveTenantFileFromDisk(temp(), { orgId: 1, root, allowedKinds: ['images'] })).rejects.toThrow(BadRequestException);
      expect(fs.existsSync(temp())).toBe(false);
      expect(fs.existsSync(path.join(root, '1'))).toBe(false);
    });

    it('removes the temp file when the org id is bad', async () => {
      fs.writeFileSync(temp(), PNG);
      await expect(saveTenantFileFromDisk(temp(), { orgId: '../x' as any, root })).rejects.toThrow(ForbiddenException);
      expect(fs.existsSync(temp())).toBe(false);
    });
  });
});

describe('resolveStoredPath', () => {
  const root = path.resolve('/srv/app/uploads');
  const r = (p: any, orgId?: any) => resolveStoredPath(p, { orgId, root });

  it('understands every format already stored in the database', () => {
    const want = path.join(root, 'policy_documents', 'a.pdf');
    for (const p of ['/uploads/policy_documents/a.pdf', 'uploads/policy_documents/a.pdf', 'uploads\\policy_documents\\a.pdf', '\\uploads\\policy_documents\\a.pdf', ' /uploads/policy_documents/a.pdf ', '/uploads//policy_documents/./a.pdf']) {
      expect(r(p)).toBe(want);
    }
    expect(r('/uploads/Zoom.svg')).toBe(path.join(root, 'Zoom.svg'));
    expect(r('/uploads/asset-image/Screenshot (5).png')).toBe(path.join(root, 'asset-image', 'Screenshot (5).png'));
  });

  it('refuses traversal and anything outside uploads/', () => {
    for (const p of ['/uploads/../secret.txt', '/uploads/a/../../etc/passwd', 'uploads\\..\\x', '/uploads/x\0.png', '../uploads/x', '/etc/passwd', 'uploads', '/uploads', '', '   ', '/other/uploads/x.png', '/uploads/212/../213/a.png']) {
      expect(r(p, 212)).toBeNull();
    }
    for (const bad of [null, undefined, 5, {}, [], ['/uploads/a']]) expect(r(bad)).toBeNull();
  });

  it('tenant folder: only the caller\'s own organization', () => {
    expect(r('/uploads/212/images/a.png', 212)).toBe(path.join(root, '212', 'images', 'a.png'));
    expect(r('/uploads/212/images/a.png', '212')).toBe(path.join(root, '212', 'images', 'a.png'));
    expect(r('/uploads/213/images/a.png', 212)).toBeNull();
    expect(r('/uploads/212/images/a.png')).toBeNull(); // no verified org: refuse
    expect(r('/uploads/0212/images/a.png', 212)).toBeNull();
    expect(r('/uploads/212/images/a.png', '../212')).toBeNull();
  });

  it('old org-<id>- files follow the same rule as the access guard', () => {
    expect(r('/uploads/org-212-1700000000.png', 212)).toBe(path.join(root, 'org-212-1700000000.png'));
    expect(r('/uploads/org-213-1700000000.png', 212)).toBeNull();
    expect(r('/uploads/ORG-213-1700000000.png', 212)).toBeNull();
    expect(r('/uploads/org-212-1700000000.png')).toBeNull();
  });

  it('shared / older flat files need no organization', () => {
    expect(r('/uploads/item-1766475336815.jpeg')).toBe(path.join(root, 'item-1766475336815.jpeg'));
    expect(r('/uploads/1770100428497.pdf')).toBe(path.join(root, '1770100428497.pdf'));
  });
});

describe('deleteStoredFile', () => {
  let root: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'tenant-del-'));
    fs.mkdirSync(path.join(root, '212', 'images'), { recursive: true });
    fs.mkdirSync(path.join(root, '213', 'images'), { recursive: true });
    fs.writeFileSync(path.join(root, '212', 'images', 'a.png'), 'x');
    fs.writeFileSync(path.join(root, '213', 'images', 'b.png'), 'x');
    fs.writeFileSync(path.join(root, 'old.pdf'), 'x');
    fs.writeFileSync(path.join(path.dirname(root), 'outside-' + path.basename(root)), 'x');
  });
  afterEach(() => {
    fs.rmSync(path.join(path.dirname(root), 'outside-' + path.basename(root)), { force: true });
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('deletes own file and old flat file', async () => {
    expect(await deleteStoredFile('/uploads/212/images/a.png', { orgId: 212, root })).toBe(true);
    expect(fs.existsSync(path.join(root, '212', 'images', 'a.png'))).toBe(false);
    expect(await deleteStoredFile('uploads\\old.pdf', { root })).toBe(true);
    expect(fs.existsSync(path.join(root, 'old.pdf'))).toBe(false);
  });

  it('refuses another organization, traversal, folders and missing files', async () => {
    expect(await deleteStoredFile('/uploads/213/images/b.png', { orgId: 212, root })).toBe(false);
    expect(fs.existsSync(path.join(root, '213', 'images', 'b.png'))).toBe(true);
    expect(await deleteStoredFile('/uploads/../outside-' + path.basename(root), { orgId: 212, root })).toBe(false);
    expect(fs.existsSync(path.join(path.dirname(root), 'outside-' + path.basename(root)))).toBe(true);
    expect(await deleteStoredFile('/uploads/212/images', { orgId: 212, root })).toBe(false);
    expect(fs.existsSync(path.join(root, '212', 'images'))).toBe(true);
    expect(await deleteStoredFile('/uploads/212/images/none.png', { orgId: 212, root })).toBe(false);
    expect(await deleteStoredFile(undefined, { orgId: 212, root })).toBe(false);
  });
});

describe('works together with the access guard (Step 1)', () => {
  it('a path this helper stores is served to its own organization only', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tenant-guard-'));
    try {
      const saved = await saveTenantBuffer(PNG, { orgId: 212, root });
      // The guard sees the URL without the `/uploads` mount prefix.
      const urlPath = saved.storedPath.replace(/^\/uploads/, '');
      expect(checkUploadsAccess(urlPath, undefined, { orgId: 212 })).toEqual({ allowed: true });
      expect((checkUploadsAccess(urlPath, undefined, { orgId: 213 }) as any).status).toBe(403);
      expect((checkUploadsAccess(urlPath, undefined, {}) as any).status).toBe(403);
      expect((checkUploadsAccess(urlPath, { reason: 'x' } as any, undefined) as any).status).toBe(401);
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });
});


describe('SVG is never accepted', () => {
  let root: string;
  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'svg-block-')); });
  afterEach(() => fs.rmSync(root, { recursive: true, force: true }));

  const files = () => {
    const out: string[] = [];
    const walk = (d: string) => fs.existsSync(d) && fs.readdirSync(d).forEach((n) => {
      const p = path.join(d, n);
      fs.statSync(p).isDirectory() ? walk(p) : out.push(p);
    });
    walk(root);
    return out;
  };

  const CLEAN = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h10v10z"/></svg>';
  const utf16le = (s: string) => Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(s, 'utf16le')]);
  const utf16be = (s: string) => { const b = Buffer.from(s, 'utf16le'); b.swap16(); return Buffer.concat([Buffer.from([0xfe, 0xff]), b]); };

  it.each([
    'a.svg', 'A.SVG', 'a.SvG', 'a.svgz', 'A.SVGZ', 'a.svg.jpg', 'a.jpg.svg', 'a.svg.png', 'a.svg;.png',
    'a.svg .png', 'a.svg.', 'a.svg ', 'logo.SVG.pdf', 'C:\\x\\a.svg', '/tmp/a.svg', 'a.svg\0.png', '\uFF0Esvg'.replace('\uFF0E', 'a\uFF0E'),
  ])('isSvgName: %j is an SVG name', (n) => {
    expect(isSvgName(n)).toBe(true);
  });

  it.each(['a.png', 'a.jpg', 'a.jpeg', 'svg.png', 'my svg logo.png', 'a.svgfile.png', 'a.svg2.png', 'a.pdf', 'a.docx', 'svg', '', undefined, null, 5])(
    'isSvgName: %j is not an SVG name', (n) => {
      expect(isSvgName(n as any)).toBe(false);
    });

  const names = ['a.svg', 'A.SVG', 'a.svgz', 'a.svg.jpg', 'a.png', 'a.jpg', 'a.pdf', 'a.docx', 'a.txt', undefined];
  it.each(names)('an SVG file is refused under the name %p, nothing is written', async (name) => {
    for (const buf of [Buffer.from(CLEAN), SVG]) {
      await expect(saveTenantBuffer(buf, { orgId: 1, root, originalName: name })).rejects.toThrow('SVG files are not allowed');
    }
    expect(files()).toEqual([]);
  });

  it.each(names)('...also on routes that allow only certain types (name %p)', async (name) => {
    await expect(saveTenantBuffer(Buffer.from(CLEAN), { orgId: 1, root, originalName: name, allowedExtensions: ['png', 'jpg', 'svg'] })).rejects.toThrow('SVG');
    await expect(saveTenantBuffer(Buffer.from(CLEAN), { orgId: 1, root, originalName: name, allowedKinds: ['images', 'documents'] })).rejects.toThrow('SVG');
    expect(files()).toEqual([]);
  });

  it.each([
    ['padded with a long comment', '<!--' + 'x'.repeat(6000) + '-->' + CLEAN],
    ['padded with spaces', ' '.repeat(9000) + CLEAN],
    ['svg tag after 5 KB of an xml header', '<?xml version="1.0"?>' + '\n'.repeat(5000) + CLEAN],
    ['script svg', '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'],
    ['slash onload', '<svg/onload=alert(1)>'],
    ['onload right after a quote', '<svg xmlns="http://www.w3.org/2000/svg"x="1"onload="alert(1)">'],
    ['entity-encoded javascript', '<svg xmlns="http://www.w3.org/2000/svg"><a href="&#106;avascript:alert(1)"><text>x</text></a></svg>'],
    ['doctype with entity', '<!DOCTYPE svg [<!ENTITY x SYSTEM "file:///etc/passwd">]><svg xmlns="http://www.w3.org/2000/svg">&x;</svg>'],
    ['svg after a utf-8 BOM', '\uFEFF' + CLEAN],
    ['svg wrapped in an xml header and comments', '<?xml version="1.0"?><!-- a --><!-- b -->' + CLEAN],
  ])('SVG content is refused even under a safe name: %s', async (_n, text) => {
    for (const name of ['a.png', 'a.jpg', 'a.pdf', 'a.txt', 'a.csv', undefined]) {
      await expect(saveTenantBuffer(Buffer.from(text), { orgId: 1, root, originalName: name })).rejects.toThrow('SVG files are not allowed');
    }
    expect(files()).toEqual([]);
  });

  it('SVG written in UTF-16 (little or big endian) is refused', async () => {
    for (const buf of [utf16le(CLEAN), utf16be(CLEAN)]) {
      expect(detectUpload(buf, 'a.png').ext).toBe('svg');
      await expect(saveTenantBuffer(buf, { orgId: 1, root, originalName: 'a.png' })).rejects.toThrow('SVG');
    }
    expect(files()).toEqual([]);
  });

  it('a gzipped SVG (.svgz) is refused under any name', async () => {
    const gz = zlib.gzipSync(Buffer.from(CLEAN));
    expect(detectUpload(gz, 'a.png').ext).toBe('svg');
    for (const name of ['a.svgz', 'a.png', 'a.gz', undefined]) {
      await expect(saveTenantBuffer(gz, { orgId: 1, root, originalName: name })).rejects.toThrow('SVG');
    }
    expect(files()).toEqual([]);
  });

  it('a gzip file that is not an SVG is never saved as an image', async () => {
    const gz = zlib.gzipSync(Buffer.from('just some text'));
    expect(detectUpload(gz, 'a.png')).toEqual({ kind: 'other', ext: 'gz' });
    await expect(saveTenantBuffer(gz, { orgId: 1, root, allowedKinds: ['images'] })).rejects.toThrow('not allowed');
  });

  it('a real PNG or JPEG named .svg is refused too (the name rule is strict on purpose)', async () => {
    await expect(saveTenantBuffer(PNG, { orgId: 1, root, originalName: 'logo.svg' })).rejects.toThrow('SVG');
    await expect(saveTenantBuffer(JPG, { orgId: 1, root, originalName: 'LOGO.SVGZ' })).rejects.toThrow('SVG');
    expect(files()).toEqual([]);
  });

  it('an SVG hidden after a binary prefix is still refused', async () => {
    const buf = Buffer.concat([Buffer.from([0, 1, 2, 3, 0, 0]), Buffer.from(CLEAN)]);
    await expect(saveTenantBuffer(buf, { orgId: 1, root, originalName: 'a.dat' })).rejects.toThrow('SVG');
  });

  it('normal supported files still save, with the real extension', async () => {
    const cases: Array<[Buffer, string, string]> = [
      [PNG, 'a.png', 'png'], [JPG, 'a.jpg', 'jpg'], [GIF, 'a.gif', 'gif'], [WEBP, 'a.webp', 'webp'],
      [PDF, 'a.pdf', 'pdf'], [DOCX, 'a.docx', 'docx'], [XLSX, 'a.xlsx', 'xlsx'], [PPTX, 'a.pptx', 'pptx'],
      [Buffer.from('a,b\n1,2\n'), 'a.csv', 'csv'], [Buffer.from('hello'), 'a.txt', 'txt'],
    ];
    for (const [buf, name, ext] of cases) {
      const r = await saveTenantBuffer(buf, { orgId: 1, root, originalName: name });
      expect(r.ext).toBe(ext);
      expect(r.storedPath).toMatch(new RegExp('^/uploads/1/(images|documents)/.+\\.' + ext + '$'));
    }
  });

  it('a normal image keeps working when its name merely contains "svg"', async () => {
    const r = await saveTenantBuffer(PNG, { orgId: 1, root, originalName: 'my svg logo.png' });
    expect(r.ext).toBe('png');
  });

  it('a PNG renamed to .jpg is still saved as a png', async () => {
    expect((await saveTenantBuffer(PNG, { orgId: 1, root, originalName: 'x.jpg' })).ext).toBe('png');
  });
});
