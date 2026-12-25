import { assertSecurityEnv } from './security-env.check';

const STRONG_A = 'A'.repeat(32);
const STRONG_B = 'B'.repeat(32);
const STRONG_C = 'C'.repeat(40) + '_cookie_encrypt_key_1234';
const STRONG_D = 'D'.repeat(40) + '_password_link_key_12345';
const STRONG_E = 'E'.repeat(40) + '_jwt_secret_key_12345678';

describe('assertSecurityEnv', () => {
  const snapshot = { ...process.env };

  beforeEach(() => {
    process.env = {
      ...snapshot,
      NODE_ENV: 'development',
      CORS_ORIGINS: 'http://localhost:3006',
      COOKIE_SECURE: 'false',
      ENABLE_SWAGGER: 'true',
      JWT_ACCESS_SECRET_KEY: STRONG_A,
      JWT_REFRESH_SECRET_KEY: STRONG_B,
      COOKIES_ENCRYPTION: STRONG_C,
      PASSWORD_LINK_SECRET: STRONG_D,
      JWT_SECRET: STRONG_E,
      BILLING_INTERNAL_API_KEY: 'F'.repeat(40),
      BILLING_API_URL: 'http://localhost:8012',
      HRMS_API_URL: 'http://localhost:8014',
      DB_HOST: 'localhost',
      DB_PORT: '5432',
      DB_USERNAME: 'postgres',
      DB_PASSWORD: 'StrongProdDbPassword!234',
      DB_DATABASE: 'hrms_management',
    };
  });

  afterAll(() => {
    process.env = snapshot;
  });

  it('passes when all secrets are strong and distinct in dev', () => {
    expect(() => assertSecurityEnv()).not.toThrow();
  });

  it('throws naming the variable without printing its value when a secret is short', () => {
    process.env.JWT_ACCESS_SECRET_KEY = 'short_11_ch';
    expect(() => assertSecurityEnv()).toThrow(/JWT_ACCESS_SECRET_KEY/);
    try {
      assertSecurityEnv();
    } catch (e: any) {
      expect(e.message).not.toContain('short_11_ch');
    }
  });

  it('throws when access secret equals refresh secret', () => {
    process.env.JWT_REFRESH_SECRET_KEY = STRONG_A;
    expect(() => assertSecurityEnv()).toThrow(/JWT_REFRESH_SECRET_KEY.*JWT_ACCESS_SECRET_KEY/);
  });

  it('throws when NODE_ENV=production and COOKIE_SECURE=false', () => {
    process.env.NODE_ENV = 'production';
    process.env.ENABLE_SWAGGER = 'false';
    process.env.COOKIE_SECURE = 'false';
    expect(() => assertSecurityEnv()).toThrow(/COOKIE_SECURE/);
  });

  it('throws when https:// CORS_ORIGINS is set without NODE_ENV and cookies are insecure', () => {
    delete process.env.NODE_ENV;
    process.env.CORS_ORIGINS = 'https://app.example.com';
    process.env.COOKIE_SECURE = 'false';
    process.env.ENABLE_SWAGGER = 'false';
    expect(() => assertSecurityEnv()).toThrow(/COOKIE_SECURE/);
  });

  it('throws when ENABLE_SWAGGER=true in production', () => {
    process.env.NODE_ENV = 'production';
    process.env.COOKIE_SECURE = 'true';
    process.env.ENABLE_SWAGGER = 'true';
    expect(() => assertSecurityEnv()).toThrow(/ENABLE_SWAGGER/);
  });

  it('throws when a required DB_* variable is missing', () => {
    delete process.env.DB_HOST;
    expect(() => assertSecurityEnv()).toThrow(/DB_HOST/);

    process.env.DB_HOST = 'localhost';
    process.env.DB_PASSWORD = '   ';
    expect(() => assertSecurityEnv()).toThrow(/DB_PASSWORD/);
  });

  it('throws when DB_PORT is invalid', () => {
    process.env.DB_PORT = 'abc';
    expect(() => assertSecurityEnv()).toThrow(/DB_PORT/);

    process.env.DB_PORT = '70000';
    expect(() => assertSecurityEnv()).toThrow(/DB_PORT/);
  });

  it('allows short local DB_PASSWORD in dev, but rejects weak DB_PASSWORD in production without printing it', () => {
    process.env.DB_PASSWORD = 'postgres';
    expect(() => assertSecurityEnv()).not.toThrow();

    process.env.NODE_ENV = 'production';
    process.env.COOKIE_SECURE = 'true';
    process.env.ENABLE_SWAGGER = 'false';
    expect(() => assertSecurityEnv()).toThrow(/DB_PASSWORD/);
    try {
      assertSecurityEnv();
    } catch (e: any) {
      expect(e.message).not.toContain('postgres');
    }
  });

  it('rejects the old shared Asset key as JWT_SECRET', () => {
    process.env.JWT_SECRET = 'Asset@2024';
    expect(() => assertSecurityEnv()).toThrow(/JWT_SECRET/);
  });

  it('requires token keys of exactly 32 characters', () => {
    process.env.JWT_REFRESH_SECRET_KEY = 'B'.repeat(48);
    expect(() => assertSecurityEnv()).toThrow(/JWT_REFRESH_SECRET_KEY must be exactly 32/);
  });

  it('requires the Billing key and the service addresses', () => {
    delete process.env.BILLING_INTERNAL_API_KEY;
    expect(() => assertSecurityEnv()).toThrow(/BILLING_INTERNAL_API_KEY/);
    process.env.BILLING_INTERNAL_API_KEY = 'F'.repeat(40);
    process.env.HRMS_API_URL = '';
    expect(() => assertSecurityEnv()).toThrow(/HRMS_API_URL/);
  });

  it('refuses to start against an Asset database', () => {
    process.env.DB_DATABASE = 'asset_management';
    expect(() => assertSecurityEnv()).toThrow(/Asset database/);
  });

  it('production: HOST not loopback only warns; HOST_BIND_STRICT=true throws', () => {
    process.env.NODE_ENV = 'production';
    process.env.COOKIE_SECURE = 'true';
    process.env.ENABLE_SWAGGER = 'false';
    process.env.SOCKET_AUTH_MODE = 'enforce';
    process.env.SOCKET_TICKET_SECRET = 'S'.repeat(40) + '_socket_ticket_secret_123';
    process.env.SOCKET_CORS_ORIGINS = 'https://example.com';
    delete process.env.HOST;
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      expect(() => assertSecurityEnv()).not.toThrow();
      expect(warn.mock.calls.some((c) => String(c[0]).includes('HOST'))).toBe(true);

      warn.mockClear();
      process.env.HOST = '127.0.0.1';
      expect(() => assertSecurityEnv()).not.toThrow();
      expect(warn.mock.calls.some((c) => String(c[0]).includes('HOST is not'))).toBe(false);

      process.env.HOST = '0.0.0.0';
      process.env.HOST_BIND_STRICT = 'true';
      expect(() => assertSecurityEnv()).toThrow(/HOST/);
    } finally {
      warn.mockRestore();
    }
  });
});
