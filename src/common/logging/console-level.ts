/**
 * Optional switch to cut console noise without editing thousands of console.* calls.
 *
 *   CONSOLE_LOG_LEVEL unset or "all"  -> nothing changes (default)
 *   CONSOLE_LOG_LEVEL=warn            -> console.log / info / debug are muted
 *   CONSOLE_LOG_LEVEL=error           -> console.log / info / debug / warn are muted
 *
 * console.error is never muted. Security and audit lines written by SecurityLogger
 * (JSON lines with "ts" and "event") are always kept, whatever the level.
 */
export type ConsoleLevel = 'all' | 'warn' | 'error';

export function isSecurityLogLine(args: unknown[]): boolean {
  const first = args[0];
  return (
    typeof first === 'string' &&
    first.startsWith('{"ts":') &&
    first.includes('"event":"') &&
    first.includes('"service":"')
  );
}

export function applyConsoleLogLevel(
  level: string | undefined = process.env.CONSOLE_LOG_LEVEL,
  target: Console = console,
): ConsoleLevel {
  const wanted = String(level ?? 'all').trim().toLowerCase();
  const resolved: ConsoleLevel = wanted === 'warn' || wanted === 'error' ? wanted : 'all';
  if (resolved === 'all') return resolved;

  const mute = (name: 'log' | 'info' | 'debug' | 'warn') => {
    const original = (target as any)[name].bind(target);
    (target as any)[name] = (...args: unknown[]) => {
      if (isSecurityLogLine(args)) original(...args);
    };
  };
  mute('log');
  mute('info');
  mute('debug');
  if (resolved === 'error') mute('warn');
  return resolved;
}
