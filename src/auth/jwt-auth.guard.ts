import { CanActivate, ExecutionContext, ForbiddenException, Injectable } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { IS_PUBLIC_KEY } from './public.decorator';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { parse } from 'cookie';
import { Request, Response } from 'express';
import { compactDecrypt } from 'jose';
import {
  authCookieOptions,
  getRememberMeMaxAgeMs,
} from 'src/common/config/cookie.config';
import { decrypt, encrypt } from 'src/common/encryption_decryption/crypto-utils';
import { SecurityLogger } from 'src/common/logging/security-logger';
import {
  checkCookieBinding,
  hashRefreshToken,
  overrideRequestCookies,
  readAccessClaims,
  SessionClaims,
  sessionFingerprint,
} from 'src/common/session/session-binding';
import {
  invalidateTenantUserContext,
  loadTenantUserContext,
  parseRefreshHashes,
  serialiseRefreshHashes,
} from 'src/common/session/session-context';
import { revokeSockets } from 'src/common/session/socket-revoke';
import { classifyRefresh, isSessionPastAbsoluteMax } from 'src/common/session/session-lifetime';
import { RegisterUserLogin } from 'src/organization_register/entities/register-user-login.entity';
import { Session } from 'src/organizational-profile/public_schema_entity/sessions.entity';
import { UserRepository } from 'src/user/user.repository';
import { Repository } from 'typeorm';
import { AuthService } from './auth.service';
import { TokenService } from './token.service';

/** Header the HRMS UI sends with the fingerprint of the session it booted with. */
export const SESSION_FP_HEADER = 'x-session-fp';

/** Endpoints still reachable while the account must set a new password. */
const FORCED_CHANGE_ALLOWED_PATHS = ['/auth/me', '/auth/change-password', '/auth/logout', '/auth/logout-all', '/auth/check-session', '/auth/clear-cookies'];

const isForcedChangeAllowedPath = (request: Request): boolean => {
  const path = (request.originalUrl || request.url || '').split('?')[0].replace(/\/+$/, '');
  return FORCED_CHANGE_ALLOWED_PATHS.some(allowed => path === allowed || path.endsWith(allowed));
};

/**
 * Authenticates a request and pins it to ONE session, ONE user, ONE tenant.
 *
 * On top of the original checks (session row active, not force-logged-out,
 * user active, access token valid / sliding refresh) it now:
 *
 *  1. refuses requests whose identity cookies did not match the signed token
 *     (sessionBindingMiddleware flags them) and re-checks the binding itself;
 *  2. answers 409 `sessionChanged` when the tab's session fingerprint differs
 *     from the cookie session — i.e. a different user signed in from another
 *     tab of the same browser; the UI reloads instead of acting as the new
 *     user with the old user's screen;
 *  3. keeps one refresh-token hash PER SESSION (sessions.refresh_token), with a
 *     short grace window for parallel requests, so a second device no longer
 *     invalidates the first;
 *  4. overwrites main_user_id / role_id / branch_access on the request with
 *     values loaded from the tenant schema, so a stale or edited cookie can
 *     never widen a user's role or branch scope.
 */
