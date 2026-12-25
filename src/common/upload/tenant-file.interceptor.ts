/**
 * Moves a file that multer just received into the organization's own folder
 * (`uploads/<orgId>/<images|documents|other>/`) — Step 3 of the file-storage plan.
 *
 * Use it right AFTER `FileInterceptor`, and make `FileInterceptor` write to
 * {@link tempDiskStorage} instead of straight into `uploads/`:
 *
 *   @UseInterceptors(
 *     FileInterceptor('documents', { storage: tempDiskStorage(), limits: { fileSize: 5 * 1024 * 1024 } }),
 *     TenantFileInterceptor({ prefix: 'policy', allowedKinds: ['documents', 'images'] }),
 *   )
 *
 * Works for `FileInterceptor`, `FilesInterceptor` and `FileFieldsInterceptor`.
 *
 * What it does for the route:
 *  - The org id comes from the verified login (`request.authContext`), so the
 *    route must have `JwtAuthGuard` (guards run before interceptors).
 *  - The folder is chosen from the real file content; scripts, html and
 *    executables cannot be saved under a harmless name.
 *  - It then sets `file.storedPath` (`/uploads/<orgId>/<kind>/<name>`) — that is
 *    what the service should store in the database — and updates `file.path`,
 *    `file.filename`, `file.destination` and `file.size` to the final values.
 *  - The temporary file is removed on every outcome, including refusals.
 *  - When no file was sent it does nothing, so optional uploads keep working.
 */
import {
  CallHandler,
  ExecutionContext,
  Injectable,
  mixin,
  NestInterceptor,
  Type,
} from '@nestjs/common';
import * as crypto from 'crypto';
import * as fs from 'fs';
import { diskStorage } from 'multer';
import * as os from 'os';
import * as path from 'path';
import { Observable } from 'rxjs';
import {
  getVerifiedOrgId,
  saveTenantFileFromDisk,
  UploadKind,
} from './tenant-uploads';

/** Where multer parks a file until the interceptor has checked and moved it. Not served to anyone. */
export function getTempUploadDir(): string {
  return path.join(os.tmpdir(), 'hrms-incoming-uploads');
}

/** `FileInterceptor` storage: random name in the temp folder, the user's name is never used. */
export function tempDiskStorage() {
  return diskStorage({
    destination: (_req, _file, cb) => {
      const dir = getTempUploadDir();
      try {
        fs.mkdirSync(dir, { recursive: true });
        cb(null, dir);
      } catch (err) {
        cb(err as Error, dir);
      }
    },
    filename: (_req, _file, cb) => cb(null, `${Date.now()}-${crypto.randomBytes(8).toString('hex')}.tmp`),
  });
}

export interface TenantFileOptions {
  /** Start of the stored file name, e.g. `policy`. Default: the form field name. */
  prefix?: string;
  /** Content this route accepts. Default: everything. */
  allowedKinds?: UploadKind[];
  /** Stricter: only these real file types, e.g. `['pdf', 'png', 'jpg']`. */
  allowedExtensions?: string[];
  /**
   * Store the path as `uploads/<orgId>/...` without a leading slash. Use this
   * where the existing code or screens build the URL as `base + "/" + path`.
   * Default: `/uploads/<orgId>/...`.
   */
  noLeadingSlash?: boolean;
  /** Refuse bigger files (the route should also set multer `limits.fileSize`). */
  maxBytes?: number;
  /** Override the uploads folder (tests only). */
  root?: string;
}

/** Every file multer put on the request: `file`, `files` as a list, or `files` grouped by field. */
function collectFiles(req: any): any[] {
  if (req.file) return [req.file];
  if (Array.isArray(req.files)) return req.files;
  if (req.files && typeof req.files === 'object') return Object.values(req.files).flat() as any[];
  return [];
}

export function TenantFileInterceptor(options: TenantFileOptions): Type<NestInterceptor> {
  @Injectable()
  class MixinTenantFileInterceptor implements NestInterceptor {
    async intercept(context: ExecutionContext, next: CallHandler): Promise<Observable<any>> {
      const req: any = context.switchToHttp().getRequest();
      const files = collectFiles(req);
      if (files.length === 0) return next.handle();

      const removeTemps = (list: any[]) =>
        Promise.all(list.map((f) => fs.promises.unlink(f.path).catch(() => undefined)));

      let orgId: number;
      try {
        orgId = getVerifiedOrgId(req);
      } catch (err) {
        await removeTemps(files);
        throw err;
      }

      // All-or-nothing: if one file is refused, files already moved for this
      // request are removed too, so a failed request leaves nothing behind.
      const moved: string[] = [];
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        try {
          const saved = await saveTenantFileFromDisk(file.path, {
            orgId,
            prefix: options.prefix ?? file.fieldname,
            originalName: file.originalname,
            allowedKinds: options.allowedKinds,
            allowedExtensions: options.allowedExtensions,
            maxBytes: options.maxBytes,
            root: options.root,
          });
          moved.push(saved.absolutePath);
          file.path = saved.absolutePath;
          file.filename = path.basename(saved.absolutePath);
          file.destination = path.dirname(saved.absolutePath);
          file.size = saved.size;
          file.storedPath = options.noLeadingSlash ? saved.storedPath.replace(/^\//, '') : saved.storedPath;
        } catch (err) {
          await removeTemps(files.slice(i + 1));
          await Promise.all(moved.map((p) => fs.promises.unlink(p).catch(() => undefined)));
          throw err;
        }
      }
      return next.handle();
    }
  }
  return mixin(MixinTenantFileInterceptor);
}
