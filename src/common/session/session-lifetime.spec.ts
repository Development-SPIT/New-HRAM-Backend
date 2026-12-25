import {
  classifyRefresh,
  isSessionPastAbsoluteMax,
  parseDurationMs,
  sessionMaxAgeMs,
} from './session-lifetime';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

describe('session-lifetime', () => {
  const saved = { ...process.env };
  const NOW = Date.UTC(2026, 11, 9, 12, 0, 0);

  beforeEach(() => {
    delete process.env.SESSION_ABSOLUTE_MAX;
    delete process.env.SESSION_ABSOLUTE_MAX_REMEMBER;
  });
  afterAll(() => {
    process.env = saved;
  });

  describe('parseDurationMs', () => {
    it('parses s/m/h/d', () => {
      expect(parseDurationMs('90s')).toBe(90_000);
      expect(parseDurationMs('2m')).toBe(120_000);
      expect(parseDurationMs('12h')).toBe(12 * HOUR);
      expect(parseDurationMs('7d')).toBe(7 * DAY);
    });
    it.each(['', 'abc', '12', '-5h', '1.5h', 'h', '10w', '0h', undefined, null])(
      'rejects %p',
      (v) => expect(parseDurationMs(v as any)).toBeNull(),
    );
  });

  describe('sessionMaxAgeMs', () => {
    it('defaults to 12h / 7d', () => {
      expect(sessionMaxAgeMs(false)).toBe(12 * HOUR);
      expect(sessionMaxAgeMs(true)).toBe(7 * DAY);
    });
    it('reads env', () => {
      process.env.SESSION_ABSOLUTE_MAX = '2m';
      process.env.SESSION_ABSOLUTE_MAX_REMEMBER = '3d';
      expect(sessionMaxAgeMs(false)).toBe(120_000);
      expect(sessionMaxAgeMs(true)).toBe(3 * DAY);
    });
    it('falls back to the default on bad env values', () => {
      process.env.SESSION_ABSOLUTE_MAX = 'forever';
      process.env.SESSION_ABSOLUTE_MAX_REMEMBER = '7 days';
      expect(sessionMaxAgeMs(false)).toBe(12 * HOUR);
      expect(sessionMaxAgeMs(true)).toBe(7 * DAY);
    });
  });

  describe('isSessionPastAbsoluteMax', () => {
    it('normal session 11h old is still valid', () => {
      expect(isSessionPastAbsoluteMax(new Date(NOW - 11 * HOUR), false, NOW)).toBe(false);
    });
    it('normal session 13h old is expired', () => {
      expect(isSessionPastAbsoluteMax(new Date(NOW - 13 * HOUR), false, NOW)).toBe(true);
    });
    it('remember-me session 6d old is still valid', () => {
      expect(isSessionPastAbsoluteMax(new Date(NOW - 6 * DAY), true, NOW)).toBe(false);
    });
    it('remember-me session 8d old is expired', () => {
      expect(isSessionPastAbsoluteMax(new Date(NOW - 8 * DAY), true, NOW)).toBe(true);
    });
    it('remember_me null/undefined uses the normal cap', () => {
      expect(isSessionPastAbsoluteMax(new Date(NOW - 13 * HOUR), null, NOW)).toBe(true);
      expect(isSessionPastAbsoluteMax(new Date(NOW - 13 * HOUR), undefined, NOW)).toBe(true);
    });
    it('fails closed on missing or invalid login_at', () => {
      expect(isSessionPastAbsoluteMax(null, false, NOW)).toBe(true);
      expect(isSessionPastAbsoluteMax(undefined, true, NOW)).toBe(true);
      expect(isSessionPastAbsoluteMax('not a date', false, NOW)).toBe(true);
      expect(isSessionPastAbsoluteMax(new Date('x'), false, NOW)).toBe(true);
    });
    it('accepts string timestamps', () => {
      expect(isSessionPastAbsoluteMax(new Date(NOW - HOUR).toISOString(), false, NOW)).toBe(false);
    });
  });

  describe('classifyRefresh', () => {
    const cur = 'sha256:cur';
    const prev = 'sha256:prev';

    it('current', () => {
      expect(classifyRefresh({ current: cur, previous: prev, rotatedAt: NOW }, cur, NOW)).toBe('current');
    });
    it('grace: previous token within 60s of rotation', () => {
      expect(classifyRefresh({ current: cur, previous: prev, rotatedAt: NOW - 59_000 }, prev, NOW)).toBe('grace');
    });
    it('reuse: previous token after the grace window', () => {
      expect(classifyRefresh({ current: cur, previous: prev, rotatedAt: NOW - 61_000 }, prev, NOW)).toBe('reuse');
    });
    it('reuse: previous token with no rotatedAt', () => {
      expect(classifyRefresh({ current: cur, previous: prev }, prev, NOW)).toBe('reuse');
    });
    it('reuse: unknown token', () => {
      expect(classifyRefresh({ current: cur, previous: prev, rotatedAt: NOW }, 'sha256:other', NOW)).toBe('reuse');
    });
    it('legacy: no stored current hash', () => {
      expect(classifyRefresh({}, cur, NOW)).toBe('legacy');
      expect(classifyRefresh(undefined as any, cur, NOW)).toBe('legacy');
    });
    it('honours a custom grace window', () => {
      expect(classifyRefresh({ current: cur, previous: prev, rotatedAt: NOW - 5_000 }, prev, NOW, 1_000)).toBe('reuse');
    });
  });
});
