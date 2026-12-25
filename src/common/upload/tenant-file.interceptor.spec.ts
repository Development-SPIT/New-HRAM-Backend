import {
  CanActivate,
  Controller,
  ExecutionContext,
  INestApplication,
  Injectable,
  Post,
  Req,
  UploadedFile,
  UploadedFiles,
  UseGuards,
  UseInterceptors,
} from '@nestjs/common';
import { FileFieldsInterceptor, FileInterceptor } from '@nestjs/platform-express';
import { Test } from '@nestjs/testing';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import request = require('supertest');
import { TenantFileInterceptor, getTempUploadDir, tempDiskStorage } from './tenant-file.interceptor';

const MB = 1024 * 1024;
let uploadsRoot: string;
let tmpHome: string;

/** Stand-in for JwtAuthGuard: sets request.authContext from a test header. */
@Injectable()
class FakeAuthGuard implements CanActivate {
  canActivate(ctx: ExecutionContext): boolean {
    const req = ctx.switchToHttp().getRequest();
    const org = req.headers['x-test-org'];
    if (org) req.authContext = { organizationId: /^[1-9]\d*$/.test(String(org)) ? Number(org) : org };
    return true;
  }
}

// Same decorator pairing the policy routes use.
@Controller('t')
class TestController {
  @Post('policy')
  @UseGuards(FakeAuthGuard)
  @UseInterceptors(
    FileInterceptor('documents', { storage: tempDiskStorage(), limits: { fileSize: 5 * MB } }),
    TenantFileInterceptor({
      prefix: 'policy',
      allowedKinds: ['documents', 'images'],
      maxBytes: 5 * MB,
      get root() {
        return uploadsRoot;
      },
    }),
  )
  upload(@UploadedFile() file: any, @Req() req: any) {
    return file
      ? { storedPath: file.storedPath, filename: file.filename, size: file.size, path: file.path, body: req.body }
      : { storedPath: null, body: req.body };
  }
}

// Same pairing the scrap-document route uses: four optional files in one request.
@Controller('s')
class ScrapLikeController {
  @Post('scrap')
  @UseGuards(FakeAuthGuard)
  @UseInterceptors(
    FileFieldsInterceptor(
      [
        { name: 'certificate_of_disposal', maxCount: 1 },
        { name: 'donation_letter_no', maxCount: 1 },
        { name: 'authorization_approval', maxCount: 1 },
        { name: 'approval_document', maxCount: 1 },
      ],
      { storage: tempDiskStorage(), limits: { fileSize: 5 * MB } },
    ),
    TenantFileInterceptor({
      prefix: 'scrap',
      allowedExtensions: ['pdf', 'png', 'jpg', 'webp', 'gif'],
      noLeadingSlash: true,
      maxBytes: 5 * MB,
      get root() {
        return uploadsRoot;
      },
    }),
  )
  upload(@UploadedFiles() files: any) {
    const out: Record<string, string | null> = {};
    for (const k of ['certificate_of_disposal', 'donation_letter_no', 'authorization_approval', 'approval_document']) {
      out[k] = files?.[k]?.[0]?.storedPath ?? null;
    }
    return out;
  }
}

const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(100, 1)]);
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(100, 0x41)]);
const HTML = Buffer.from('<html><script>alert(1)</script></html>');
const EXE = Buffer.concat([Buffer.from('MZ\x90\x00'), Buffer.alloc(100, 0)]);
const SVG_OK = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h1v1z"/></svg>');
const SVG_BAD = Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"></svg>');

const leftovers = () => (fs.existsSync(getTempUploadDir()) ? fs.readdirSync(getTempUploadDir()) : []);
const allFiles = (dir: string): string[] =>
  !fs.existsSync(dir)
    ? []
    : fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? allFiles(path.join(dir, e.name)) : [path.join(dir, e.name)]));