@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private reflector: Reflector,
    private jwtService: JwtService,
    private tokenService: TokenService,
    private authService: AuthService,
    @InjectRepository(UserRepository) private userRepository: UserRepository,
    @InjectRepository(Session)
    private readonly sessionRepository: Repository<Session>,
    @InjectRepository(RegisterUserLogin)
    private readonly registerUserLogin: Repository<RegisterUserLogin>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    if (isPublic) {
      return true;
    }

    const request: Request & Record<string, any> = context.switchToHttp().getRequest();
    if (request.__jwtAuthPassed) {
      return true;
    }
    const response: Response = context.switchToHttp().getResponse();
    const cookies = parse(request.headers.cookie || '');

    const accessToken = cookies.jwtToken;
    const refreshToken = cookies.jwt_refresh_token;
    const x_user_id = cookies.system_user_id;
    const sessionId = cookies.session_id;

    // ── Helper: send 401 and return false ─────────────────────────────────
    const reject = (message: string, clearCookies = false): false => {
      if (!response.headersSent) {
        if (clearCookies) this.authService.clearAuthCookies(response);
        response.status(401).json({ message, sessionExpired: true, redirectUrl: '/sign-in' });
      }
      return false;
    };

    // ── 0. Cookies that did not match the signed token were stripped ──────
    if (request.sessionBindingFailure) {
      return reject('Your session is no longer valid. Please sign in again.', true);
    }

    // ── 1. Basic cookie presence ──────────────────────────────────────────
    if (!sessionId) return reject('Session ID missing');
    if (!x_user_id) return reject('User ID missing');

    let numericUserId: number;
    try {
      numericUserId = Number(decrypt(x_user_id.toString()));
    } catch {
      return reject('Invalid user ID', true);
    }
    if (!Number.isFinite(numericUserId)) return reject('Invalid user ID', true);

    // ── 2. Session validity ───────────────────────────────────────────────
    const session = await this.sessionRepository.findOne({
      where: { session_id: sessionId, user_id: numericUserId },
    });

    if (!session || !session.is_active || session.is_blocked) {
      return reject('Session is inactive or blocked', true);
    }

    // ── 3. Force logout ───────────────────────────────────────────────────
    if (session.force_logout === true) {
      await this.sessionRepository.update(session.session_id, {
        is_active: false,
        logout_at: new Date(),
        force_logout: false,
      });
      revokeSockets({ sessionId: session.session_id });
      return reject('You have been logged out by admin.', true);
    }

    // ── 3a. Absolute session lifetime (12h normal / 7d remember-me) ──────
    if (isSessionPastAbsoluteMax(session.login_at, session.remember_me)) {
      await this.revokeSession(session.session_id);
      console.warn('[Security] session absolute lifetime exceeded', {
        user_id: numericUserId,
        session_id: session.session_id,
      });
      return reject('Your session has expired. Please sign in again.', true);
    }

    // ── 4. Tab ↔ session pinning ──────────────────────────────────────────
    const tabFingerprint = request.headers[SESSION_FP_HEADER];
    if (
      typeof tabFingerprint === 'string' &&
      tabFingerprint.length > 0 &&
      tabFingerprint !== sessionFingerprint(sessionId)
    ) {
      response.status(409).json({
        message:
          'You are signed in as a different user in another tab. This page will reload with the current session.',
        sessionChanged: true,
        redirectUrl: '/dashboard',
      });
      return false;
    }

    // ── 5. User active ────────────────────────────────────────────────────
    const user = await this.registerUserLogin.findOne({
      where: { user_id: numericUserId },
    });
    if (!user || !user.is_active) return reject('User is inactive', true);

    // ── 5b. Forced password change: nothing but the password/session endpoints ─
    if (user.force_password_change === true && !isForcedChangeAllowedPath(request)) {
      throw new ForbiddenException({ message: 'Password change required', passwordChangeRequired: true });
    }

    // ── 6. Access token MUST be present ───────────────────────────────────
    if (!accessToken) {
      return reject('Access token missing', !refreshToken);
    }

    // ── 7. Verify access token + cookie binding ───────────────────────────
    const claims = await readAccessClaims(accessToken, { allowExpired: true });
    const binding = checkCookieBinding(cookies, claims);
    if (binding.ok === false) {
      return reject(binding.reason, true);
    }
    if (claims.userId !== numericUserId) return reject('Invalid session', true);

    if (!claims.expired) {
      request.user = this.jwtService.decode(accessToken);
      return this.finish(request, response, session, claims, reject);
    }

    // ── 8. Access token expired — try refresh ─────────────────────────────
    if (!refreshToken) return reject('Session expired', true);

    let refreshDecoded: any;
    try {
      const refreshSecret = Buffer.from(process.env.JWT_REFRESH_SECRET_KEY.padEnd(32, '0'));
      refreshDecoded = this.jwtService.verify(refreshToken, { secret: refreshSecret });
    } catch (refreshError) {
      const message =
        refreshError.name === 'TokenExpiredError'
          ? 'Session expired due to inactivity. Please log in again.'
          : 'Invalid refresh token';
      return reject(message, true);
    }

    const refreshInner = await this.readRefreshInner(refreshToken);
    // Unreadable inner payload: fail closed, but do not revoke the session.
    if (!refreshInner) return reject('Invalid session', true);
    if (
      refreshInner.userId !== numericUserId ||
      (refreshInner.sid !== undefined && refreshInner.sid !== sessionId)
    ) {
      return reject('Invalid session', true);
    }

    try {
      // ── 9. Refresh token must be the one stored for THIS session ─────
      const stored = parseRefreshHashes(session.refresh_token);
      const presented = hashRefreshToken(refreshToken);
      const verdict = classifyRefresh(stored, presented, Date.now());
      let matches = false;
      let withinGrace = false;

      if (verdict === 'current') {
        matches = true;
      } else if (verdict === 'grace') {
        withinGrace = true;
      } else if (verdict === 'reuse') {
        if (refreshInner.sid === sessionId) {
          // Validly signed token for THIS session that was already rotated
          // out: someone replayed an old refresh token → kill the session.
          await this.revokeSession(sessionId);
          SecurityLogger.log('hrms-backend', 'AUTH_REFRESH_REUSE', 'critical', {
            userId: numericUserId,
            ip: request.ip,
            route: request.originalUrl || request.url,
            method: request.method,
            status: 401,
            reason: 'refresh token reuse detected',
          });
        }
        // Legacy token without sid: plain reject, no revoke.
        return reject('Invalid session', true);
      } else {
        // Legacy session (before per-session hashes): one bcrypt hash per user.
        const fullUserLegacy = await this.userRepository.findOne({
          where: { user_id: numericUserId, verified: true },
        });
        matches =
          !!fullUserLegacy?.refreshToken &&
          (await bcrypt.compare(refreshToken, fullUserLegacy.refreshToken));
      }

      if (withinGrace) {
        // A parallel request already rotated this session's tokens; the
        // browser is receiving the new cookies from that response.
        request.user = refreshDecoded;
        return this.finish(request, response, session, claims, reject);
      }
      if (!matches) {
        return reject('Invalid session', true);
      }

      const fullUser = await this.userRepository.findOne({
        where: { user_id: numericUserId, verified: true },
        relations: ['organization'],
      });
      if (!fullUser) return reject('User not found', true);

      // ── 10. Race condition guard (token issued seconds ago) ─────────────
      const tokenAgeSeconds = Math.floor(Date.now() / 1000) - (refreshDecoded?.iat ?? 0);
      if (tokenAgeSeconds < 30) {
        request.user = refreshDecoded;
        return this.finish(request, response, session, claims, reject);
      }

      // ── 11. Issue new sliding tokens bound to this session ──────────────
      // Remember-me comes from the session row; token lifespan is only a
      // fallback for rows read before the column existed.
      let wasRememberMe: boolean;
      if (typeof session.remember_me === 'boolean') {
        wasRememberMe = session.remember_me;
      } else {
        const standardRefreshMs = this.parseDurationToMs(process.env.JWT_REFRESH_EXPIRATION ?? '45m');
        const tokenLifespanMs = (refreshDecoded.exp - refreshDecoded.iat) * 1000;
        wasRememberMe = tokenLifespanMs > standardRefreshMs;
      }

      const accessExpiry = wasRememberMe
        ? (process.env.JWT_ACCESS_EXPIRATION_REMEMBER ?? process.env.JWT_ACCESS_EXPIRATION)
        : process.env.JWT_ACCESS_EXPIRATION;
      const refreshExpiry = wasRememberMe
        ? (process.env.JWT_REFRESH_EXPIRATION_REMEMBER ?? process.env.JWT_REFRESH_EXPIRATION)
        : process.env.JWT_REFRESH_EXPIRATION;

      const tokens = await this.tokenService.generateTokens(fullUser, accessExpiry, refreshExpiry, {
        sessionId,
        organizationId: fullUser.organization?.organization_id,
      });

      const nextHashes = serialiseRefreshHashes({
        current: hashRefreshToken(tokens.refreshToken),
        previous: presented,
        rotatedAt: Date.now(),
      });
      if (verdict === 'current') {
        // Compare-and-set: only one of several parallel requests may rotate.
        // The others carry on like the grace path (no new cookies), so the
        // browser never ends up holding a token the DB no longer knows.
        const cas = await this.sessionRepository
          .createQueryBuilder()
          .update(Session)
          .set({ refresh_token: nextHashes })
          .where('session_id = :sid AND refresh_token = :old', {
            sid: sessionId,
            old: session.refresh_token,
          })
          .execute();
        if (!cas.affected) {
          request.user = refreshDecoded;
          return this.finish(request, response, session, claims, reject);
        }
      } else {
        await this.sessionRepository.update(sessionId, { refresh_token: nextHashes });
      }

      const cookieOpts = authCookieOptions(wasRememberMe ? { maxAge: getRememberMeMaxAgeMs() } : {});
      response.cookie('jwtToken', tokens.accessToken, cookieOpts);
      response.cookie('jwt_refresh_token', tokens.refreshToken, cookieOpts);
      // Tokens issued before session binding lacked orgId; make sure the
      // organisation cookie now matches the newly bound token.
      response.cookie(
        'organization_id',
        encrypt(String(fullUser.organization?.organization_id)),
        cookieOpts,
      );

      request.user = this.jwtService.decode(tokens.accessToken);
      return this.finish(request, response, session, claims, reject);
    } catch (err) {
      console.error('❌ Token refresh error:', err);
      if (!response.headersSent) {
        response.status(500).json({
          message: 'Authentication error. Please try again.',
          sessionExpired: false,
        });
      }
      return false;
    }
  }

  /**
   * Common success path: pin the request to server-trusted tenant values and
   * expose them on `request.authContext`.
   */
  private async finish(
    request: Request & Record<string, any>,
    response: Response,
    session: Session,
    claims: SessionClaims,
    reject: (message: string, clear?: boolean) => false,
  ): Promise<boolean> {
    const tenant = await loadTenantUserContext(
      this.sessionRepository.manager,
      session.session_id,
      claims.userId,
      claims.organizationSchema,
    );
    if (!tenant) {
      invalidateTenantUserContext(session.session_id);
      return reject('Your account is not active in this organization.', true);
    }

    overrideRequestCookies(request, {
      main_user_id: encrypt(String(tenant.tenantUserId)),
      role_id: tenant.roleId !== null ? encrypt(String(tenant.roleId)) : undefined,
      branch_access: JSON.stringify(tenant.branchAccess ?? []),
    });

    request.authContext = {
      sessionId: session.session_id,
      systemUserId: claims.userId,
      tenantUserId: tenant.tenantUserId,
      roleId: tenant.roleId,
      branchAccess: tenant.branchAccess,
      organizationSchema: `org_${claims.organizationSchema}`,
      organizationId: claims.orgId,
    };

    await this.sessionRepository.update(session.session_id, { last_seen: new Date() });
    void response;
    request.__jwtAuthPassed = true;
    return true;
  }

  /** End a session server-side (absolute-lifetime expiry, refresh-token reuse). */
  private async revokeSession(sessionId: string): Promise<void> {
    await this.sessionRepository.update(sessionId, {
      is_active: false,
      logout_at: new Date(),
      refresh_token: null,
    });
    invalidateTenantUserContext(sessionId);
    revokeSockets({ sessionId });
  }

  /**
   * The refresh token's outer JWT is signed with the refresh secret (checked by
   * jwtService.verify above) but its inner JWE is encrypted with the ACCESS
   * secret (see TokenService) — decode it that way.
   */
  private async readRefreshInner(refreshToken: string): Promise<SessionClaims | null> {
    try {
      const decoded: any = this.jwtService.decode(refreshToken);
      if (!decoded?.data) return null;
      const secret = new TextEncoder().encode(process.env.JWT_ACCESS_SECRET_KEY.padEnd(32, '0'));
      const { plaintext } = await compactDecrypt(decoded.data, secret);
      const inner = JSON.parse(new TextDecoder().decode(plaintext));
      return {
        userId: Number(inner.userId),
        organizationSchema: String(inner.organizationSchema),
        sid: inner.sid,
        orgId: inner.orgId,
      };
    } catch {
      return null;
    }
  }

  private parseDurationToMs(duration: string): number {
    const unit = duration.slice(-1);
    const value = parseInt(duration.slice(0, -1), 10);
    switch (unit) {
      case 's': return value * 1_000;
      case 'm': return value * 60 * 1_000;
      case 'h': return value * 60 * 60 * 1_000;
      case 'd': return value * 24 * 60 * 60 * 1_000;
      default: return 45 * 60 * 1_000;
    }
  }
}
