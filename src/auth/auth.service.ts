import {
  BadRequestException,
  ForbiddenException,
  GoneException,
  HttpException,
  HttpStatus,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  UnauthorizedException,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { createHash, randomInt } from 'crypto';
import * as bcrypt from 'bcrypt';
import { Request, Response } from 'express';
import { LoginAttemptsService } from './login-attempts.service';
import { SecurityLogger } from '../common/logging/security-logger';

// Valid bcrypt hash used for constant-time dummy comparison on unknown/uninitialized accounts
const DUMMY_BCRYPT_HASH = '$2b$12$sKVctHaPmCDdEkjGXXh0xOPt9cyYuX7hw58W9Qg7T8Y6B4QSAhD8C';
import * as fs from 'fs';
import * as path from 'path';
import { ConfigRepository } from 'src/config/config.repository';
import UAParser from 'ua-parser-js';
import { v4 as uuidv4 } from 'uuid';
import {
  InviteStatus,
  RegisterUserLogin,
} from '../organization_register/entities/register-user-login.entity';
import { UserRepository } from '../user/user.repository';
import { LoginDto } from './dto/login.dto';

import { importPKCS8, jwtVerify, SignJWT } from 'jose';
import * as nodemailer from 'nodemailer';

import { parse } from 'cookie';
import { MailService } from 'src/common/mail/mail.service';
import { EmailTemplate, renderEmail } from 'src/common/mail/render-email';
import {
  NotificationHelper,
  NotificationRecipient,
} from 'src/common/notifications/notifications.helper';
import { RedisService } from 'src/common/redis/redis.service';
import { User } from 'src/organizational-profile/entity/organizational-user.entity';
import { CasbinRule } from 'src/organizational-profile/entity/policy-builder/casbin-rule.entity';
import { PolicyBuilderService } from 'src/organizational-profile/policy-builder.service';
import { Session } from 'src/organizational-profile/public_schema_entity/sessions.entity';
import { ILike, Repository } from 'typeorm';
import {
  AUTH_COOKIE_NAMES,
  authCookieOptions,
  clearCookieOptions,
  getRememberMeMaxAgeMs,
  legacyClearCookieOptionVariants,
} from '../common/config/cookie.config';
import {
  decrypt,
  encrypt,
} from '../common/encryption_decryption/crypto-utils'; // Import encryption utility
import { MailConfigService } from '../common/mail/mail-config.service';
import { TokenService } from './token.service';
import {
  hashRefreshToken,
  sessionFingerprint,
} from '../common/session/session-binding';
import { invalidateTenantUserContext } from '../common/session/session-context';
import { revokeSockets } from '../common/session/socket-revoke';
import {
  passwordLinkErrorMessage,
  issuePasswordLinkToken,
  verifyPasswordLinkToken,
} from '../common/session/password-reset-token';
import { getAuthCookiePrefix } from '../common/session/cookie-namespace';
import {
  assertSpecialPermission,
  requireAuthContext,
  resolveTenantUserAccount,
} from '../common/session/special-permission';
import { safeErrorMessage } from 'src/common/errors/safe-error-message';
import { escapeLike } from '../common/utils/like';

// import { OrganizationRolesPermissionService } from 'src/organization_roles_permission/organization_roles_permission.service';
@Injectable()
export class AuthService {
  constructor(
    private readonly tokenService: TokenService, // ✅ inject
    private readonly redisService: RedisService,
    private readonly mailConfigService: MailConfigService, // Inject service

    private readonly mailService: MailService,

    private readonly notificationHelper: NotificationHelper,

    @InjectRepository(UserRepository) private userRepository: UserRepository,
    private readonly configRepository: ConfigRepository,

    @InjectRepository(Session)
    private readonly sessionRepository: Repository<Session>,

    @InjectRepository(RegisterUserLogin)
    private readonly registerserRepository: Repository<RegisterUserLogin>,

    @InjectRepository(User)
    private readonly userRepo: Repository<User>,

    @InjectRepository(CasbinRule)
    private casbinRuleRepo: Repository<CasbinRule>,

    private readonly policyBuilderService: PolicyBuilderService,
    private readonly loginAttempts: LoginAttemptsService,
  ) {}

  async validateUser(
    loginDto: LoginDto,
    response: Response,
    req: Request,
  ): Promise<{
    success: boolean;
    message: string;
    data?: any;
    status: number;
  }> {
    const { email, password, rememberMe } = loginDto;
    const sanitizedIdentifier = email?.trim() || '';

    try {
      await this.loginAttempts.assertNotLocked(sanitizedIdentifier);

      // ==============================
      // STEP 1: Find user
      // ==============================
      const user = await this.userRepository.findUserWithMobileNumber(sanitizedIdentifier);
      if (!user || !user.password || typeof user.password !== 'string' || !user.password.trim()) {
        await bcrypt.compare(password ?? '', DUMMY_BCRYPT_HASH);
        await this.loginAttempts.recordFailure(sanitizedIdentifier);
        throw new UnauthorizedException({
          message: 'Invalid email or password',
          statusCode: 401,
        });
      }

      // ==============================
      // STEP 2: Password validation (before account status checks to prevent enumeration)
      // ==============================
      const isPasswordValid = await this.userRepository.validatePassword(
        password,
        user.password,
      );

      if (!isPasswordValid) {
        await this.loginAttempts.recordFailure(sanitizedIdentifier);
        throw new UnauthorizedException({
          message: 'Invalid email or password',
          statusCode: 401,
        });
      }

      if (user.is_active !== 1) {
        throw new UnauthorizedException({
          message: 'User is deactivated. Contact administrator.',
          statusCode: 401,
        });
      }

      await this.loginAttempts.clear(sanitizedIdentifier);

      // ✅ ADD HERE
      await this.userRepository.update(user.user_id, {
        last_login_at: new Date(),
      });

      // ==============================
      // REFRESH INVITATION STATUS
      // ==============================
      const latestUser = await this.userRepository.findOne({
        where: { user_id: user.user_id },
        select: ['user_id', 'invite_status', 'invite_expires_at'],
      });

      // ==============================
      // STEP 2.1: Invitation validation & Expiration Check
      // ==============================
      if (latestUser?.invite_status === InviteStatus.EXPIRED) {
        throw new UnauthorizedException({
          message: 'Your invitation has expired. Please contact administrator.',
          statusCode: 401,
        });
      }

      if (latestUser?.invite_status === InviteStatus.INVITED) {
        // Check if invite link expired based on timestamp (48h window)
        if (
          latestUser.invite_expires_at &&
          new Date() > new Date(latestUser.invite_expires_at)
        ) {
          await this.userRepository.update(
            { user_id: user.user_id },
            { invite_status: InviteStatus.EXPIRED },
          );

          throw new UnauthorizedException({
            message: 'Your invitation has expired. Please contact administrator.',
            statusCode: 401,
          });
        }

        const updateResult = await this.userRepository.update(
          {
            user_id: user.user_id,
            invite_status: InviteStatus.INVITED,
          },
          {
            invite_status: InviteStatus.ACCEPTED,
            invite_expires_at: null,
          },
        );

        if (updateResult.affected === 0) {
          throw new UnauthorizedException({
            message: 'Invitation is no longer valid.',
            statusCode: 401,
          });
        }

        user.invite_status = InviteStatus.ACCEPTED;
        // 🧹 Clear the tenant's cached user list so Admin UI reflects ACTIVE immediately
        await this.redisService.delByPatternInTenant(
          `org_${user.organization.organization_schema_name}`,
          'organization-users:*',
        );
      }

      const mustChangePassword = user.force_password_change === true;

      if (!user.passwordSet) {
        await this.userRepository.update(user.user_id, {
          passwordReset: 'Y',
        });
      }

      // ==============================
      // STEP 3: Tenant schema
      // ==============================
      const organizationSchema = `org_${user.organization.organization_schema_name}`;
      await this.setSchema(organizationSchema);

      // ==============================
      // STEP 4: Role & permissions
      // ==============================
      const query = `
        SELECT r.role_id, r.role_name, r.is_compulsary,
              u.user_id, u.first_name, u.last_name,
              u.profile_image, u.role_id, u.branch_access
        FROM ${organizationSchema}.users u
        LEFT JOIN ${organizationSchema}.organization_roles r
          ON u.role_id = r.role_id
        WHERE u.register_user_login_id = $1
          AND u.is_active = 1
          AND u.is_deleted = 0
        LIMIT 1;
      `;

      const result = await this.userRepository.query(query, [user.user_id]);

      if (!result || result.length === 0) {
        throw new BadRequestException('User is not active or role not found');
      }

      const { role_id, role_name, is_compulsary, branch_access } = result[0];

      // ✅ Update tenant user last_login
      await this.userRepository.query(
        `UPDATE ${organizationSchema}.users 
            SET last_login = NOW() 
            WHERE user_id = $1`,
        [result[0].user_id],
      );

      // 🧹 Invalidate user list cache so Admin UI immediately reflects new last_login
      await this.redisService.delByPatternInTenant(
        organizationSchema,
        'organization-users:*',
      );

      const branchAccessArray = branch_access || [];

      const policyData = await this.policyBuilderService.getPoliciesByRole(
        role_id.toString(),
        organizationSchema,
      );

      // ==============================
      // STEP 4.2: Preferences
      // ==============================
      const sidebarUser = await this.userRepo.findOne({
        where: { register_user_login_id: user.user_id },
        select: ['favorites_sidebar_menu', 'theme_preferences'],
      });

      const favourites = sidebarUser?.favorites_sidebar_menu || null;
      const themePreferences = sidebarUser?.theme_preferences || null;

      // ==============================
      // STEP 4.3: OTP
      // ==============================
      if (is_compulsary === true) {
        const otp = randomInt(100000, 1000000).toString();
        const otpExpiry = new Date();
        otpExpiry.setMinutes(otpExpiry.getMinutes() + 5);

        await this.userRepository.update(user.user_id, {
          otp,
          otp_expiry: otpExpiry,
        });

        await this.mailService.sendEmail(
          email,
          'OTP for Login Verification',
          await renderEmail(
            EmailTemplate.AUTH_LOGIN_VERIFICATION,
            { name: `${user.first_name} ${user.last_name}`, otp },
            this.mailConfigService,
          ),
        );
      }

      // ==============================
      // STEP 4.4: Two-step verification — NO session before the OTP
      // ==============================
      // Previously the full session cookies were issued here and the
      // /two-step-verify redirect was only a UI suggestion: ignoring it gave
      // full access without the OTP. Now only a short-lived, signed
      // "OTP pending" cookie is issued; POST /auth/verify-login-otp creates
      // the session after the code is checked.
      if (is_compulsary === true) {
        if (response) await this.setPendingLoginOtp(response, user.user_id, !!rememberMe);
        return {
          success: true,
          message: 'OTP verification required',
          status: 200,
          data: {
            otp_required: true,
            user_id: user.user_id,
            organization_id: user.organization.organization_id,
            billingOrgId: user.org_billing_id,
            role: { role_id, role_name, is_compulsary },
            force_password_change: mustChangePassword,
            passwordSet: user.passwordSet,
          },
        };
      }

      // ==============================
      // STEP 5–6: Session, tokens, permission token, cookies
      // ==============================
      const permissions = policyData || {};
      const { sessionId, permissionToken } = await this.issueLoginSession(
        user,
        result[0],
        branchAccessArray,
        policyData,
        !!rememberMe,
        req,
        response,
      );

      // ==============================
      // FINAL RESPONSE
      // ==============================
      return {
        success: true,
        message: mustChangePassword
          ? 'Password change required'
          : 'Login successful',
        status: 200,
        data: {
          // Bearer secrets (access/refresh token, raw session id) travel ONLY
          // in HttpOnly cookies — never in a body a script could read.
          permissionToken,
          session_fingerprint: sessionFingerprint(sessionId),
          user_id: user.user_id,
          main_user_id: result[0].user_id,
          organization_id: user.organization.organization_id,
          billingOrgId: user.org_billing_id,
          role_id,
          role: { role_id, role_name, is_compulsary },
          force_password_change: mustChangePassword,
          favourites,
          themePreferences,
          passwordSet: user.passwordSet,
          organization_schema_name: user.organization.organization_schema_name,
          permissions,
          userData: result[0],
          profile_image: result[0].profile_image,
          branch_access: branchAccessArray,
        },
      };
    } catch (error) {
      console.error('Error from login:', error);
      throw error instanceof UnauthorizedException ||
        error instanceof BadRequestException
        ? error
        : new InternalServerErrorException('Internal server error');
    }
  }

  // ===========================================================================
  // LOGIN SESSION ISSUANCE (shared by password login and login-OTP verify)
  // ===========================================================================
  private async issueLoginSession(
    user: any,
    tenantRow: any,
    branchAccessArray: any[],
    policyData: any,
    rememberMe: boolean,
    req: Request,
    response?: Response,
  ): Promise<{ sessionId: string; permissionToken: string }> {
    const role_id = tenantRow.role_id;
    const result = [tenantRow];
    // ==============================
    // STEP 5: Tokens
    // ==============================
    // STEP 5: Tokens
    const accessExpiry = rememberMe
      ? (process.env.JWT_ACCESS_EXPIRATION_REMEMBER ??
        process.env.JWT_ACCESS_EXPIRATION)
      : process.env.JWT_ACCESS_EXPIRATION;

    const refreshExpiry = rememberMe
      ? (process.env.JWT_REFRESH_EXPIRATION_REMEMBER ??
        process.env.JWT_REFRESH_EXPIRATION)
      : process.env.JWT_REFRESH_EXPIRATION;

    // ADD THIS — confirm what's actually being used

    // ==============================
    // STEP 5.1: Session (this browser changes identity → end its old session)
    // ==============================
    await this.endBrowserSession(req);

    const sessionId = uuidv4();

    const tokens = await this.tokenService.generateTokens(
      user,
      accessExpiry,
      refreshExpiry,
      {
        sessionId,
        organizationId: user.organization.organization_id,
      },
    );

    await this.sessionRepository.insert({
      user_id: user.user_id,
      session_id: sessionId,
      device_name: req.headers['user-agent'] || 'unknown',
      device_type: 'desktop',
      ip_address: req.ip,
      user_agent: req.headers['user-agent'],
      login_at: new Date(),
      last_seen: new Date(),
      is_active: true,
      refresh_token: hashRefreshToken(tokens.refreshToken),
      remember_me: rememberMe,
    });

    // ==============================
    // STEP 5.2: Permission token
    // ==============================
    const permissions = policyData || {};

    const privateKey = fs.readFileSync(
      path.resolve(
        process.cwd(),
        process.env.JWT_PRIVATE_KEY || './keys/private.pem',
      ),
      'utf8',
    );

    const privateKeyObj = await importPKCS8(privateKey, 'RS256');

    const permissionToken = await new SignJWT({
      sub: String(user.user_id),
      role_id,
      sessionId,
      permissions,
    })
      .setProtectedHeader({ alg: 'RS256' })
      .setIssuedAt()
      .setExpirationTime(process.env.PERM_TOKEN_EXPIRY || '1h')
      .sign(privateKeyObj);

    // ==============================
    // STEP 6: Cookies (SAFE)
    // ==============================
    if (response) {
      this.setAuthCookies(
        response,
        tokens,
        encrypt(user.user_id.toString()),
        encrypt(result[0].user_id.toString()),
        encrypt(result[0].role_id.toString()),
        encrypt(user.organization.organization_schema_name),
        encrypt(user.organization.organization_id.toString()),
        encrypt(result[0]?.permissions),
        sessionId,
        req,
        permissionToken,
        branchAccessArray,
        rememberMe,
      );
    }


    return { sessionId, permissionToken };
  }

  // ---------------------------------------------------------------------------
  // Two-step verification at login
  // ---------------------------------------------------------------------------
  private otpPendingSecret(): Uint8Array {
    return createHash('sha256')
      .update(`${process.env.JWT_ACCESS_SECRET_KEY || ''}::login-otp::v1`)
      .digest();
  }

  private async setPendingLoginOtp(response: Response, userId: number, rememberMe: boolean) {
    const token = await new SignJWT({ pur: 'login-otp', rm: rememberMe ? 1 : 0 })
      .setProtectedHeader({ alg: 'HS256' })
      .setSubject(String(userId))
      .setIssuedAt()
      .setExpirationTime('10m')
      .sign(this.otpPendingSecret());
    response.cookie('otp_pending', token, authCookieOptions({ maxAge: 10 * 60 * 1000 }));
  }

  /**
   * POST /auth/verify-login-otp — completes a two-step login. Needs the
   * HttpOnly `otp_pending` cookie from POST /auth/login (so the OTP can only
   * finish the login that requested it) and the 6-digit code.
   */
  async verifyLoginOtp(req: Request, res: Response, otp: string) {
    const cookies = (req as any).cookies ?? parse(req.headers.cookie || '');
    const pending = cookies.otp_pending;
    if (!pending) {
      throw new UnauthorizedException('Your verification step has expired. Please sign in again.');
    }
    let userId: number;
    let rememberMe = false;
    try {
      const { payload } = await jwtVerify(pending, this.otpPendingSecret(), { algorithms: ['HS256'] });
      if (payload.pur !== 'login-otp') throw new Error('wrong purpose');
      userId = Number(payload.sub);
      rememberMe = payload.rm === 1;
    } catch {
      throw new UnauthorizedException('Your verification step has expired. Please sign in again.');
    }

    const attemptsKey = `auth:login-otp-attempts:${userId}`;
    const user = await this.userRepository.findOne({
      where: { user_id: userId },
      relations: ['organization'],
    });
    if (!user || user.is_active !== 1) throw new UnauthorizedException('User is inactive');

    if (!/^\d{6}$/.test(String(otp || '')) || !user.otp || String(user.otp) !== String(otp)) {
      const attempts = await this.redisService.incrWithExpiry(attemptsKey, 600);
      SecurityLogger.log(
        'hrms-backend',
        attempts >= 5 ? 'AUTH_OTP_LOCKED' : 'AUTH_OTP_FAILED',
        'warn',
        { userId: user.user_id, attempts, reason: 'login_otp' },
      );
      if (attempts >= 5) {
        await this.userRepository.update(user.user_id, { otp: null, otp_expiry: null });
        await this.redisService.del(attemptsKey);
        res.clearCookie('otp_pending', clearCookieOptions());
        throw new UnauthorizedException('Too many incorrect codes. Please sign in again.');
      }
      throw new BadRequestException('Invalid OTP.');
    }
    if (!user.otp_expiry || new Date() > user.otp_expiry) {
      throw new GoneException('OTP has expired.');
    }

    await this.userRepository.update(user.user_id, { otp: null, otp_expiry: null });
    await this.redisService.del(attemptsKey);

    const organizationSchema = `org_${user.organization.organization_schema_name}`;
    await this.setSchema(organizationSchema);
    const rows = await this.userRepository.query(
      `SELECT r.role_id, u.user_id, u.branch_access
         FROM ${organizationSchema}.users u
         LEFT JOIN ${organizationSchema}.organization_roles r ON u.role_id = r.role_id
        WHERE u.register_user_login_id = $1 AND u.is_active = 1 AND u.is_deleted = 0
        LIMIT 1`,
      [user.user_id],
    );
    if (!rows?.length) throw new UnauthorizedException('User is not active or role not found');

    const policyData = await this.policyBuilderService.getPoliciesByRole(
      String(rows[0].role_id),
      organizationSchema,
    );
    await this.endBrowserSession(req);
    const { sessionId } = await this.issueLoginSession(
      user,
      rows[0],
      rows[0].branch_access || [],
      policyData,
      rememberMe,
      req,
      res,
    );
    res.clearCookie('otp_pending', clearCookieOptions());

    return {
      status: 200,
      message: 'OTP verified. You are signed in.',
      session_fingerprint: sessionFingerprint(sessionId),
    };
  }

  private setAuthCookies(
    response: Response,
    tokens: any,
    encryptedUserId: string,
    encryptedMainUserId: string,
    encryptedRoleId: string,
    encryptedSchemaName: string,
    encryptedOrganizationId: string,
    encryptedPermissions: string,
    sessionId: string,
    req: Request,
    permissionToken: any,
    branchAccessArray,
    rememberMe?: boolean,
  ) {
    // Every auth cookie is HttpOnly + Secure + SameSite as configured in .env
    // (see common/config/cookie.config.ts). Nothing below is readable by
    // client-side JavaScript; the frontend reads the same data from /auth/me.
    const cookieOptions = authCookieOptions(
      rememberMe ? { maxAge: getRememberMeMaxAgeMs() } : {},
    );

    response.cookie('jwtToken', tokens.accessToken, cookieOptions);
    response.cookie('jwt_refresh_token', tokens.refreshToken, cookieOptions);
    response.cookie('system_user_id', encryptedUserId, cookieOptions);
    response.cookie('session_id', sessionId, cookieOptions);
    response.cookie(
      'x-organization-schema',
      encryptedSchemaName,
      cookieOptions,
    );
    response.cookie('organization_id', encryptedOrganizationId, cookieOptions);

    // These four used to be non-HttpOnly so js-cookie could read them.
    // They are HttpOnly now — see GET /auth/me for the replacement path.
    response.cookie('role_id', encryptedRoleId, cookieOptions);
    response.cookie('main_user_id', encryptedMainUserId, cookieOptions);
    if (encryptedPermissions !== undefined && encryptedPermissions !== null) {
      response.cookie('permissions', encryptedPermissions, cookieOptions);
    }
    if (permissionToken) {
      response.cookie('permissionToken', permissionToken, cookieOptions);
    }

    response.cookie(
      'branch_access',
      JSON.stringify(branchAccessArray ?? []),
      cookieOptions,
    );
  }

  /**
   * Deletes every auth cookie.
   *
   * A browser only drops a cookie when the clearing Set-Cookie matches the one
   * that created it on name/path/domain and the security attributes. Sessions
   * started on an older build may hold cookies written with different flags, so
   * we emit the current options plus the legacy matrix. This is what makes
   * "logout actually logs you out" true across a deploy.
   */
  clearAuthCookies(response: Response) {
    const variants = [
      clearCookieOptions(),
      ...legacyClearCookieOptionVariants(),
    ];

    AUTH_COOKIE_NAMES.forEach((name) => {
      variants.forEach((opts) => {
        response.clearCookie(name, opts);
      });
    });

    // HRMS never wrote un-prefixed cookies: a plain `jwtToken` on this host
    // belongs to another application, so it is left alone unless asked for.
    const clearRaw = (response as any).clearRawCookie;
    const legacyEnabled =
      (process.env.AUTH_COOKIE_CLEAR_LEGACY || 'false').toLowerCase() === 'true';
    if (typeof clearRaw === 'function' && getAuthCookiePrefix() && legacyEnabled) {
      AUTH_COOKIE_NAMES.forEach((name) => {
        variants.forEach((opts) => clearRaw(name, opts));
      });
    }
  }

  // ===========================================================================
  // SESSION CONTEXT  (backing store for GET /auth/me)
  // ---------------------------------------------------------------------------
  // The frontend used to read role_id / main_user_id / permissions out of
  // JS-readable cookies. Those cookies are HttpOnly now, so this method is the
  // replacement: the browser sends the HttpOnly cookies automatically, the
  // server resolves them, and the UI gets plain values it can render.
  //
  // Nothing secret is returned — no JWTs, no session id secrets beyond what the
  // caller already proved it holds, and no encrypted blobs the client would
  // need a shared key to read.
  // ===========================================================================

  /** Reads a JWT `exp` claim without verifying it (the guard already did). */
  private readTokenExpiryMs(token?: string): number | null {
    if (!token) return null;
    try {
      const payloadSegment = token.split('.')[1];
      if (!payloadSegment) return null;
      const payload = JSON.parse(
        Buffer.from(payloadSegment, 'base64').toString('utf8'),
      );
      return payload?.exp ? payload.exp * 1000 : null;
    } catch {
      return null;
    }
  }

  async getSessionContext(req: Request, response?: Response): Promise<any> {
    const cookies = (req as any).cookies ?? parse(req.headers.cookie || '');

    const sessionId: string | undefined = cookies.session_id;
    const encryptedSystemUserId: string | undefined = cookies.system_user_id;

    if (!sessionId || !encryptedSystemUserId) {
      throw new UnauthorizedException('No active session');
    }

    let registerUserLoginId: number;
    try {
      registerUserLoginId = Number(decrypt(encryptedSystemUserId));
    } catch {
      throw new UnauthorizedException('Invalid session');
    }
    if (!Number.isFinite(registerUserLoginId)) {
      throw new UnauthorizedException('Invalid session');
    }

    // 1. The session row is the authority on whether this browser is still in.
    const session = await this.sessionRepository.findOne({
      where: { session_id: sessionId, user_id: registerUserLoginId },
    });
    if (!session || !session.is_active || session.is_blocked) {
      throw new UnauthorizedException('Session is inactive or blocked');
    }

    // 2. Account-level record (public schema).
    const account = await this.userRepository.findOne({
      where: { user_id: registerUserLoginId },
      relations: ['organization'],
    });
    if (!account || !account.organization) {
      throw new UnauthorizedException('User not found');
    }

    // 3. Tenant-level record (organisation schema) — role, branch access, name.
    const organizationSchema = `org_${account.organization.organization_schema_name}`;
    await this.setSchema(organizationSchema);

    const rows = await this.userRepository.query(
      `
        SELECT r.role_id, r.role_name, r.is_compulsary,
               u.user_id, u.first_name, u.last_name,
               u.profile_image, u.branch_access
        FROM ${organizationSchema}.users u
        LEFT JOIN ${organizationSchema}.organization_roles r
          ON u.role_id = r.role_id
        WHERE u.register_user_login_id = $1
          AND u.is_active = 1
          AND u.is_deleted = 0
        LIMIT 1;
      `,
      [registerUserLoginId],
    );

    if (!rows || rows.length === 0) {
      throw new UnauthorizedException('User is not active or role not found');
    }

    const tenantUser = rows[0];
    const roleId = tenantUser.role_id;

    // 4. Permissions, resolved server-side on every call so a role change takes
    //    effect on the user's next page load instead of at their next login.
    const permissions = roleId
      ? ((await this.policyBuilderService.getPoliciesByRole(
          roleId.toString(),
          organizationSchema,
        )) ?? {})
      : {};

    // 5. Short-lived signed permission token (same shape the login flow issues).
    let permissionToken: string | null = null;
    try {
      const privateKey = fs.readFileSync(
        path.resolve(
          process.cwd(),
          process.env.JWT_PRIVATE_KEY || './keys/private.pem',
        ),
        'utf8',
      );
      const privateKeyObj = await importPKCS8(privateKey, 'RS256');
      permissionToken = await new SignJWT({
        sub: String(registerUserLoginId),
        role_id: roleId,
        sessionId,
        permissions,
      })
        .setProtectedHeader({ alg: 'RS256' })
        .setIssuedAt()
        .setExpirationTime(process.env.PERM_TOKEN_EXPIRY || '1h')
        .sign(privateKeyObj);
    } catch (error) {
      // A signing failure must not lock the user out of the app — the server
      // still enforces permissions on every request.
      console.error('Failed to sign permission token for /auth/me:', error);
    }

    // Keep the HttpOnly permissionToken cookie in step with what we just
    // issued, so the server-side permission guard never has to fall back to a
    // token minted at login time and since expired.
    if (response && permissionToken) {
      response.cookie(
        'permissionToken',
        permissionToken,
        authCookieOptions(),
      );
    }

    // 6. When does this session die if the user goes idle? Derived from the
    //    refresh token so the frontend idle timer no longer needs to read it.
    const refreshExpiresAt = this.readTokenExpiryMs(cookies.jwt_refresh_token);
    const accessExpiresAt = this.readTokenExpiryMs(cookies.jwtToken);

    return {
      authenticated: true,
      user: {
        // Tenant-scoped id — this is what the UI used to call `main_user_id`.
        user_id: tenantUser.user_id,
        main_user_id: tenantUser.user_id,
        // Account-scoped id — what the UI used to call `system_user_id`.
        system_user_id: registerUserLoginId,
        first_name: tenantUser.first_name ?? account.first_name ?? null,
        last_name: tenantUser.last_name ?? account.last_name ?? null,
        email: account.business_email ?? null,
        profile_image: tenantUser.profile_image ?? null,
        passwordSet: account.passwordSet ?? null,
        force_password_change: account.force_password_change ?? false,
      },
      role: {
        role_id: roleId ?? null,
        role_name: tenantUser.role_name ?? null,
        is_compulsary: tenantUser.is_compulsary ?? false,
                isExternal: tenantUser.is_outside_organization ?? false,

      },
      permissions,
      permissionToken,
      organization: {
        organization_id: account.organization.organization_id,
        organization_schema_name:
          account.organization.organization_schema_name,
        billingOrgId: account.org_billing_id ?? null,
      },
      branch_access: tenantUser.branch_access ?? [],
      session: {
        // NOT the raw session id (that is a bearer secret kept in an HttpOnly
        // cookie) — a stable fingerprint the UI uses to detect identity
        // switches across tabs and sends back as `x-session-fp`.
        session_id: sessionFingerprint(sessionId),
        fingerprint: sessionFingerprint(sessionId),
        access_expires_at: accessExpiresAt,
        refresh_expires_at: refreshExpiresAt,
        // Milliseconds of idle time left before the session can no longer be
        // refreshed. The frontend auto-logout timer reads this.
        expires_in_ms: refreshExpiresAt
          ? Math.max(0, refreshExpiresAt - Date.now())
          : null,
      },
    };
  }


  async logout(req: Request, res: Response): Promise<{ message: string }> {
    try {
      const cookies = parse(req.headers.cookie || '');
      const sessionId = cookies.session_id;

      if (sessionId) {
        // Update session instead of deleting
        await this.sessionRepository.update(
          { session_id: sessionId },
          {
            is_active: false,
            logout_at: new Date(),
            refresh_token: null,
          },
        );
        invalidateTenantUserContext(sessionId);
        revokeSockets({ sessionId });
      }

      // Clear every auth cookie with options that match how they were issued.
      // The previous `{ httpOnly: true }`-only call did not match the path /
      // sameSite / secure attributes, so browsers kept the cookies alive and
      // the "logged out" user stayed authenticated on the next request.
      this.clearAuthCookies(res);

      return { message: 'Logged out successfully' };
    } catch (error) {
      console.error('Logout error:', error);
      throw new HttpException(
        { message: 'Logout failed', error: safeErrorMessage(error) },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

  async logoutAllSessions(
    userId: number,
    res: Response,
  ): Promise<{ message: string }> {
    try {
      // Update all active sessions for this user
      await this.sessionRepository.update(
        { user_id: userId, is_active: true },
        { is_active: false, logout_at: new Date(), refresh_token: null },
      );
      await this.userRepository.update(userId, { refreshToken: null });
      revokeSockets({ systemUserId: userId });

      // Clear all auth-related cookies on this device
      this.clearAuthCookies(res);

      return { message: 'Logged out from all sessions successfully' };
    } catch (error) {
      console.error('Logout all sessions error:', error);
      throw new HttpException(
        { message: 'Logout failed', error: safeErrorMessage(error) },
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }

 
  /**
   * Admin action "Logout of all sessions" for one user of the SAME tenant.
   * The target is resolved inside the caller's tenant schema only, and the
   * caller needs the `logout_all_session` special permission (or to be the
   * user themself).
   */
  async forceLogoutByUserId(localUserId: number, req: Request) {
    const manager = this.sessionRepository.manager;
    const ctx = requireAuthContext(req);

    if (Number(localUserId) !== ctx.tenantUserId) {
      await assertSpecialPermission(
        manager,
        req,
        'logout_all_session',
        'You do not have permission to log out other users.',
      );
    }

    const publicUserId = await resolveTenantUserAccount(
      manager,
      ctx.organizationSchema,
      Number(localUserId),
    );
    if (!publicUserId) {
      throw new NotFoundException('User not found in your organization');
    }

    await this.sessionRepository
      .createQueryBuilder()
      .update()
      .set({ force_logout: true, is_active: false, logout_at: new Date(), refresh_token: null })
      .where('user_id = :uid', { uid: publicUserId })
      .andWhere('is_active = true')
      .execute();
    await this.userRepository.update(publicUserId, { refreshToken: null });
    revokeSockets({ systemUserId: publicUserId });

    return {
      status: 'success',
      message: 'All sessions forcibly logged out for this user',
    };
  }

  async fetchUserLoginProfile(login_user_id: number) {
    const userExists = await this.userRepository.findOne({
      where: { user_id: login_user_id },
    });

    if (!userExists) {
      throw new HttpException(
        {
          status: HttpStatus.BAD_REQUEST,
          message: 'Invalid createdBy user ID',
        },
        HttpStatus.BAD_REQUEST,
      );
    }

    // Secrets never leave the server.
    const { password, otp, otp_expiry, refreshToken, ...profile } = userExists;
    return profile;
  }

 

  async getApiKey(): Promise<string | null> {
    return await this.configRepository.getJwtSecret();
  }

  // ===========================================================================
  // PASSWORDS
  // ===========================================================================

  /** Same rule the UI shows: ≥ 8 chars with upper, lower and a digit. */
  private assertPasswordPolicy(newPassword: string) {
    if (
      typeof newPassword !== 'string' ||
      newPassword.length < 8 ||
      newPassword.length > 128 ||
      !/[a-z]/.test(newPassword) ||
      !/[A-Z]/.test(newPassword) ||
      !/\d/.test(newPassword)
    ) {
      throw new BadRequestException(
        'Password must be at least 8 characters and contain uppercase, lowercase and a number.',
      );
    }
  }

  /**
   * Writes a new password for an account (public + tenant schema), ends every
   * session of that account and clears its refresh tokens. Shared by the
   * e-mail-link flow and the signed-in "change my password" flow.
   */
  private async applyNewPassword(
    account: RegisterUserLogin & { organization?: any },
    newPassword: string,
    opts: { keepSessionId?: string | null; acceptInvite?: boolean } = {},
  ) {
    this.assertPasswordPolicy(newPassword);

    if (account.password && (await bcrypt.compare(newPassword, account.password))) {
      throw new BadRequestException(
        'New password cannot be the same as your current password.',
      );
    }

    if (opts.acceptInvite && account.invite_status === InviteStatus.EXPIRED) {
      throw new UnauthorizedException(
        'Invite link has expired. Please request a new invitation.',
      );
    }

    const hashed = await bcrypt.hash(newPassword, 12);

    await this.userRepository.update(account.user_id, {
      password: hashed,
      passwordSet: true,
      verified: true,
      passwordReset: 'N',
      force_password_change: false,
      refreshToken: null,
      ...(opts.acceptInvite && account.invite_status === InviteStatus.INVITED
        ? { invite_status: InviteStatus.ACCEPTED, invite_expires_at: null }
        : {}),
    });

    const withOrg =
      account.organization ??
      (
        await this.userRepository.findOne({
          where: { user_id: account.user_id },
          relations: ['organization'],
        })
      )?.organization;

    const schemaName = withOrg?.organization_schema_name;
    if (schemaName && /^[A-Za-z0-9_]+$/.test(schemaName)) {
      await this.userRepository.query(
        `UPDATE "org_${schemaName}".users
            SET password = $1, updated_at = NOW()
          WHERE register_user_login_id = $2`,
        [hashed, account.user_id],
      );
    }

    await this.loginAttempts.clear(account.business_email);

    // Every other session of this account dies with the old password.
    const qb = this.sessionRepository
      .createQueryBuilder()
      .update()
      .set({ is_active: false, logout_at: new Date(), refresh_token: null })
      .where('user_id = :uid', { uid: account.user_id })
      .andWhere('is_active = true');
    if (opts.keepSessionId) {
      qb.andWhere('session_id <> :sid', { sid: opts.keepSessionId });
    }
    await qb.execute();
    revokeSockets({
      systemUserId: account.user_id,
      exceptSessionId: opts.keepSessionId,
    });

    if (schemaName) {
      await this.redisService.delByPatternInTenant(`org_${schemaName}`, 'organization-users:*');
    }
  }

  /**
   * POST /auth/reset-password — the e-mail link / forgot-password flow.
   *
   * Requires the signed link token. It deliberately does NOT sign anybody in
   * and does NOT touch the cookies of the browser it is called from: the link
   * may well be opened in a browser where somebody else (e.g. the admin who
   * triggered the reset) is signed in. The user signs in fresh afterwards.
   */
  async resetPasswordWithLink(
    token: string,
    newPassword: string,
  ): Promise<{ status: number; message: string; email?: string }> {
    if (!token) {
      throw new UnauthorizedException(
        'This password link is invalid or has expired. Please ask for a new one.',
      );
    }

    const check = await verifyPasswordLinkToken(token, (id) =>
      this.userRepository.findOne({ where: { user_id: id } }),
    );
    if (check.valid === false) {
      throw new GoneException(passwordLinkErrorMessage(check.reason));
    }

    const account = await this.userRepository.findOne({
      where: { user_id: check.userId },
      relations: ['organization'],
    });
    if (!account) throw new GoneException(passwordLinkErrorMessage('invalid'));
    if (account.is_active !== 1) {
      throw new UnauthorizedException('User is deactivated. Contact administrator.');
    }

    await this.applyNewPassword(account, newPassword, { acceptInvite: true });

    return {
      status: 200,
      message: 'Password has been set. Please sign in with your new password.',
      email: account.business_email,
    };
  }

  /**
   * POST /auth/change-password — signed-in user changes their own password
   * (forced change / temporary password). The user is taken from the
   * authenticated session, never from the request body.
   */
  async changeOwnPassword(
    req: Request,
    currentPassword: string,
    newPassword: string,
  ): Promise<{ status: number; message: string }> {
    const cookies = (req as any).cookies ?? parse(req.headers.cookie || '');
    const userId = Number(decrypt(String(cookies.system_user_id)));
    const sessionId = cookies.session_id;

    const account = await this.userRepository.findOne({
      where: { user_id: userId },
      relations: ['organization'],
    });
    if (!account) throw new UnauthorizedException('User not found');

    if (!currentPassword) {
      throw new BadRequestException('Current password is required');
    }
    if (!account.password || !(await bcrypt.compare(currentPassword, account.password))) {
      throw new UnauthorizedException('Current password is incorrect');
    }

    await this.applyNewPassword(account, newPassword, {
      keepSessionId: sessionId,
      acceptInvite: true,
    });
    invalidateTenantUserContext(sessionId);

    return { status: 200, message: 'Password updated successfully.' };
  }

  /** GET /auth/validate-reset-link?token=… */
  async validatePasswordLink(
    token: string,
  ): Promise<{ valid: boolean; message?: string; email?: string; purpose?: string }> {
    const check = await verifyPasswordLinkToken(token, (id) =>
      this.userRepository.findOne({ where: { user_id: id } }),
    );
    if (check.valid === false) {
      return { valid: false, message: passwordLinkErrorMessage(check.reason) };
    }
    const account = await this.userRepository.findOne({ where: { user_id: check.userId } });
    if (!account || account.is_active !== 1) {
      return { valid: false, message: passwordLinkErrorMessage('invalid') };
    }
    if (account.invite_status === InviteStatus.EXPIRED) {
      return { valid: false, message: 'This invitation has expired. Please contact your administrator.' };
    }
    return { valid: true, email: account.business_email, purpose: check.purpose };
  }

  /** Issues the e-mail link token for an account (used by admin reset / invites). */
  async createPasswordLinkToken(userId: number, purpose: 'reset' | 'invite' | 'otp') {
    const account = await this.userRepository.findOne({ where: { user_id: userId } });
    if (!account) throw new NotFoundException('User not found');
    return issuePasswordLinkToken(account, purpose);
  }

  /** @deprecated kept for old callers — links are token based now. */
  async validatePasswordResetLink(userId: number): Promise<boolean> {
    void userId;
    return false;
  }

async findByEmail(email: string) {
  if (!email?.trim()) {
    return null;
  }

  return this.userRepository.findOne({
    where: {
      business_email: ILike(escapeLike(email.trim())),
    },
  });
}
async sendOtpForPasswordReset(email: string): Promise<any> {
  const normalizedEmail = email?.trim();

  // 1. Validate email input
  if (!normalizedEmail) {
    return {
      status: 400,
      message: 'Business email is required.',
      data: null,
    };
  }

  // Every outcome below answers the same way, so the response never reveals
  // whether an account exists.
  const neutralResponse = {
    status: 200,
    message:
      'If an account exists with this email address, a verification code has been sent.',
    data: null,
  };

  // 2. Look the account up; unknown and expired invitations get nothing sent
  const user = await this.userRepository.findByEmail(normalizedEmail);

  if (!user || user.invite_status === 'EXPIRED' || !user.business_email) {
    return neutralResponse;
  }

  // 4. Generate OTP only for an existing, eligible user
  const otp = randomInt(100000, 1000000).toString();

  const otpExpiry = new Date();
  otpExpiry.setMinutes(otpExpiry.getMinutes() + 5);

  try {
    // 5. Save OTP and expiry
    await this.userRepository.update(user.user_id, {
      otp,
      otp_expiry: otpExpiry,
    });

    // 6. Prepare notification
    const FORGOT_PASSWORD_EVENT_ID = 1;

    const contextData = {
      updatedUser: {
        first_name: user.first_name,
        last_name: user.last_name,
        otp,
        otp_code: otp,
        user_otp: otp,
        redirection_link: '',
      },
    };

    // 7. Send OTP to the registered business email. Not awaited: the mail
    // round-trip would make real accounts measurably slower to answer.
    const recipients: NotificationRecipient[] = [
      {
        recipient_type: 'user',
        recipient_id: String(user.user_id),
        recipient_email: user.business_email,
        recipient_contact: user.phone_number,
      },
    ];

    void Promise.resolve(
      this.notificationHelper.triggerEventNotification({
        eventId: FORGOT_PASSWORD_EVENT_ID,
        contextData,
        recipients,
        meta: {
          trace_id: `FORGOT_PASSWORD_${user.user_id}`,
        },
      }),
    ).catch((err) => console.error('Notification failed:', err.message));

    // 8. Same answer as for an unknown address
    return neutralResponse;
  } catch (error) {
    console.error('Failed to process OTP reset:', error);

    throw new HttpException(
      'Failed to process password reset request.',
      HttpStatus.INTERNAL_SERVER_ERROR,
    );
  }
}
  // async sendOtpForPasswordReset(email: string): Promise<any> {
  //   const genericSuccessResponse = {
  //     status: 200,
  //     message:
  //       'If an account exists with this email address, a verification code has been sent.',
  //     data: null,
  //   };

  //   const user = await this.userRepository.findByEmail(email);

  //   if (!user) {
  //     return genericSuccessResponse;
  //   }

  //   // 🚨 HARD RULE: EXPIRED USERS BLOCKED SILENTLY TO PREVENT ENUMERATION
  //   if (user.invite_status === 'EXPIRED') {
  //     return genericSuccessResponse;
  //   }

  //   const otp = randomInt(100000, 1000000).toString();
  //   const otpExpiry = new Date();
  //   otpExpiry.setMinutes(otpExpiry.getMinutes() + 5);

  //   try {
  //     await this.userRepository.update(user.user_id, {
  //       otp,
  //       otp_expiry: otpExpiry,
  //     });

  //     // ── dynamic notification (replaces hardcoded mailService call) ──
  //     const FORGOT_PASSWORD_EVENT_ID = 1; // ⚠️ replace with correct event ID from your DB

  //     const contextData = {
  //       updatedUser: {
  //         // ← use this key instead of 'User' or 'user'
  //         first_name: user.first_name,
  //         last_name: user.last_name,
  //         otp: otp,
  //         otp_code: otp,
  //         user_otp: otp,
  //         redirection_link: '',
  //       },
  //     };
  //     const recipients: NotificationRecipient[] = [];

  //     if (user?.business_email) {
  //       recipients.push({
  //         recipient_type: 'user',
  //         recipient_id: String(user.user_id),
  //         recipient_email: user.business_email,
  //         recipient_contact: user.phone_number, // optional, matches sendResetPasswordEmailByAdmin pattern
  //       });
  //     }

  //     try {
  //       await this.notificationHelper.triggerEventNotification({
  //         eventId: FORGOT_PASSWORD_EVENT_ID,
  //         contextData,
  //         recipients,
  //         meta: {
  //           trace_id: `FORGOT_PASSWORD_${user.user_id}`,
  //           // organization_id: user.organization_id,
  //         },
  //       });
  //     } catch (err) {
  //       console.error('Notification failed:', err.message);
  //     }
  //     // ── end notification ──

  //     return {
  //       status: 200,
  //       message:
  //         'If an account exists with this email address, a verification code has been sent.',
  //       data: user.user_id,
  //     };
  //   } catch (error) {
  //     console.error('Failed to process OTP reset:', error);
  //     throw new HttpException(
  //       'Failed to process password reset request.',
  //       HttpStatus.INTERNAL_SERVER_ERROR,
  //     );
  //   }
  // }

  async verifyForgotPasswordOtp(
    email: string,
    otp: string,
  ): Promise<any> {
    const identifier = email.trim().toLowerCase();

    // Brute-force guard: 5 wrong codes burn the OTP.
    // Counted per address, so an unknown one locks exactly like a real one.
    const attemptsKey = `auth:fp-otp-attempts:${identifier}`;
    const account = await this.userRepository.findByEmail(identifier);

    if (!account || !account.otp || String(account.otp) !== String(otp)) {
      const attempts = await this.redisService.incrWithExpiry(attemptsKey, 600);
      SecurityLogger.log(
        'hrms-backend',
        attempts >= 5 ? 'AUTH_OTP_LOCKED' : 'AUTH_OTP_FAILED',
        'warn',
        { userId: account?.user_id, attempts, reason: 'forgot_password_otp' },
      );
      if (attempts >= 5) {
        if (account) {
          await this.userRepository.update(account.user_id, { otp: null, otp_expiry: null });
        }
        await this.redisService.del(attemptsKey);
        throw new BadRequestException({
          statusCode: 400,
          message: 'Too many incorrect codes. Please request a new OTP.',
        });
      }
      throw new BadRequestException({
        statusCode: 400,
        message: 'Invalid or expired OTP.',
      });
    }

    if (!account.otp_expiry || new Date() > account.otp_expiry) {
      throw new HttpException(
        { statusCode: 410, message: 'OTP has expired.' },
        HttpStatus.GONE,
      );
    }

    await this.userRepository.update(account.user_id, { otp: null, otp_expiry: null });
    await this.redisService.del(attemptsKey);

    // A short-lived, single-use token the Set Password page must present.
    // The OTP proves mailbox ownership; the token carries that proof to the
    // next step instead of a bare userId in the URL.
    const resetToken = await issuePasswordLinkToken(account, 'otp');

    return {
      statusCode: 200,
      message: 'OTP has been verified.',
      resetToken,
    };
  }

  // ===========================================================================
  // SESSION LIFECYCLE HELPERS
  // ===========================================================================

  /**
   * Ends the session this browser currently holds (if any). Called before a
   * new sign-in so a browser never keeps two live sessions — the old one would
   * otherwise stay valid in the DB and could be resumed with its cookies.
   */
  async endBrowserSession(req: Request): Promise<void> {
    try {
      const cookies = (req as any).cookies ?? parse(req.headers?.cookie || '');
      const sessionId: string | undefined = cookies?.session_id;
      if (!sessionId || !/^[0-9a-f-]{36}$/i.test(sessionId)) return;
      await this.sessionRepository.update(
        { session_id: sessionId, is_active: true },
        { is_active: false, logout_at: new Date(), refresh_token: null },
      );
      invalidateTenantUserContext(sessionId);
      revokeSockets({ sessionId });
    } catch (error) {
      console.error('endBrowserSession failed:', (error as Error)?.message);
    }
  }

  private async setSchema(schema: string) {
    const queryRunner =
      this.userRepository.manager.connection.createQueryRunner();

    await queryRunner.startTransaction();

    try {
      await queryRunner.query(`SET search_path TO ${schema}, public`);
      await queryRunner.commitTransaction();
    } catch (error) {
      await queryRunner.rollbackTransaction();
      throw new Error(`Failed to set schema: ${safeErrorMessage(error)}`);
    } finally {
      await queryRunner.release();
    }
  }



}
