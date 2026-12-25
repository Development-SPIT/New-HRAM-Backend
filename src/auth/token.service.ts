// src/auth/token.service.ts
import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import * as bcrypt from 'bcrypt';
import { CompactEncrypt, SignJWT } from 'jose';
import { APP_ID } from 'src/common/session/session-binding';
import { UserRepository } from 'src/user/user.repository';

export interface TokenSessionContext {
  /** sessions.session_id this token pair belongs to. */
  sessionId?: string;
  /** public.register_organization id — bound into the token. */
  organizationId?: number;
}

@Injectable()
export class TokenService {
  constructor(
    @InjectRepository(UserRepository)
    private userRepository: UserRepository,
  ) {}

  /**
   * Issues an access/refresh pair.
   *
   * The encrypted payload now carries the session id, the organisation id and
   * the application id, so sessionBindingMiddleware / JwtAuthGuard can prove
   * that the identity cookies sent with a request belong to THIS token.
   *
   * When `ctx.sessionId` is given the caller stores the refresh-token hash on
   * the session row (one hash per session). The old behaviour — one bcrypt hash
   * on the user row — is kept only for callers that pass no session, because
   * a per-user hash means signing in on a second device silently invalidates
   * the first device's refresh token.
   */
  async generateTokens(
    user: any,
    accessExpiry?: string,
    refreshExpiry?: string,
    ctx: TokenSessionContext = {},
  ): Promise<{ accessToken: string; refreshToken: string }> {
    const finalAccessExpiry = accessExpiry ?? process.env.JWT_ACCESS_EXPIRATION ?? '5h';
    const finalRefreshExpiry = refreshExpiry ?? process.env.JWT_REFRESH_EXPIRATION ?? '15m';

    const accessSecretJose = new TextEncoder().encode(
      process.env.JWT_ACCESS_SECRET_KEY.padEnd(32, '0'),
    );
    const refreshSecretJose = new TextEncoder().encode(
      process.env.JWT_REFRESH_SECRET_KEY.padEnd(32, '0'),
    );

    const organizationId =
      ctx.organizationId ?? user?.organization?.organization_id ?? undefined;

    const payload: Record<string, unknown> = {
      userId: user.user_id,
      organizationSchema: user.organization.organization_schema_name,
      app: APP_ID,
    };
    if (organizationId !== undefined && organizationId !== null) {
      payload.orgId = Number(organizationId);
    }
    if (ctx.sessionId) payload.sid = ctx.sessionId;

    const encryptPayload = async (p: object, secret: Uint8Array): Promise<string> => {
      const encoded = new TextEncoder().encode(JSON.stringify(p));
      return await new CompactEncrypt(encoded)
        .setProtectedHeader({ alg: 'dir', enc: 'A256GCM' })
        .encrypt(secret);
    };

    const encryptedPayload = await encryptPayload(payload, accessSecretJose);

    const accessToken = await new SignJWT({ data: encryptedPayload })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime(finalAccessExpiry)
      .sign(accessSecretJose);

    const refreshToken = await new SignJWT({ data: encryptedPayload })
      .setProtectedHeader({ alg: 'HS256' })
      .setIssuedAt()
      .setExpirationTime(finalRefreshExpiry)
      .sign(refreshSecretJose);

    if (!ctx.sessionId) {
      const hashedRefreshToken = await bcrypt.hash(refreshToken, 12);
      await this.userRepository.update(user.user_id, { refreshToken: hashedRefreshToken });
    }

    return { accessToken, refreshToken };
  }
}
