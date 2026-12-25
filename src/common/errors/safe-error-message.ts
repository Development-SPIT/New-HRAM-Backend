import { HttpException, Logger } from '@nestjs/common';

/**
 * Turns any caught error into text that is safe to send to the browser.
 *
 *  - Deliberate messages (HttpException and plain Errors thrown by our own code)
 *    pass through, so users still see "Stock quantity must be a positive whole number."
 *  - Database / driver / network errors never reach the client. They get a
 *    friendly line (known Postgres codes) or the fallback.
 *  - Text that looks like internal detail (schema or table names, SQL, file paths,
 *    stack frames, connection errors) is replaced by the fallback.
 *  - The original error is always written to the server log when something is hidden.
 *
 * No Nest DI, no TypeORM import: it can be used from any controller or service.
 */

export const GENERIC_ERROR_MESSAGE = 'Something went wrong. Please try again.';

const logger = new Logger('SafeError');

// Postgres SQLSTATE -> message that is safe to show.
const PG_FRIENDLY: Record<string, string> = {
  '23505': 'This record already exists.',
  '23503': 'This record is linked to other data and cannot be changed or removed.',
  '23502': 'A required value is missing.',
  '23514': 'A value is not allowed.',
  '22001': 'A value is too long.',
  '22003': 'A number is out of range.',
  '22P02': 'A value has an invalid format.',
  '40P01': 'The system is busy. Please try again.',
  '57014': 'The request took too long. Please try again.',
};

// Text that must never leave the server.
const SENSITIVE: RegExp[] = [
  /\b(relation|column|table|schema|constraint|tuple|sequence|trigger)\b[^.]{0,80}\b(does not exist|already exists|violates|of relation)\b/i,
  /\b(duplicate key|violates (unique|foreign key|not-null|check) constraint|null value in column|invalid input syntax|syntax error at or near|operator does not exist|function [\w.]+\(.*\) does not exist|permission denied for|could not serialize|deadlock detected)\b/i,
  /\b(select|insert\s+into|update|delete\s+from)\b[\s\S]{0,200}\b(from|into|set|where|values)\b/i,
  /\borg_[a-z0-9_]+/i,
  /\b(ECONNREFUSED|ECONNRESET|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|EPIPE)\b/,
  /\b(QueryFailedError|TypeORMError|EntityNotFoundError|EntityMetadataNotFoundError|AxiosError|SequelizeError)\b/,
  /Request failed with status code \d{3}/i,
  /password authentication failed|no pg_hba|connection terminated|Connection is closed|timeout exceeded when trying to connect|too many clients/i,
  /\bat\s+[\w$.<>\[\] ]+\s+\(.*:\d+:\d+\)/,
  /(?:[A-Za-z]:\\|\/)(?:Users|home|usr|var|app|opt|srv|node_modules|src|dist)[\\/]/,
  /\bjwt (malformed|expired)|invalid signature|secretOrPrivateKey/i,
];

const MAX_LENGTH = 300;

function looksSensitive(text: string): boolean {
  return SENSITIVE.some((re) => re.test(text));
}

function isDriverError(err: any): boolean {
  if (!err || typeof err !== 'object') return false;
  if (err.driverError || err.name === 'QueryFailedError' || err.name === 'EntityNotFoundError') return true;
  // pg errors carry a 5-character SQLSTATE in `code` and usually a `severity`/`routine`
  return typeof err.code === 'string' && /^[0-9A-Z]{5}$/.test(err.code) && ('severity' in err || 'routine' in err || 'detail' in err);
}

function isNetworkOrHttpClientError(err: any): boolean {
  if (!err || typeof err !== 'object') return false;
  if (err.isAxiosError || err.name === 'AxiosError') return true;
  return typeof err.code === 'string' && /^(ECONN|ETIMEDOUT|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH|EPIPE)/.test(err.code);
}

function textOf(err: any): string {
  if (err instanceof HttpException) {
    const res: any = err.getResponse();
    if (typeof res === 'string') return res;
    const m = res?.message;
    if (Array.isArray(m)) return m.filter((x) => typeof x === 'string').join('; ');
    if (typeof m === 'string') return m;
    return typeof err.message === 'string' ? err.message : '';
  }
  if (typeof err === 'string') return err;
  return typeof err?.message === 'string' ? err.message : '';
}

export function safeErrorMessage(error: unknown, fallback: string = GENERIC_ERROR_MESSAGE): string {
  const err: any = error;
  try {
    if (isDriverError(err)) {
      const code = err?.code ?? err?.driverError?.code;
      logger.warn(`Hidden database error (${code ?? 'no code'}): ${textOf(err)}`);
      return (code && PG_FRIENDLY[String(code)]) || fallback;
    }
    if (isNetworkOrHttpClientError(err)) {
      logger.warn(`Hidden network/HTTP client error: ${textOf(err)}`);
      return fallback;
    }
    const text = textOf(err).trim();
    if (!text) return fallback;
    if (looksSensitive(text)) {
      logger.warn(`Hidden sensitive error text: ${text.slice(0, 500)}`);
      return fallback;
    }
    return text.length > MAX_LENGTH ? `${text.slice(0, MAX_LENGTH)}...` : text;
  } catch {
    return fallback;
  }
}
