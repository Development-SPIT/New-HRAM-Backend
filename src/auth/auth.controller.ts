import { BadRequestException, Body, Controller, ExecutionContext, Get, GoneException, HttpException, HttpStatus, Post, Query, Req, Res, ServiceUnavailableException, UnauthorizedException, UseGuards, UsePipes, ValidationPipe } from '@nestjs/common';
import { parse } from 'cookie';
import { Request, Response } from 'express';
import { DataSource } from 'typeorm'; // Import DataSource
import { decrypt } from '../common/encryption_decryption/crypto-utils'; // Import encryption utility
import { ApiKeyGuard } from './api-key.guard';
import { AuthService } from './auth.service';
import { ForgotPasswordDto } from './dto/forgot-password.dto';
import { LoginDto } from './dto/login.dto';
import { Public } from './public.decorator';
import { Throttle } from '@nestjs/throttler';
import { AuthThrottle } from './account-throttle';
import { UpdatePasswordDto } from './dto/update-password.dto';
import { JwtAuthGuard } from './jwt-auth.guard'; // Import JwtAuthGuard

import { RedisService } from 'src/common/redis/redis.service';
import { requireAuthContext } from '../common/session/special-permission';
import { signSocketTicket, SOCKET_TICKET_TTL_SEC } from '../common/session/socket-ticket';
import { safeErrorMessage } from 'src/common/errors/safe-error-message';

// import { SchemaGuard } from '../dynamic-schema/dynamic-schema.guard';

@Controller('auth')
export class AuthController {
  constructor(
    private authService: AuthService,
    private readonly dataSource: DataSource,
    private redisService: RedisService,

  ) { }

  @Public()
  @AuthThrottle()
  @Post('login')
  @UsePipes(new ValidationPipe({ whitelist: true }))
  async login(
    @Body() loginDto: LoginDto,
    @Res({ passthrough: true }) response: Response,
    @Req() req: Request
  ) {
    const result = await this.authService.validateUser(loginDto, response, req);

    // IMPORTANT: DO NOT use response.json() here
    return result;
  }

  /**
   * The single source of truth the frontend uses to know who it is talking to.
   *
   * The browser attaches the HttpOnly auth cookies automatically (the frontend
   * sends `withCredentials: true`); this endpoint resolves them server-side and
   * returns plain, renderable user metadata. It replaces every
   * `Cookies.get("role_id" | "main_user_id" | "permissions")` call the UI used
   * to make, which is what made those cookies readable by injected scripts.
   *
   * Guarded by JwtAuthGuard so an expired access token is transparently
   * refreshed (sliding session) and a dead session gets the standard
   * `sessionExpired` 401 the axios interceptor already understands.
   */
  @Get('me')
  @UseGuards(JwtAuthGuard)
  async getMe(
    @Req() req: Request,
    @Res({ passthrough: true }) response: Response,
  ) {
    return this.authService.getSessionContext(req, response);
  }

  /**
   * Short-lived ticket for the live-notification socket (served by Billing).
   * Identity comes from the verified session (JwtAuthGuard), never from cookies
   * or the request, so the ticket can only name the caller themself.
   * 503 when SOCKET_TICKET_SECRET is not configured (the UI then connects the
   * old way while SOCKET_AUTH_MODE is off).
   */
  @Get('socket-ticket')
  @UseGuards(JwtAuthGuard)
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  async getSocketTicket(@Req() req: Request) {
    const ctx = requireAuthContext(req);
    if (!ctx.organizationId || !ctx.sessionId) {
      throw new UnauthorizedException('Please sign in again.');
    }
    const ticket = await signSocketTicket({
      systemUserId: ctx.systemUserId,
      tenantUserId: ctx.tenantUserId,
      organizationId: ctx.organizationId,
      sessionId: ctx.sessionId,
    });
    if (!ticket) {
      throw new ServiceUnavailableException('Socket ticket is not configured');
    }
    return { ticket, expires_in: SOCKET_TICKET_TTL_SEC };
  }
















  @Get('fetch-profile')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async fetchUserLoginProfile(
    @Req() req: Request,
    @Res() res: Response,
  ) {
    const createdBy = req.cookies.system_user_id;
    if (!createdBy) {
      throw new HttpException(
        { statusCode: HttpStatus.BAD_REQUEST, message: 'user id and status id is required' },
        HttpStatus.BAD_REQUEST,
      );
    }

    try {
      const result = await this.authService.fetchUserLoginProfile(Number(decrypt(createdBy)));
      return res.status(200).json({
        result
      });
    } catch (error) {
      return res.status(error.status || 500).json({
        statusCode: error.status || 500,
        message: safeErrorMessage(error, 'Internal server error.'),
      });
    }



  }


  // GET /auth/apikey removed: exposing JWT_SECRET over HTTP is unsafe and unused.

  /**
   * Set a password from an e-mail link or after forgot-password OTP.
   * Body: { token, newPassword }. A bare `userId` is no longer accepted —
   * that was an unauthenticated account takeover.
   * Never signs anybody in and never touches this browser's session cookies.
   */
  @Public()
  @AuthThrottle(10)
  @Post('reset-password')
  async updatePassword(
    @Res() res: Response,
    @Body() body: { token?: string; newPassword?: string },
  ) {
    try {
      const result = await this.authService.resetPasswordWithLink(
        String(body?.token || ''),
        String(body?.newPassword || ''),
      );
      return res.status(200).json(result);
    } catch (error) {
      const status = error?.status || (error instanceof UnauthorizedException ? 401 : 500);
      return res.status(status).json({
        statusCode: status,
        message: error?.response?.message || safeErrorMessage(error) || 'Failed to reset password.',
      });
    }
  }

