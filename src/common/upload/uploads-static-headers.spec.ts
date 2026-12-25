import express = require('express');
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import request = require('supertest');
import { uploadsStaticHeaders } from './uploads-static-headers';

describe('uploadsStaticHeaders', () => {
  let root: string;
  let app: express.Express;
  const SVG = '<svg xmlns="http://www.w3.org/2000/svg"><path d="M0 0h1v1z"/></svg>';

  beforeAll(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'uh-'));
    fs.mkdirSync(path.join(root, 'public'));
    fs.mkdirSync(path.join(root, 'uploads', '212', 'images'), { recursive: true });
    fs.writeFileSync(path.join(root, 'public', 'app-icon.svg'), SVG);
    fs.writeFileSync(path.join(root, 'uploads', '212', 'images', 'old.svg'), SVG);
    fs.writeFileSync(path.join(root, 'uploads', '212', 'images', 'old.HTML'), '<script>alert(1)</script>');
    fs.writeFileSync(path.join(root, 'uploads', '212', 'images', 'a.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]));
    app = express();
    // same order as main.ts: public first, then the uploads mount with headers
    app.use(express.static(path.join(root, 'public'), { index: false }));
    app.use('/uploads', express.static(path.join(root, 'uploads'), { index: false, fallthrough: false, setHeaders: uploadsStaticHeaders }));
  });
  afterAll(() => fs.rmSync(root, { recursive: true, force: true }));

  it('the application-owned SVG in public/ still works as an image', async () => {
    const r = await request(app).get('/app-icon.svg');
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toMatch(/image\/svg\+xml/);
    expect(r.headers['content-disposition']).toBeUndefined();
    expect(Buffer.from(r.body).toString()).toBe(SVG);
  });

  it('an old SVG under /uploads is served locked down', async () => {
    const r = await request(app).get('/uploads/212/images/old.svg');
    expect(r.status).toBe(200);
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['content-disposition']).toBe('attachment');
    expect(r.headers['content-security-policy']).toMatch(/sandbox/);
    expect(r.headers['content-security-policy']).toMatch(/default-src 'none'/);
  });

  it('upper-case extensions and html are locked down too', async () => {
    const r = await request(app).get('/uploads/212/images/old.HTML');
    expect(r.headers['content-disposition']).toBe('attachment');
    expect(r.headers['content-security-policy']).toMatch(/sandbox/);
  });

  it('a normal image gets nosniff only and shows inline', async () => {
    const r = await request(app).get('/uploads/212/images/a.png');
    expect(r.status).toBe(200);
    expect(r.headers['x-content-type-options']).toBe('nosniff');
    expect(r.headers['content-disposition']).toBeUndefined();
    expect(r.headers['content-security-policy']).toBeUndefined();
  });
});
