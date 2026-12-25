const MIN_SECRET_LEN = 32;
const PLACEHOLDERS = new Set([
  'changeme',
  'secret',
  'your-secret-here',
  'your_secret_here',
  'replace-me',
  'password',
  'default',
  'asset@2024',
]);

function isProductionEnv(): boolean {
  if (process.env.NODE_ENV === 'production') return true;
  const cors = (process.env.CORS_ORIGINS ?? '')
    .split(',')
    .map((o) => o.trim().toLowerCase())
    .filter(Boolean);
  return cors.some((o) => o.startsWith('https://'));
}

const GEN_SECRET_CMD =
  "node -e \"console.log(require('crypto').randomBytes(24).toString('base64url'))\"";

function assertStrongSecret(name: string, value: string | undefined, seen: Map<string, string>): void {
  const v = (value ?? '').trim();
  if (!v) {
    throw new Error(
      `[SecurityEnv] ${name} is missing or empty in .env.\n` +
        `Fix: Generate a strong key and add ${name}=<generated-value> to .env:\n` +
        `  ${GEN_SECRET_CMD}`,
    );
  }
  if (v.length < MIN_SECRET_LEN) {
    throw new Error(
      `[SecurityEnv] ${name} is too short (must be at least ${MIN_SECRET_LEN} characters).\n` +
        `Fix: Generate a new 32+ character key and update ${name} in .env:\n` +
        `  ${GEN_SECRET_CMD}`,
    );
  }
  if (PLACEHOLDERS.has(v.toLowerCase())) {
    throw new Error(
      `[SecurityEnv] ${name} uses a weak/default placeholder value.\n` +
        `Fix: Replace ${name} in .env with a newly generated key:\n` +
        `  ${GEN_SECRET_CMD}`,
    );
  }
  const existing = seen.get(v);
  if (existing) {
    throw new Error(
      `[SecurityEnv] ${name} must be different from ${existing}.\n` +
        `Fix: Generate a separate key for ${name} in .env:\n` +
        `  ${GEN_SECRET_CMD}`,
    );
  }
  seen.set(v, name);
}

const WEAK_DB_PASSWORDS = new Set([
  'postgres',
  'password',
  'admin',
  'root',
  '123456',
  '12345678',
  'changeme',
  'secret',
  'test',
]);

function assertDatabaseEnv(): void {
  const required = ['DB_HOST', 'DB_PORT', 'DB_USERNAME', 'DB_PASSWORD', 'DB_DATABASE'] as const;
  for (const name of required) {
    const val = (process.env[name] ?? '').trim();
    if (!val) {
      throw new Error(
        `[SecurityEnv] ${name} is missing or empty in .env.\n` +
          `Fix: Set ${name} in your backend .env file before starting the server.`,
      );
    }
  }

  // HRMS has its own database; this stops a copied Asset .env before the first query.
  if (/asset/i.test(process.env.DB_DATABASE ?? '')) {
    throw new Error(
      '[SecurityEnv] DB_DATABASE looks like an Asset database.\n' +
        'Fix: Set DB_DATABASE to the HRMS database (for example: hrms_management).',
    );
  }

  const portNum = Number((process.env.DB_PORT ?? '').trim());
  if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
    throw new Error(
      '[SecurityEnv] DB_PORT is invalid.\nFix: Set DB_PORT in .env to a valid port number (for example: 5432).',
    );
  }

  if (isProductionEnv()) {
    const dbPassword = (process.env.DB_PASSWORD ?? '').trim();
    if (dbPassword.length < 12 || WEAK_DB_PASSWORDS.has(dbPassword.toLowerCase())) {
      throw new Error(
        '[SecurityEnv] DB_PASSWORD is too weak for production.\n' +
          'Fix: Use a strong database password (at least 12 characters and not a common default password) in production .env.',
      );
    }
  }
}

/**
 * Validates security-critical environment variables at application boot.
 * Never prints secret values in error messages.
 */
