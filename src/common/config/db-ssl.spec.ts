import { writeFileSync, mkdtempSync } from 'fs';
import { join } from 'path';
import { tmpdir } from 'os';
import { buildDbSsl } from './db-ssl';

describe('buildDbSsl', () => {
  it('is off by default', () => {
    expect(buildDbSsl({})).toBeUndefined();
    expect(buildDbSsl({ DB_SSL: 'false' })).toBeUndefined();
  });

  it('DB_SSL=true checks the certificate by default', () => {
    expect(buildDbSsl({ DB_SSL: 'true' })).toEqual({ rejectUnauthorized: true });
    expect(buildDbSsl({ DB_SSL: ' TRUE ' })).toEqual({ rejectUnauthorized: true });
  });

  it('DB_SSL_REJECT_UNAUTHORIZED=false turns the check off', () => {
    expect(buildDbSsl({ DB_SSL: 'true', DB_SSL_REJECT_UNAUTHORIZED: 'false' })).toEqual({ rejectUnauthorized: false });
  });

  it('reads DB_SSL_CA from a file or from PEM text', () => {
    const pem = '-----BEGIN CERTIFICATE-----\nabc\n-----END CERTIFICATE-----\n';
    const f = join(mkdtempSync(join(tmpdir(), 'ca-')), 'ca.pem');
    writeFileSync(f, pem);
    expect(buildDbSsl({ DB_SSL: 'true', DB_SSL_CA: f })?.ca).toBe(pem);
    expect(buildDbSsl({ DB_SSL: 'true', DB_SSL_CA: pem.replace(/\n/g, '\\n') })?.ca).toBe(pem);
  });

  it('gives a clear error (without the path) when the CA file is missing', () => {
    expect(() => buildDbSsl({ DB_SSL: 'true', DB_SSL_CA: '/nope/secret-path.pem' })).toThrow(/DB_SSL_CA/);
    try { buildDbSsl({ DB_SSL: 'true', DB_SSL_CA: '/nope/secret-path.pem' }); } catch (e: any) {
      expect(e.message).not.toContain('secret-path');
    }
  });
});
