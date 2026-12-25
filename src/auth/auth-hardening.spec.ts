/**
 * Authentication Failures fix, Asset side: crypto OTPs and throttled reset routes.
 * Source-level checks, so no database or Redis is needed.
 */
import * as fs from 'fs';
import * as path from 'path';

const read = (f: string) => fs.readFileSync(path.join(__dirname, f), 'utf8').replace(/\r/g, '');

describe('Asset auth OTP generation', () => {
  const src = read('auth.service.ts');

  it('no live OTP uses Math.random', () => {
    const live = src.split('\n').filter((l) => !l.trim().startsWith('//'));
    expect(live.join('\n')).not.toMatch(/Math\.random\(\)\s*\*\s*900000/);
  });

  it('both live OTP spots use crypto.randomInt with the same 6-digit range', () => {
    expect(src).toMatch(/import \{[^}]*\brandomInt\b[^}]*\} from 'crypto';/);
    const live = src.split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
    expect(live.match(/randomInt\(100000, 1000000\)\.toString\(\)/g)).toHaveLength(2);
  });

  it('randomInt(100000, 1000000) is always exactly 6 digits', () => {
    const { randomInt } = require('crypto');
    for (let i = 0; i < 20000; i++) {
      expect(randomInt(100000, 1000000).toString()).toMatch(/^[1-9]\d{5}$/);
    }
  });
});

describe('Asset auth.controller throttles', () => {
  const lines = read('auth.controller.ts').split('\n');
  const above = (needle: string, n: number) => {
    const i = lines.findIndex((l) => l.trim() === needle);
    expect(i).toBeGreaterThan(0);
    return lines.slice(i - n, i).map((l) => l.trim());
  };

  it('reset-password is throttled (10/min per account, 30/min per IP) and still @Public', () => {
    const a = above("@Post('reset-password')", 2);
    expect(a).toEqual(['@Public()', '@AuthThrottle(10)']);
  });

  it('validate-reset-link is throttled (10/min per account, 30/min per IP) and still @Public', () => {
    const a = above("@Get('validate-reset-link')", 2);
    expect(a).toEqual(['@Public()', '@AuthThrottle(10)']);
  });

  it('login and both OTP routes use the two-layer throttle (5/min per account)', () => {
    const t = lines.filter((l) => l.trim() === '@AuthThrottle()');
    expect(t).toHaveLength(3);
    for (const route of ["@Post('login')", "@Post('verify-login-otp')", "@Post('verify-forgotpassword-otp')"]) {
      expect(above(route, 1)).toEqual(['@AuthThrottle()']);
    }
  });

  it('forgot-password (sends email) uses 5/min per account and 10/min per IP', () => {
    expect(above("@Post('forgot-password')", 1)).toEqual(['@AuthThrottle(5, 10)']);
  });
});
