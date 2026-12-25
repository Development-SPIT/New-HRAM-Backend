import { Injectable, CanActivate, ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { timingSafeEqual } from 'crypto';
import { allowedOrigins } from '../common/http/origin-check';

/**
 * Browser-route guard.
 *
 * The old check compared the X-API-KEY header with JWT_SECRET, but the web app
 * sends a fixed value that anyone can read in the browser, so it protected
 * nothing and forced JWT_SECRET to be public. Now a request passes when:
 *   1. its Origin (or, if there is none, its Referer) is on the CORS_ORIGINS
 *      allow-list, i.e. it comes from our own web app in a browser; OR
 *   2. X-API-KEY equals JWT_SECRET (for scripts and other non-browser callers).
 * It fails closed when neither holds. Real access control is still the login
 * session (JwtAuthGuard); this only stops other websites using a visitor's
 * cookies.
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const request = context.switchToHttp().getRequest();

    if (this.fromAllowedOrigin(request)) return true;

    const secret = process.env.JWT_SECRET;
    const apiKey = request.headers['x-api-key'];
    if (secret && typeof apiKey === 'string' && this.safeEqual(apiKey, secret)) return true;

    throw new UnauthorizedException('Invalid API Key');
  }

  private fromAllowedOrigin(request: any): boolean {
    const allowed = allowedOrigins();
    const origin = request.headers?.origin;
    if (typeof origin === 'string' && origin) {
      return allowed.includes(origin.trim().replace(/\/+$/, ''));
    }
    const referer = request.headers?.referer;
    if (typeof referer === 'string' && referer) {
      try {
        return allowed.includes(new URL(referer).origin);
      } catch {
        return false;
      }
    }
    return false;
  }

  private safeEqual(a: string, b: string): boolean {
    const x = Buffer.from(a);
    const y = Buffer.from(b);
    return x.length === y.length && timingSafeEqual(x, y);
  }
}
