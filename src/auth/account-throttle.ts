import { applyDecorators, ExecutionContext, Injectable } from '@nestjs/common';
import { Throttle, ThrottlerGuard, ThrottlerOptions } from '@nestjs/throttler';
import { createHash } from 'crypto';

/**
 * Two-layer rate limit for sign-in style routes.
 *
 *  - Layer 1 "account": IP + the account (email / user id / reset token). Each person
 *    behind a shared office IP gets their own bucket, so colleagues do not block each
 *    other. Stops guessing one account.
 *  - Layer 2 "default": IP only, higher limit. Stops one IP trying many accounts.
 *
 * The "account" throttler only runs on routes that use @AuthThrottle(...). On every
 * other route it is skipped, so nothing else changes.
 */
export const ACCOUNT_THROTTLER = 'account';
// Same string @nestjs/throttler uses for route metadata (THROTTLER_LIMIT + name).
const ACCOUNT_LIMIT_METADATA = 'THROTTLER:LIMIT' + ACCOUNT_THROTTLER;

const MINUTE = 60_000;
export const IP_LIMIT_PER_MINUTE = 30;

function pick(value: unknown): string | null {
  if (typeof value === 'string' && value.trim()) return value.trim().toLowerCase();
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}

/** Which account is this request about? null when we cannot tell. */
export function accountIdentifier(req: any): string | null {
  const body = req?.body && typeof req.body === 'object' ? req.body : {};
  const query = req?.query && typeof req.query === 'object' ? req.query : {};
  const candidates = [
    body.email,
    body.identifier,
    body.businessEmail,
    body.business_email,
    body.user_id,
    body.userId,
    body.token,
    query.token,
    req?.cookies?.otp_pending,
  ];
  for (const c of candidates) {
    const v = pick(c);
    if (v) return 'a:' + createHash('sha256').update(v).digest('hex').slice(0, 24);
  }
  return null;
}

export function accountTracker(req: any): string {
  const ip = req?.ip || req?.socket?.remoteAddress || 'unknown';
  return `${ip}|${accountIdentifier(req) ?? 'none'}`;
}

/**
 * The normal limit counts signed-in users one by one, so people who share one
 * office IP do not use up each other's requests. The user id comes from the
 * signed token (sessionBindingMiddleware), never from a plain cookie. Sign-in
 * style routes and visitors without a session are still counted per IP.
 */
@Injectable()
export class UserThrottlerGuard extends ThrottlerGuard {
  protected async getTracker(
    req: Record<string, any>,
    context?: ExecutionContext,
  ): Promise<string> {
    const userId = req.sessionClaims?.userId;
    const isAuthRoute =
      !context || Reflect.hasMetadata(ACCOUNT_LIMIT_METADATA, context.getHandler());
    return userId && !isAuthRoute ? `user:${userId}` : super.getTracker(req);
  }
}

/** Add this next to ThrottlerModule.forRoot's normal throttler. */
export const accountThrottler: ThrottlerOptions = {
  name: ACCOUNT_THROTTLER,
  ttl: MINUTE,
  limit: 5,
  getTracker: accountTracker,
  // Run only on routes that opted in, and only when we know which account it is.
  skipIf: (context) => {
    const handler = context.getHandler();
    if (!Reflect.getMetadata(ACCOUNT_LIMIT_METADATA, handler)) return true;
    return accountIdentifier(context.switchToHttp().getRequest()) === null;
  },
};

/**
 * @AuthThrottle()      -> 5/min per IP+account, 30/min per IP
 * @AuthThrottle(10)    -> 10/min per IP+account, 30/min per IP
 */
export const AuthThrottle = (accountLimit = 5, ipLimit = IP_LIMIT_PER_MINUTE) =>
  applyDecorators(
    Throttle({
      default: { limit: ipLimit, ttl: MINUTE },
      [ACCOUNT_THROTTLER]: { limit: accountLimit, ttl: MINUTE },
    }),
  );
