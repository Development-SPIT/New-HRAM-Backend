import { readFileSync } from 'fs';

/**
 * Optional TLS for the Postgres connection. Off unless DB_SSL=true, so local dev is unchanged.
 *  DB_SSL=true                      turn TLS on (certificate is checked)
 *  DB_SSL_REJECT_UNAUTHORIZED=false skip the certificate check (not recommended)
 *  DB_SSL_CA=<path or PEM text>     trust this CA (for a private / self-signed CA)
 * Only turn it on after the Postgres server has TLS, or the app will not connect.
 */
export function buildDbSsl(
  env: NodeJS.ProcessEnv = process.env,
): { rejectUnauthorized: boolean; ca?: string } | undefined {
  if ((env.DB_SSL ?? '').trim().toLowerCase() !== 'true') return undefined;

  const rejectUnauthorized = (env.DB_SSL_REJECT_UNAUTHORIZED ?? '').trim().toLowerCase() !== 'false';
  const out: { rejectUnauthorized: boolean; ca?: string } = { rejectUnauthorized };

  const caRaw = (env.DB_SSL_CA ?? '').trim();
  if (caRaw) {
    if (caRaw.includes('BEGIN CERTIFICATE')) {
      out.ca = caRaw.replace(/\\n/g, '\n');
    } else {
      try {
        out.ca = readFileSync(caRaw, 'utf8');
      } catch {
        throw new Error('[DbSsl] DB_SSL_CA is set but the file could not be read. Check the path.');
      }
    }
  }
  return out;
}
