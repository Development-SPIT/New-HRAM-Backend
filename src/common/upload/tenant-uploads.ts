/**
 * Tenant-wise upload storage helper.
 *
 * New files go to `uploads/<orgId>/<images|documents|other>/<name>` and are
 * stored in the database as `/uploads/<orgId>/<kind>/<name>`.
 *
 * Rules this helper enforces, so every upload route gets them for free:
 *  - The organization id comes ONLY from the verified login
 *    (`request.authContext.organizationId`), never from the body, query or a
 *    cookie the browser can change.
 *  - The type folder (images / documents / other) is chosen from the REAL file
 *    content (magic bytes), not from the file name or the browser's mime type.
 *  - The stored file name is made here (prefix + time + random). The user's
 *    file name is never used as a path; only a safe extension is kept.
 *  - Scripts cannot be uploaded dressed as images or documents: active SVG is
 *    refused, and html / js / exe style names are stored as `.bin`.
 *  - Reading and deleting a stored path goes through one resolver that refuses
 *    `..`, other organizations' folders and anything outside `uploads/`.
 *
 * Used by TenantFileInterceptor and the profile-image helper.
 */
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';

export type UploadKind = 'images' | 'documents' | 'other';
export const UPLOAD_KINDS: readonly UploadKind[] = ['images', 'documents', 'other'];

/** Same folder `main.ts` serves at `/uploads`. */
export function getUploadsRoot(): string {
  return path.join(process.cwd(), 'uploads');
}

// ---------------------------------------------------------------------------
// Organization id
// ---------------------------------------------------------------------------

/** True for a plain positive whole number such as 212 or "212" (not "0212", "2e2", -1). */
export function isValidOrgId(value: unknown): boolean {
  if (typeof value === 'number') return Number.isSafeInteger(value) && value > 0;
  if (typeof value === 'string') return /^[1-9]\d{0,14}$/.test(value);
  return false;
}

/**
 * The organization id of the logged-in user, taken from what JwtAuthGuard
 * verified. Throws 403 when it is missing, so a request with no verified
 * organization can never write into (or guess) a tenant folder.
 */
export function getVerifiedOrgId(req: { authContext?: { organizationId?: unknown } }): number {
  const id = req?.authContext?.organizationId;
  if (!isValidOrgId(id)) {
    throw new ForbiddenException('Your organization could not be verified for this upload.');
  }
  return Number(id);
}

// ---------------------------------------------------------------------------
// Content detection
// ---------------------------------------------------------------------------

export interface DetectedUpload {
  kind: UploadKind;
  /** Extension (no dot) that matches the real content, or a safe one. */
  ext: string;
}

/** Same as {@link DetectedUpload}, plus whether a real file signature was recognised. */
export interface DetectedUploadDetailed extends DetectedUpload {
  /** true: the bytes matched a known file signature. false: plain text or unknown content. */
  verified: boolean;
}

/** How much of the file is read to decide its type. Also the SVG size limit. */
export const DETECT_BYTES = 2 * 1024 * 1024;

const BLOCKED_EXTENSIONS = new Set([
  'html', 'htm', 'xhtml', 'shtml', 'js', 'mjs', 'cjs', 'jsx', 'php', 'phtml', 'jsp',
  'asp', 'aspx', 'exe', 'dll', 'com', 'msi', 'bat', 'cmd', 'sh', 'ps1', 'vbs', 'jar',
  'svg', 'svgz', 'swf', 'xml', 'xsl', 'xslt',
]);

/** Extension from a user-supplied name, only if it is short, plain and not dangerous. */
export function safeExtension(originalName?: string): string | null {
  if (typeof originalName !== 'string') return null;
  const ext = path.extname(originalName.replace(/\\/g, '/')).slice(1).toLowerCase();
  if (!/^[a-z0-9]{1,8}$/.test(ext)) return null;
  return BLOCKED_EXTENSIONS.has(ext) ? null : ext;
}

/**
 * Is this file NAME an SVG name? `a.svg`, `A.SVG`, `a.svgz`, `a.svg.jpg`,
 * `a.svg;.png`, `a.svg .png`, `a.svg.` and full-width look-alikes all count.
 * SVG uploads are not accepted anywhere; SVG icons that belong to the
 * application itself live in `public/` and never come through an upload.
 */
export function isSvgName(originalName?: unknown): boolean {
  if (typeof originalName !== 'string') return false;
  const n = originalName.replace(/\0/g, '').replace(/[\s.]+$/g, '').normalize('NFKC');
  return /\.svgz?(?![a-z0-9])/i.test(n);
}

const startsWith = (buf: Buffer, bytes: number[], offset = 0): boolean =>
  buf.length >= offset + bytes.length && bytes.every((b, i) => buf[offset + i] === b);

