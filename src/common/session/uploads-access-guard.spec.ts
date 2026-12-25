import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';
import express = require('express');
import {
  checkUploadsAccess,
  normalizeUploadsPath,
  uploadsAccessMiddleware,
} from './uploads-access-guard';

describe('checkUploadsAccess (/uploads tenant isolation)', () => {
  it('rejects a request with no session at all (anonymous access)', () => {
    const decision = checkUploadsAccess('/5/images/a.png', undefined, undefined);
    expect(decision).toEqual({
      allowed: false,
      status: 401,
      message: 'Authentication required to access this file.',
    });
  });

  it('rejects a request whose identity cookies failed binding to the access token', () => {
    const decision = checkUploadsAccess(
      '/5/images/a.png',
      'User cookie does not match the session',
      { orgId: 5 },
    );
    expect(decision.allowed).toBe(false);
    expect((decision as any).status).toBe(401);
  });

  it('rejects an expired access token', () => {
    const decision = checkUploadsAccess('/5/images/a.png', undefined, {
      orgId: 5,
      expired: true,
    });
    expect(decision.allowed).toBe(false);
    expect((decision as any).status).toBe(401);
  });

  it('allows a logged-in user to fetch their own organization\'s file', () => {
    const decision = checkUploadsAccess('/5/images/a.png', undefined, { orgId: 5 });
    expect(decision).toEqual({ allowed: true });
  });

  it('rejects a logged-in user fetching another organization\'s file (cross-tenant)', () => {
    const decision = checkUploadsAccess('/5/images/a.png', undefined, { orgId: 9 });
    expect(decision).toEqual({
      allowed: false,
      status: 403,
      message: 'This file belongs to a different organization.',
    });
  });

  it('refuses a file outside the organization folders: its owner is unknown', () => {
    for (const p of ['/some-other-file.png', '/files/p.pdf', '/org-5-1.png', '/']) {
      expect(checkUploadsAccess(p, undefined, { orgId: 5 })).toMatchObject({
        allowed: false,
        status: 403,
      });
    }
  });
});

/** The decision must be made on the path express.static will really open. */
describe('checkUploadsAccess — path tricks cannot reach another organization\'s file', () => {
  const asOrg9 = { orgId: 9 };

  const tricks = [
    '/files/../5/images/a.png',
    '/files/%2e%2e/5/images/a.png',
    '/files/%2E%2E/5/images/a.png',
    '/files/..%2f5/images/a.png',
    '/files/..%2F5/images/a.png',
    '/a/b/../../5/images/a.png',
    '/files\\..\\5/images/a.png',
    '/5/images/a.png%00.jpg',
    '/%E0%A4%A',
  ];

  it.each(tricks)('refuses %s', (p) => {
    const d = checkUploadsAccess(p, undefined, asOrg9);
    expect(d.allowed).toBe(false);
    expect((d as any).status).toBe(403);
  });

  it('a doubled slash or ./ no longer hides an org file: it is judged as the real file', () => {
    for (const p of ['//5/images/a.png', '/./5/images/a.png', '/.//5/images/a.png']) {
      expect(checkUploadsAccess(p, undefined, asOrg9)).toEqual({
        allowed: false,
        status: 403,
        message: 'This file belongs to a different organization.',
      });
    }
  });

  it('an unsafe path is refused even for the owner (nothing legitimate needs it)', () => {
    const d = checkUploadsAccess('/files/../5/images/a.png', undefined, { orgId: 5 });
    expect(d.allowed).toBe(false);
    expect((d as any).message).toBe('Invalid file path.');
  });

  it('the login check still comes first (anonymous gets 401, not a path error)', () => {
    const d = checkUploadsAccess('/a/../5/images/a.png', undefined, undefined);
    expect((d as any).status).toBe(401);
  });
});

describe('normalizeUploadsPath', () => {
  it('cleans slashes and dots, always returns a leading slash', () => {
    expect(normalizeUploadsPath('//a///b/./c.png')).toBe('/a/b/c.png');
    expect(normalizeUploadsPath('a/b.png')).toBe('/a/b.png');
    expect(normalizeUploadsPath('/')).toBe('/');
  });
  it('decodes percent-encoding once', () => {
    expect(normalizeUploadsPath('/a%20b.png')).toBe('/a b.png');
    expect(normalizeUploadsPath('/%2561.png')).toBe('/%61.png'); // double encoding is not decoded twice
  });
  it('returns null for unsafe input', () => {
    for (const p of ['/..', '/a/..', '/a/../b', '/%2e%2e/b', '/a\\b', '/a%00b', '/%zz', '/%E0%A4%A']) {
      expect(normalizeUploadsPath(p)).toBeNull();
    }
  });
});

