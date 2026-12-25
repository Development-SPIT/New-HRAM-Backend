import { sanitizeLogDetails } from './security-logger';

/** Keeps what is needed to debug an error and drops what may hold personal data or keys. */
export function redactLogArg(arg: any): unknown {
  if (!arg || typeof arg !== 'object') return arg;

  // axios errors carry the whole request: internal API key, cookies and body.
  if (arg.isAxiosError) {
    return {
      name: arg.name,
      message: arg.message,
      code: arg.code,
      method: arg.config?.method,
      url: String(arg.config?.url ?? '').split('?')[0],
      status: arg.response?.status,
      responseMessage: arg.response?.data?.message,
    };
  }

  // TypeORM query errors carry the bound values (names, e-mails, password hashes).
  if (arg instanceof Error) {
    return arg.stack || `${arg.name}: ${arg.message}`;
  }

  return Array.isArray(arg) ? arg.map(redactLogArg) : sanitizeLogDetails(arg);
}

/** Applies the redaction to console.error and console.warn. */
export function applyConsoleRedaction(target: Console = console): void {
  for (const name of ['error', 'warn'] as const) {
    const original = target[name].bind(target);
    target[name] = (...args: unknown[]) => original(...args.map(redactLogArg));
  }
}