const ascii = (buf: Buffer, start: number, end: number): string =>
  buf.toString('latin1', start, Math.min(end, buf.length));

const SVG_START =
  /^(?:<\?xml[^>]*\?>\s*)?(?:<!--[\s\S]*?-->\s*)*(?:<!doctype\s+svg[^>]*>\s*)?(?:<!--[\s\S]*?-->\s*)*<svg[\s>]/i;

/** SVG that can run code or pull in files when opened directly. */
const ACTIVE_SVG =
  /<script|\son[a-z]+\s*=|javascript:|<foreignobject|<iframe|<embed|<object|<!entity|data:text\/html/i;

export function isActiveSvg(text: string): boolean {
  return ACTIVE_SVG.test(text);
}

const HTML_START = /^<(?:!doctype\s+html|html|head|body)/i;

/** Does this text look like an SVG document? Looks at the whole text, not only the top. */
function looksLikeSvgText(text: string): boolean {
  let s = text;
  if (s.charCodeAt(0) === 0xfeff) s = s.slice(1);
  const t = s.trimStart();
  if (SVG_START.test(t)) return true;
  // An `<svg` tag anywhere (also `<svg/onload=..>`) counts, unless it is a real HTML page.
  return /<svg[\s>/]/i.test(t) && !HTML_START.test(t);
}

/** UTF-16 text (with a byte order mark) decoded to a normal string, else null. */
function decodeUtf16(head: Buffer): string | null {
  if (startsWith(head, [0xff, 0xfe])) return head.toString('utf16le', 2);
  if (startsWith(head, [0xfe, 0xff])) {
    const swapped = Buffer.from(head.subarray(2, head.length - ((head.length - 2) % 2)));
    swapped.swap16();
    return swapped.toString('utf16le');
  }
  return null;
}

function looksLikeText(head: Buffer): boolean {
  const n = Math.min(head.length, 8192);
  if (n === 0) return false;
  for (let i = 0; i < n; i++) {
    const b = head[i];
    if (b === 0 || (b < 9) || (b > 13 && b < 32 && b !== 27)) return false;
  }
  return true;
}

/**
 * Decide the type folder and a matching extension from the real bytes.
 * `head` is the first part of the file (up to {@link DETECT_BYTES}).
 * `declaredName` is only used to pick an extension for content with no
 * recognisable signature (plain text, old Office files, unknown binaries).
 */