export function assertSecurityEnv(): void {
  const seen = new Map<string, string>();

  assertStrongSecret('JWT_ACCESS_SECRET_KEY', process.env.JWT_ACCESS_SECRET_KEY, seen);
  assertStrongSecret('JWT_REFRESH_SECRET_KEY', process.env.JWT_REFRESH_SECRET_KEY, seen);
  assertStrongSecret('COOKIES_ENCRYPTION', process.env.COOKIES_ENCRYPTION, seen);
  assertStrongSecret('JWT_SECRET', process.env.JWT_SECRET, seen);

  // jose uses these two directly as AES-256 keys, so any other length only fails at the first login.
  for (const name of ['JWT_ACCESS_SECRET_KEY', 'JWT_REFRESH_SECRET_KEY'] as const) {
    if (Buffer.byteLength(process.env[name] ?? '', 'utf8') !== 32) {
      throw new Error(
        `[SecurityEnv] ${name} must be exactly 32 characters.\n` +
          `Fix: Generate a new key and update ${name} in .env:\n  ${GEN_SECRET_CMD}`,
      );
    }
  }

  // Billing and HRMS call each other with this key; without it Billing could not be trusted.
  assertStrongSecret('BILLING_INTERNAL_API_KEY', process.env.BILLING_INTERNAL_API_KEY, seen);
  for (const name of ['BILLING_API_URL', 'HRMS_API_URL'] as const) {
    if (!/^https?:\/\/\S+$/i.test((process.env[name] ?? '').trim())) {
      throw new Error(
        `[SecurityEnv] ${name} is missing or not a http(s) address.\nFix: Set ${name} in the HRMS backend .env.`,
      );
    }
  }

  if (process.env.PASSWORD_LINK_SECRET !== undefined && process.env.PASSWORD_LINK_SECRET !== '') {
    assertStrongSecret('PASSWORD_LINK_SECRET', process.env.PASSWORD_LINK_SECRET, seen);
  }

  assertDatabaseEnv();

  if (isProductionEnv()) {
    const cookieSecure = (process.env.COOKIE_SECURE ?? '').trim().toLowerCase();
    if (cookieSecure === 'false' || (process.env.NODE_ENV !== 'production' && cookieSecure !== 'true')) {
      throw new Error(
        '[SecurityEnv] Production detected (NODE_ENV=production or https:// CORS_ORIGINS) but cookies are not Secure. Set NODE_ENV=production and COOKIE_SECURE=true.',
      );
    }

    if (process.env.ENABLE_SWAGGER === 'true') {
      throw new Error('[SecurityEnv] ENABLE_SWAGGER=true is not allowed in production');
    }

    if ((process.env.TENANT_SEARCH_PATH_GUARD ?? '').trim().toLowerCase() === 'off') {
      throw new Error(
        '[SecurityEnv] TENANT_SEARCH_PATH_GUARD=off is not allowed in production.\n' +
          'Fix: Remove TENANT_SEARCH_PATH_GUARD from .env or set it to on.',
      );
    }

    // Network bind and DB TLS: warn only, never blocks boot (Docker / other layouts may need 0.0.0.0).
    const bindHost = (process.env.HOST ?? '').trim().toLowerCase();
    if (!['127.0.0.1', 'localhost', '::1'].includes(bindHost)) {
      const hostMsg =
        '[SecurityEnv] HOST is not 127.0.0.1 in production: the API port may be reachable from outside. ' +
        'Set HOST=127.0.0.1 when nginx runs on the same machine.';
      if ((process.env.HOST_BIND_STRICT ?? '').trim().toLowerCase() === 'true') {
        throw new Error(hostMsg);
      }
      console.warn(hostMsg);
    }
    const dbHost = (process.env.DB_HOST ?? '').trim().toLowerCase();
    const dbLocal = ['localhost', '127.0.0.1', '::1'].includes(dbHost);
    if (!dbLocal && (process.env.DB_SSL ?? '').trim().toLowerCase() !== 'true') {
      console.warn('[SecurityEnv] DB_SSL is not true and DB_HOST is not local: database traffic is not encrypted.');
    }
  }
}
