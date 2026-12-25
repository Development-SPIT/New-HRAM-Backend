import { AddressInfo } from 'net';
import { createBodyParsers, isBulkBodyPath } from './body-limits';

// eslint-disable-next-line @typescript-eslint/no-var-requires
const express = require('express');

describe('isBulkBodyPath', () => {
  it.each([
    '/asset-categories/bulkCategories',
    '/asset-subcategories/bulkSubcategories',
    '/asset-items/bulk-create-item',
    '/asset-cost-center/create-bulk-cost-centers',
    '/locations/create-bulk-locations',
    '/organizational-profile/bulk-excle-import-user',
    '/organizational-profile/import-excle-for-branches',
    '/organizational-profile/updateOrganizationalProfile',
    '/asset-items/bulk-create-item?x=1',
  ])('big: %s', (p) => expect(isBulkBodyPath(p)).toBe(true));

  it.each(['/auth/login', '/asset-items/create-item', '/organizational-profile/getUsers', '/', ''])(
    'small: %s',
    (p) => expect(isBulkBodyPath(p)).toBe(false),
  );
});

describe('createBodyParsers (real http)', () => {
  let server: any;
  let base: string;
  const big = JSON.stringify({ d: 'x'.repeat(3 * 1024 * 1024) });
  const small = JSON.stringify({ d: 'x'.repeat(1000) });

  function start(env: NodeJS.ProcessEnv = {}) {
    const app = express();
    app.use(createBodyParsers(env));
    app.post('*', (req: any, res: any) => res.json({ ok: true, len: JSON.stringify(req.body).length }));
    app.use((err: any, _req: any, res: any, _next: any) => res.status(err.status || 500).json({ err: err.type }));
    return new Promise<void>((resolve) => {
      server = app.listen(0, () => {
        base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
        resolve();
      });
    });
  }
  afterEach(() => new Promise<void>((r) => (server ? server.close(() => r()) : r())));

  const post = (path: string, body: string) =>
    fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json' }, body });

  it('small body passes on a normal route', async () => {
    await start();
    expect((await post('/auth/login', small)).status).toBe(200);
  });

  it('3mb body is refused (413) on a normal route', async () => {
    await start();
    expect((await post('/asset-items/create-item', big)).status).toBe(413);
  });

  it('3mb body passes on bulk routes', async () => {
    await start();
    expect((await post('/asset-categories/bulkCategories', big)).status).toBe(200);
    expect((await post('/asset-items/bulk-create-item', big)).status).toBe(200);
  });

  it('JSON_BODY_LIMIT=20mb restores the old limit everywhere', async () => {
    await start({ JSON_BODY_LIMIT: '20mb' });
    expect((await post('/auth/login', big)).status).toBe(200);
  });

  it('urlencoded body still parses', async () => {
    await start();
    const r = await fetch(base + '/x', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'a=1&b=2',
    });
    expect(r.status).toBe(200);
  });
});
