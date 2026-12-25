import { applyConsoleLogLevel, isSecurityLogLine } from './console-level';

function fakeConsole() {
  const calls: Record<string, unknown[][]> = { log: [], info: [], debug: [], warn: [], error: [] };
  const c: any = {};
  for (const k of Object.keys(calls)) c[k] = (...a: unknown[]) => calls[k].push(a);
  return { c: c as Console, calls };
}
const sec = JSON.stringify({ ts: 'x', level: 'info', service: 'hrms-backend', event: 'USER_CHANGED' });

describe('applyConsoleLogLevel', () => {
  it('default / all / unknown value changes nothing', () => {
    for (const v of [undefined, '', 'all', 'verbose']) {
      const { c, calls } = fakeConsole();
      expect(applyConsoleLogLevel(v, c)).toBe('all');
      c.log('a'); c.warn('b');
      expect(calls.log).toHaveLength(1);
      expect(calls.warn).toHaveLength(1);
    }
  });

  it('warn: mutes log/info/debug but keeps warn, error and security lines', () => {
    const { c, calls } = fakeConsole();
    expect(applyConsoleLogLevel('WARN', c)).toBe('warn');
    c.log('noise'); c.info('noise'); c.debug('noise'); c.warn('keep'); c.error('keep');
    c.log(sec);
    expect(calls.log).toEqual([[sec]]);
    expect(calls.info).toHaveLength(0);
    expect(calls.debug).toHaveLength(0);
    expect(calls.warn).toHaveLength(1);
    expect(calls.error).toHaveLength(1);
  });

  it('error: also mutes warn, but never error and never security lines', () => {
    const { c, calls } = fakeConsole();
    applyConsoleLogLevel('error', c);
    c.warn('noise'); c.warn(sec); c.error('keep');
    expect(calls.warn).toEqual([[sec]]);
    expect(calls.error).toHaveLength(1);
  });

  it('only real security lines are recognised', () => {
    expect(isSecurityLogLine([sec])).toBe(true);
    expect(isSecurityLogLine(['{"ts":"x"}'])).toBe(false);
    expect(isSecurityLogLine(['hello', sec])).toBe(false);
    expect(isSecurityLogLine([{ ts: 1 }])).toBe(false);
  });
});
