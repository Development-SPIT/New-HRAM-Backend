process.env.COOKIES_ENCRYPTION ||= '0123456789abcdef0123456789abcdef';
jest.mock('src/common/mail/render-email', () => ({}));

import { AUTH_COOKIE_NAMES } from '../common/config/cookie.config';
import { AuthService } from './auth.service';

it('sign-out sends one header per cookie', () => {
  const clearCookie = jest.fn();
  AuthService.prototype.clearAuthCookies({ clearCookie } as any);
  expect(clearCookie.mock.calls.map(([name]) => name)).toEqual([...AUTH_COOKIE_NAMES]);
});