export function detectUploadDetailed(head: Buffer, declaredName?: string): DetectedUploadDetailed {
  const declared = safeExtension(declaredName);

  if (startsWith(head, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return { kind: 'images', ext: 'png', verified: true };
  if (startsWith(head, [0xff, 0xd8, 0xff])) return { kind: 'images', ext: 'jpg', verified: true };
  if (ascii(head, 0, 6) === 'GIF87a' || ascii(head, 0, 6) === 'GIF89a') return { kind: 'images', ext: 'gif', verified: true };
  if (ascii(head, 0, 4) === 'RIFF' && ascii(head, 8, 12) === 'WEBP') return { kind: 'images', ext: 'webp', verified: true };

  if (ascii(head, 0, 5) === '%PDF-') return { kind: 'documents', ext: 'pdf', verified: true };

  // ZIP family: Office Open XML files are zips with word/, xl/ or ppt/ entries.
  if (startsWith(head, [0x50, 0x4b, 0x03, 0x04])) {
    const names = ascii(head, 0, 65536);
    if (names.includes('word/')) return { kind: 'documents', ext: 'docx', verified: true };
    if (names.includes('xl/')) return { kind: 'documents', ext: 'xlsx', verified: true };
    if (names.includes('ppt/')) return { kind: 'documents', ext: 'pptx', verified: true };
    return { kind: 'other', ext: 'zip', verified: true };
  }

  // Old Office (doc / xls / ppt) share one container signature.
  if (startsWith(head, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    const ext = declared && ['doc', 'xls', 'ppt'].includes(declared) ? declared : 'doc';
    return { kind: 'documents', ext, verified: true };
  }

  // gzip: a `.svgz` is a gzipped SVG. Look inside; anything else stays an unknown "gz" file.
  if (startsWith(head, [0x1f, 0x8b])) {
    try {
      const inner = zlib.gunzipSync(head, { finishFlush: zlib.constants.Z_SYNC_FLUSH, maxOutputLength: 4 * 1024 * 1024 });
      if (looksLikeSvgText(inner.toString('utf8')) || /<svg[\s>/]/i.test(inner.toString('latin1'))) {
        return { kind: 'images', ext: 'svg', verified: true };
      }
    } catch {
      // not readable: fall through, it is just an unknown compressed file
    }
    return { kind: 'other', ext: 'gz', verified: true };
  }

  // UTF-16 text (BOM): decode first, otherwise an SVG written in UTF-16 would look like binary.
  const utf16 = decodeUtf16(head);
  if (utf16 !== null) {
    if (looksLikeSvgText(utf16)) return { kind: 'images', ext: 'svg', verified: true };
    return { kind: 'other', ext: declared || 'txt', verified: false };
  }

  if (looksLikeText(head)) {
    // Look at the WHOLE checked part: an SVG padded with a long comment or spaces is still an SVG.
    if (looksLikeSvgText(head.toString('utf8'))) return { kind: 'images', ext: 'svg', verified: true };
    if (declared === 'csv' || declared === 'txt') return { kind: 'documents', ext: declared, verified: false };
    return { kind: 'other', ext: declared || 'txt', verified: false };
  }

  // Unknown binary-looking content that still contains an `<svg` tag is treated as SVG.
  if (/<svg[\s>/]/i.test(head.toString('latin1'))) return { kind: 'images', ext: 'svg', verified: true };

  return { kind: 'other', ext: declared || 'bin', verified: false };
}

/** Folder and extension only — see {@link detectUploadDetailed} for the "signature recognised" flag. */
export function detectUpload(head: Buffer, declaredName?: string): DetectedUpload {
  const { kind, ext } = detectUploadDetailed(head, declaredName);
  return { kind, ext };
}

// ---------------------------------------------------------------------------
// Naming and folders
// ---------------------------------------------------------------------------

/** `prefix-<time>-<random>.<ext>`; the prefix is cleaned to letters, digits, `_` and `-`. */
export function buildStoredName(prefix: string | undefined, ext: string): string {
  const cleanPrefix = (prefix || 'file').replace(/[^A-Za-z0-9_-]/g, '').slice(0, 30) || 'file';
  const cleanExt = /^[a-z0-9]{1,8}$/.test(ext) ? ext : 'bin';
  return `${cleanPrefix}-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${cleanExt}`;
}

/** `<root>/<orgId>/<kind>` — only builds the path, creates nothing. */
export function getTenantDir(orgId: number | string, kind: UploadKind, root: string = getUploadsRoot()): string {
  if (!isValidOrgId(orgId)) throw new ForbiddenException('Invalid organization for upload.');
  if (!UPLOAD_KINDS.includes(kind)) throw new BadRequestException('Invalid upload type.');
  return path.join(root, String(orgId), kind);
}

// ---------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------

export interface SaveOptions {
  /** Verified organization id — use {@link getVerifiedOrgId}. */
  orgId: number | string;
  /** Start of the stored file name, e.g. `policy`. */
  prefix?: string;
  /** The user's file name; only used to choose a safe extension. */
  originalName?: string;
  /** Refuse files bigger than this many bytes. */
  maxBytes?: number;
  /** Refuse content that is not one of these (e.g. `['images']` for a logo). */
  allowedKinds?: UploadKind[];
  /**
   * Refuse content whose real type is not in this list, e.g. `['pdf', 'png', 'jpg']`.
   * Stricter than `allowedKinds`; checked against the detected extension.
   */
  allowedExtensions?: string[];
  /** Override the uploads folder (tests). */
  root?: string;
}

export interface SavedUpload {
  /** What to store in the database: `/uploads/<orgId>/<kind>/<name>`. */
  storedPath: string;
  absolutePath: string;
  kind: UploadKind;
  size: number;
  ext: string;
}

function checkRules(detected: DetectedUploadDetailed, head: Buffer, size: number, opts: SaveOptions): void {
  // SVG is never accepted as an upload: not by name (.svg, .svgz, a.svg.jpg ...)
  // and not by content (an SVG renamed to .png / .jpg / .pdf is still an SVG).
  if (isSvgName(opts.originalName) || detected.ext === 'svg') {
    throw new BadRequestException('SVG files are not allowed.');
  }
  if (opts.maxBytes !== undefined && size > opts.maxBytes) {
    throw new BadRequestException('The file is too large.');
  }
  if (size === 0) throw new BadRequestException('The file is empty.');
  if (opts.allowedKinds && !opts.allowedKinds.includes(detected.kind)) {
    throw new BadRequestException('This file type is not allowed here.');
  }
  // Only an extension proven by the file's own bytes counts: a name alone is never enough.
  if (opts.allowedExtensions && !(detected.verified && opts.allowedExtensions.includes(detected.ext))) {
    throw new BadRequestException('This file type is not allowed here.');
  }
}

function place(orgId: number | string, detected: DetectedUpload, opts: SaveOptions): { dir: string; name: string } {
  const root = opts.root ?? getUploadsRoot();
  const dir = getTenantDir(orgId, detected.kind, root);
  return { dir, name: buildStoredName(opts.prefix, detected.ext) };
}

function result(orgId: number | string, detected: DetectedUpload, dir: string, name: string, size: number): SavedUpload {
  return {
    storedPath: `/uploads/${orgId}/${detected.kind}/${name}`,
    absolutePath: path.join(dir, name),
    kind: detected.kind,
    size,
    ext: detected.ext,
  };
}

/** Save a file that is already in memory (multer memoryStorage, base64, generated PDFs). */
export async function saveTenantBuffer(buffer: Buffer, opts: SaveOptions): Promise<SavedUpload> {
  if (!Buffer.isBuffer(buffer)) throw new BadRequestException('No file was received.');
  const head = buffer.subarray(0, DETECT_BYTES);
  const detected = detectUploadDetailed(head, opts.originalName);
  checkRules(detected, head, buffer.length, opts);

  const { dir, name } = place(opts.orgId, detected, opts);
  await fs.promises.mkdir(dir, { recursive: true });
  await fs.promises.writeFile(path.join(dir, name), buffer, { flag: 'wx' });
  return result(opts.orgId, detected, dir, name, buffer.length);
}

/**
 * Move a file that multer already wrote to a temporary place into its tenant
 * folder. The temporary file is always removed — also when the file is refused.
 */
export async function saveTenantFileFromDisk(tempPath: string, opts: SaveOptions): Promise<SavedUpload> {
  try {
    const stat = await fs.promises.stat(tempPath);
    const handle = await fs.promises.open(tempPath, 'r');
    let head: Buffer;
    try {
      const want = Math.min(stat.size, DETECT_BYTES);
      head = Buffer.alloc(want);
      await handle.read(head, 0, want, 0);
    } finally {
      await handle.close();
    }
    const detected = detectUploadDetailed(head, opts.originalName);
    checkRules(detected, head, stat.size, opts);

    const { dir, name } = place(opts.orgId, detected, opts);
    await fs.promises.mkdir(dir, { recursive: true });
    const target = path.join(dir, name);
    await fs.promises.copyFile(tempPath, target, fs.constants.COPYFILE_EXCL);
    return result(opts.orgId, detected, dir, name, stat.size);
  } finally {
    await fs.promises.unlink(tempPath).catch(() => undefined);
  }
}

// ---------------------------------------------------------------------------
// Resolving / deleting stored paths
// ---------------------------------------------------------------------------

export interface ResolveOptions {
  /**
   * Verified organization id of the caller. Needed to touch anything inside a
   * tenant folder or an old `org-<id>-` file; without it those are refused.
   */
  orgId?: number | string;
  root?: string;
}

/**
 * The single place that turns a path stored in the database into a real file
 * path. Understands the formats already in use: `/uploads/x`, `uploads/x`,
 * `uploads\x` and `\uploads\x`. Returns `null` for anything unsafe.
 */
export function resolveStoredPath(storedPath: unknown, opts: ResolveOptions = {}): string | null {
  if (typeof storedPath !== 'string') return null;
  const root = path.resolve(opts.root ?? getUploadsRoot());

  const cleaned = storedPath.trim().replace(/\\/g, '/');
  if (cleaned === '' || cleaned.includes('\0')) return null;

  const segments = cleaned.split('/').filter((s) => s !== '' && s !== '.');
  if (segments.some((s) => s === '..')) return null;
  if (segments.length < 2 || segments[0].toLowerCase() !== 'uploads') return null;

  const inside = segments.slice(1);
  const first = inside[0];

  if (/^\d+$/.test(first)) {
    // Tenant folder: must be exactly the caller's own organization.
    if (!isValidOrgId(opts.orgId) || first !== String(opts.orgId)) return null;
  } else {
    const legacy = /^org-(\d+)-/i.exec(first);
    if (legacy && (!isValidOrgId(opts.orgId) || legacy[1] !== String(opts.orgId))) return null;
  }

  const absolute = path.resolve(root, ...inside);
  if (absolute !== root && !absolute.startsWith(root + path.sep)) return null;
  return absolute;
}

/** Delete a stored file. Returns true when a file was removed; false when refused or already gone. */
export async function deleteStoredFile(storedPath: unknown, opts: ResolveOptions = {}): Promise<boolean> {
  const absolute = resolveStoredPath(storedPath, opts);
  if (!absolute) return false;
  try {
    const stat = await fs.promises.lstat(absolute);
    if (!stat.isFile()) return false;
    await fs.promises.unlink(absolute);
    return true;
  } catch {
    return false;
  }
}