describe('checkUploadsAccess — tenant folders (/<orgId>/...)', () => {
  const asOrg212 = { orgId: 212 };

  it('own folder is allowed (images, documents, other, nested)', () => {
    for (const p of [
      '/212/images/logo.png',
      '/212/documents/policy-1.pdf',
      '/212/other/x.bin',
      '/212/documents/policy/sub/a.pdf',
      '/212/images/Screenshot%20(5).png',
      '/212',
    ]) {
      expect(checkUploadsAccess(p, undefined, asOrg212)).toEqual({ allowed: true });
    }
  });

  it('another organization\'s folder is refused', () => {
    for (const p of ['/213/images/a.png', '/2120/images/a.png', '/21/images/a.png', '/1/documents/a.pdf']) {
      expect(checkUploadsAccess(p, undefined, asOrg212)).toEqual({
        allowed: false,
        status: 403,
        message: 'This file belongs to a different organization.',
      });
    }
  });

  it('leading zeros do not match (0212 is not 212)', () => {
    expect(checkUploadsAccess('/0212/images/a.png', undefined, asOrg212).allowed).toBe(false);
    expect(checkUploadsAccess('/212/images/a.png', undefined, { orgId: 212 }).allowed).toBe(true);
  });

  it('path tricks cannot jump from own folder into another one', () => {
    for (const p of [
      '/212/../213/images/a.png',
      '/212/%2e%2e/213/images/a.png',
      '/212/..%2f213/images/a.png',
      '/212/images/../../213/images/a.png',
      '//213/images/a.png',
      '/./213/images/a.png',
    ]) {
      expect(checkUploadsAccess(p, undefined, asOrg212).allowed).toBe(false);
    }
  });

  it('a session without an org id is refused (fail closed), even for a folder id', () => {
    const d = checkUploadsAccess('/212/images/a.png', undefined, {});
    expect(d).toEqual({
      allowed: false,
      status: 403,
      message: 'Your organization could not be verified for this file.',
    });
  });

  it('login is still checked first', () => {
    expect((checkUploadsAccess('/212/images/a.png', undefined, undefined) as any).status).toBe(401);
  });
});

/**
 * Real server: the guard in front of the real express.static, the same shape
 * as main.ts. Raw http.request is used on purpose — fetch / supertest tidy `..`
 * out of the URL before sending, which would hide the bug.
 */
describe('guard + express.static (same wiring as main.ts)', () => {
  let server: http.Server;
  let port: number;
  let dir: string;

  const get = (p: string): Promise<{ status: number; body: string }> =>
    new Promise((resolve, reject) => {
      http
        .get({ port, path: p }, (res) => {
          let body = '';
          res.on('data', (c) => (body += c));
          res.on('end', () => resolve({ status: res.statusCode || 0, body }));
        })
        .on('error', reject);
    });

  beforeAll((done) => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'uploads-guard-'));
    fs.writeFileSync(path.join(dir, 'loose.pdf'), 'LOOSE');
    fs.mkdirSync(path.join(dir, '999', 'images'), { recursive: true });
    fs.mkdirSync(path.join(dir, '265', 'images'), { recursive: true });
    fs.writeFileSync(path.join(dir, '999', 'images', 'a.png'), 'T999-OWN');
    fs.writeFileSync(path.join(dir, '265', 'images', 's.png'), 'T265-SECRET');

    const app = express();
    // Stand-in for sessionBindingMiddleware: logged in as organization 999.
    app.use((req: any, _res, next) => {
      req.sessionClaims = { orgId: 999, expired: false };
      next();
    });
    // Cast: @types/express v5 expects handlers to return void; ours returns the
    // response after sending a 401/403, which is fine at runtime.
    app.use('/uploads', uploadsAccessMiddleware() as express.RequestHandler);
    app.use('/uploads', express.static(dir, { index: false, fallthrough: false }));
    app.use((err: any, _req: any, res: any, _next: any) => res.status(err.status || 500).end('ERR'));
    server = app.listen(0, () => {
      port = (server.address() as any).port;
      done();
    });
  });

  afterAll((done) => {
    server.close(() => {
      fs.rmSync(dir, { recursive: true, force: true });
      done();
    });
  });

  it('a file outside the organization folders: 403', async () => {
    expect((await get('/uploads/loose.pdf')).status).toBe(403);
  });

  it('own tenant folder file: 200', async () => {
    expect(await get('/uploads/999/images/a.png')).toEqual({ status: 200, body: 'T999-OWN' });
  });

  it('another tenant folder file: 403', async () => {
    expect((await get('/uploads/265/images/s.png')).status).toBe(403);
  });

  it.each([
    '/uploads/999/../265/images/s.png',
    '/uploads/999/%2e%2e/265/images/s.png',
    '/uploads/999/..%2f265/images/s.png',
    '/uploads//265/images/s.png',
    '/uploads/./265/images/s.png',
  ])('another tenant folder via %s never returns the file', async (p) => {
    const r = await get(p);
    expect(r.body).not.toContain('T265-SECRET');
    expect([403, 404]).toContain(r.status);
  });
});