describe('TenantFileInterceptor (policy-style upload route)', () => {
  let app: INestApplication;
  const saved = { TMPDIR: process.env.TMPDIR, TEMP: process.env.TEMP, TMP: process.env.TMP };

  beforeAll(async () => {
    tmpHome = fs.mkdtempSync(path.join(os.tmpdir(), 'tfi-tmp-'));
    process.env.TMPDIR = process.env.TEMP = process.env.TMP = tmpHome;
    const mod = await Test.createTestingModule({ controllers: [TestController, ScrapLikeController] }).compile();
    app = mod.createNestApplication();
    await app.init();
  });
  afterAll(async () => {
    await app.close();
    for (const [k, v] of Object.entries(saved)) v === undefined ? delete process.env[k] : (process.env[k] = v);
    fs.rmSync(tmpHome, { recursive: true, force: true });
  });
  beforeEach(() => {
    uploadsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'tfi-uploads-'));
  });
  afterEach(() => fs.rmSync(uploadsRoot, { recursive: true, force: true }));

  const post = (org: string | undefined, file?: { buf: Buffer; name: string }, fields: Record<string, string> = {}) => {
    let r = request(app.getHttpServer()).post('/t/policy');
    if (org !== undefined) r = r.set('x-test-org', org);
    for (const [k, v] of Object.entries(fields)) r = r.field(k, v);
    if (file) r = r.attach('documents', file.buf, file.name);
    return r;
  };

  it('PDF goes to uploads/<orgId>/documents and the route gets the path to store', async () => {
    const res = await post('212', { buf: PDF, name: 'My Policy.pdf' });
    expect(res.status).toBe(201);
    expect(res.body.storedPath).toMatch(/^\/uploads\/212\/documents\/policy-\d+-[0-9a-f]{12}\.pdf$/);
    expect(res.body.filename).toBe(path.basename(res.body.storedPath));
    expect(res.body.size).toBe(PDF.length);
    const onDisk = path.join(uploadsRoot, '212', 'documents', res.body.filename);
    expect(fs.readFileSync(onDisk).equals(PDF)).toBe(true);
    expect(res.body.path).toBe(onDisk);
    expect(leftovers()).toEqual([]);
  });

  it('an image goes to images; the name the user gave is ignored', async () => {
    const res = await post('212', { buf: PNG, name: 'evil.html' });
    expect(res.status).toBe(201);
    expect(res.body.storedPath).toMatch(/^\/uploads\/212\/images\/policy-.+\.png$/);
    expect(leftovers()).toEqual([]);
  });

  it('an org id in the form body is ignored; the login decides the folder', async () => {
    const res = await post('212', { buf: PDF, name: 'a.pdf' }, { organizationId: '1', orgId: '1' });
    expect(res.body.storedPath).toMatch(/^\/uploads\/212\//);
    expect(allFiles(uploadsRoot).every((f) => f.includes(path.sep + '212' + path.sep))).toBe(true);
  });

  it('two organizations never share a folder', async () => {
    await post('212', { buf: PDF, name: 'a.pdf' });
    await post('213', { buf: PDF, name: 'a.pdf' });
    expect(fs.readdirSync(uploadsRoot).sort()).toEqual(['212', '213']);
  });

  it.each([
    ['html named .pdf', HTML, 'policy.pdf'],
    ['exe named .pdf', EXE, 'policy.pdf'],
    ['exe named .png', EXE, 'logo.png'],
    ['svg with a script', SVG_BAD, 'icon.svg'],
  ])('refuses %s with 400 and leaves nothing behind', async (_n, buf, name) => {
    const res = await post('212', { buf, name });
    expect(res.status).toBe(400);
    expect(allFiles(uploadsRoot)).toEqual([]);
    expect(leftovers()).toEqual([]);
  });

  it.each(['icon.svg', 'ICON.SVG', 'icon.svgz', 'icon.svg.png', 'icon.png', 'icon.jpg'])(
    'refuses a clean SVG named %s (SVG is never accepted) and leaves nothing behind', async (name) => {
      const res = await post('212', { buf: SVG_OK, name });
      expect(res.status).toBe(400);
      expect(allFiles(uploadsRoot)).toEqual([]);
      expect(leftovers()).toEqual([]);
    });

  it('refuses a file over the limit with 413 and leaves nothing behind', async () => {
    const big = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(5 * MB + 10, 0x41)]);
    const res = await post('212', { buf: big, name: 'big.pdf' });
    expect(res.status).toBe(413);
    expect(allFiles(uploadsRoot)).toEqual([]);
    expect(leftovers()).toEqual([]);
  });

  it('refuses (403) when the login carries no verified organization, and removes the temp file', async () => {
    for (const org of [undefined, 'abc', '0212']) {
      const res = await post(org, { buf: PDF, name: 'a.pdf' });
      expect(res.status).toBe(403);
    }
    expect(allFiles(uploadsRoot)).toEqual([]);
    expect(leftovers()).toEqual([]);
  });

  it('no file sent: the route still works (optional attachment)', async () => {
    const res = await post('212', undefined, { policy_content: 'hello' });
    expect(res.status).toBe(201);
    expect(res.body.storedPath).toBeNull();
    expect(res.body.body.policy_content).toBe('hello');
    expect(allFiles(uploadsRoot)).toEqual([]);
  });

  it('form fields sent with the file still reach the route', async () => {
    const res = await post('212', { buf: PDF, name: 'a.pdf' }, { policy_id: '5', versionId: '7' });
    expect(res.body.body).toMatchObject({ policy_id: '5', versionId: '7' });
  });

  describe('several files in one request (FileFieldsInterceptor), no leading slash, strict types', () => {
    const postScrap = (org: string | undefined, files: Record<string, { buf: Buffer; name: string }>) => {
      let r = request(app.getHttpServer()).post('/s/scrap');
      if (org !== undefined) r = r.set('x-test-org', org);
      for (const [field, f] of Object.entries(files)) r = r.attach(field, f.buf, f.name);
      return r;
    };

    it('moves every file into the organization folder and returns paths without a leading slash', async () => {
      const res = await postScrap('212', {
        certificate_of_disposal: { buf: PDF, name: 'cert.pdf' },
        approval_document: { buf: PNG, name: 'approval.png' },
      });
      expect(res.status).toBe(201);
      expect(res.body.certificate_of_disposal).toMatch(/^uploads\/212\/documents\/scrap-\d+-[0-9a-f]{12}\.pdf$/);
      expect(res.body.approval_document).toMatch(/^uploads\/212\/images\/scrap-.+\.png$/);
      expect(res.body.donation_letter_no).toBeNull();
      expect(allFiles(uploadsRoot)).toHaveLength(2);
      expect(leftovers()).toEqual([]);
    });

    it('all or nothing: one refused file removes the others and leaves nothing behind', async () => {
      const res = await postScrap('212', {
        certificate_of_disposal: { buf: PDF, name: 'cert.pdf' },
        donation_letter_no: { buf: EXE, name: 'letter.pdf' },
        approval_document: { buf: PNG, name: 'approval.png' },
      });
      expect(res.status).toBe(400);
      expect(allFiles(uploadsRoot)).toEqual([]);
      expect(leftovers()).toEqual([]);
    });

    it('a Word file is refused here (only pdf and images), and SVG too', async () => {
      const docx = Buffer.concat([Buffer.from('PK\x03\x04\x14\x00[Content_Types].xml word/document.xml'), Buffer.alloc(80, 1)]);
      expect((await postScrap('212', { approval_document: { buf: docx, name: 'a.pdf' } })).status).toBe(400);
      expect((await postScrap('212', { approval_document: { buf: SVG_OK, name: 'a.png' } })).status).toBe(400);
      expect(allFiles(uploadsRoot)).toEqual([]);
      expect(leftovers()).toEqual([]);
    });

    it('no verified organization: 403 and every temp file removed', async () => {
      const res = await postScrap(undefined, {
        certificate_of_disposal: { buf: PDF, name: 'cert.pdf' },
        approval_document: { buf: PNG, name: 'approval.png' },
      });
      expect(res.status).toBe(403);
      expect(allFiles(uploadsRoot)).toEqual([]);
      expect(leftovers()).toEqual([]);
    });

    it('no files at all: the route still works', async () => {
      const res = await request(app.getHttpServer()).post('/s/scrap').set('x-test-org', '212').field('notes', 'x');
      expect(res.status).toBe(201);
      expect(res.body.certificate_of_disposal).toBeNull();
    });

    it('an oversize file is refused with 413 and nothing is left behind', async () => {
      const big = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(5 * MB + 10, 0x41)]);
      const res = await postScrap('212', { certificate_of_disposal: { buf: big, name: 'big.pdf' }, approval_document: { buf: PNG, name: 'a.png' } });
      expect(res.status).toBe(413);
      expect(allFiles(uploadsRoot)).toEqual([]);
      expect(leftovers()).toEqual([]);
    });
  });
});