  /** Signed-in user changes their own password (forced change / temp password). */
  @Post('change-password')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async changePassword(
    @Req() req: Request,
    @Res() res: Response,
    @Body() body: { currentPassword?: string; oldPassword?: string; newPassword?: string },
  ) {
    try {
      const result = await this.authService.changeOwnPassword(
        req,
        String(body?.currentPassword || body?.oldPassword || ''),
        String(body?.newPassword || ''),
      );
      return res.status(200).json(result);
    } catch (error) {
      console.error('Error in changePassword:', error);
      const status = error?.status || 500;
      return res.status(status).json({
        statusCode: status,
        message: error?.response?.message || safeErrorMessage(error) || 'Failed to change password.',
      });
    }
  }

  @Public()
  @Post('check-session')
  checkSession(@Req() req: Request) {
    const userId = req.session?.user_id;
    const sessionId = req.session?.session_id;

    if (userId && sessionId) {
      return { status: 'active', user_id: userId, session_id: sessionId };
    }

    return { status: 'inactive' };
  }




  @Public()
  @Throttle({ default: { limit: 30, ttl: 60000 } })
  @Post('logout')
  @UseGuards(ApiKeyGuard)
  async logout(@Req() req: Request, @Res() res: Response) {
    const result = await this.authService.logout(req, res);
    return res.status(200).json(result);
  }


  @Post('logout-all')
  @UseGuards(JwtAuthGuard) // Only logged-in users can call this
  async logoutAll(@Req() req: Request, @Res() res: Response) {
    const cookies = parse(req.headers.cookie || '');
    const userIdEncrypted = cookies.system_user_id;

    if (!userIdEncrypted) {
      throw new UnauthorizedException('User ID missing in cookies');
    }

    const userId = Number(decrypt(userIdEncrypted));
    const result = await this.authService.logoutAllSessions(userId, res);
    return res.status(HttpStatus.OK).json(result);
  }




  @Post('logout-all-by-id')
  @UseGuards(ApiKeyGuard, JwtAuthGuard)
  async logoutAllById(
    @Body('userId') userId: number,
    @Req() req: Request,
    @Res() res: Response
  ) {
    if (!userId) {
      throw new BadRequestException('User ID is required');
    }

    const result = await this.authService.forceLogoutByUserId(Number(userId), req);

    return res.status(200).json({
      status: "success",
      message: "All sessions forcibly logged out for this user",
      data: result
    });
  }



  @Post('validate-token')
  @UseGuards(JwtAuthGuard) // Second-time token validation
  async validateToken() {
    return { message: 'Token is valid' };
  }


  @Public()
  @AuthThrottle(10)
  @Get('validate-reset-link')
  async validateResetLink(@Query('token') token: string) {
    const result = await this.authService.validatePasswordLink(String(token || ''));
    if (!result.valid) {
      throw new GoneException(result.message || 'This password link has expired or is invalid');
    }
    return result;
  }


  @Public()
  @AuthThrottle(5, 10)
  @Post('forgot-password')
  async forgotPassword(
    @Body() forgotPasswordDto: ForgotPasswordDto,
    @Res() res: Response,
    @Req() req: Request
  ) {
    try {

      const result = await this.authService.sendOtpForPasswordReset(forgotPasswordDto.email);

      return res.status(result.status).json(result);

    } catch (error) {
      return res.status(error.status || 500).json({
        statusCode: error.status || 500,
        message: safeErrorMessage(error, "Internal Server Error"),
      });
    }
  }

  /** Second step of a two-step login (roles with OTP enabled). */
  @Public()
  @AuthThrottle()
  @Post('verify-login-otp')
  @UseGuards(ApiKeyGuard)
  async verifyLoginOtp(@Req() req: Request, @Res() res: Response, @Body() body: { otp?: string }) {
    try {
      const result = await this.authService.verifyLoginOtp(req, res, String(body?.otp || ''));
      return res.status(200).json(result);
    } catch (error) {
      const status = error?.status || 500;
      return res.status(status).json({
        statusCode: status,
        message: error?.response?.message || safeErrorMessage(error) || 'OTP verification failed.',
      });
    }
  }

  @Public()
  @AuthThrottle()
  @Post('verify-forgotpassword-otp')
  async verifyForgotPasswordOtp(@Body() body: any, @Res() res: Response) {
    const email = String(body?.email || '').trim();
    if (!email || !/^\d{6}$/.test(String(body?.otp || ''))) {
      return res.status(HttpStatus.BAD_REQUEST).json({ message: 'A 6-digit OTP and an email are required.' });
    }
    try {
      const result = await this.authService.verifyForgotPasswordOtp(email, String(body.otp));
      return res.status(HttpStatus.OK).json({
        status: 200,
        message: 'OTP has been verified.',
        resetToken: result.resetToken,
      });
    } catch (error) {
      const status = error?.status || HttpStatus.INTERNAL_SERVER_ERROR;
      return res.status(status).json({
        message: error?.response?.message || safeErrorMessage(error) || 'Failed to verify OTP.',
      });
    }
  }






  // auth.controller.ts
  @Public()
  @Post('clear-cookies')
  async clearCookies(@Res() response: Response, @Req() req: Request) {
    // Called by the sign-in page before a new login: end the session this
    // browser holds so it cannot be resumed, then drop its cookies.
    await this.authService.endBrowserSession(req);
    this.authService.clearAuthCookies(response);
    response.json({ success: true });
  }

}