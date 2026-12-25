import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { Request } from 'express';
import { SecurityLogger } from 'src/common/logging/security-logger';
import {
  constantTimeMatch,
  getValidInternalApiKeys,
  verifyInternalSignature,
} from './internal-hmac';

function firstHeader(value: string | string[] | undefined): string {
  return (Array.isArray(value) ? value[0] : value ?? '').trim();
}

/**
 * Protects internal server-to-server routes called by Billing-Subscription-Backend.
 *
 * - Compares X-API-KEY against BILLING_INTERNAL_API_KEY (and optional
 *   BILLING_INTERNAL_API_KEY_PREVIOUS for zero-downtime key rotation) in
 *   constant time and fails closed if unset.
 * - Verifies HMAC-SHA256 replay-protection headers (X-TIMESTAMP + X-SIGNATURE):
 *   - If either header is sent, verification is ALWAYS enforced.
 *   - When INTERNAL_HMAC_MODE=enforce, missing HMAC headers are rejected (401).
 */
@Injectable()
export class InternalApiKeyGuard implements CanActivate {
  canActivate(context: ExecutionContext): boolean {
    const validKeys = getValidInternalApiKeys();
    if (!validKeys.length) {
      throw new UnauthorizedException('Internal API key not configured');
    }

    const request = context.switchToHttp().getRequest<Request>();
    const provided = firstHeader(request.headers['x-api-key']);
    if (!provided) {
      SecurityLogger.log('hrms-backend', 'INVALID_INTERNAL_API_KEY', 'critical', {
        ip: request.ip,
        route: request.originalUrl || request.url,
        method: request.method,
        status: 401,
        reason: 'missing_header',
      });
      throw new UnauthorizedException('Invalid internal API key');
    }

    const matchedKey = validKeys.find((k) => constantTimeMatch(k, provided));
    if (!matchedKey) {
      SecurityLogger.log('hrms-backend', 'INVALID_INTERNAL_API_KEY', 'critical', {
        ip: request.ip,
        route: request.originalUrl || request.url,
        method: request.method,
        status: 401,
        reason: 'key_mismatch',
      });
      throw new UnauthorizedException('Invalid internal API key');
    }

    const timestampHeader = firstHeader(request.headers['x-timestamp']);
    const signatureHeader = firstHeader(request.headers['x-signature']);
    const enforceHmac =
      (process.env.INTERNAL_HMAC_MODE ?? 'optional').trim().toLowerCase() === 'enforce';

    if (enforceHmac || timestampHeader || signatureHeader) {
      const check = verifyInternalSignature({
        secret: matchedKey,
        method: request.method || '',
        path: request.originalUrl || request.url || '',
        body: request.body,
        timestampHeader,
        signatureHeader,
      });
      if (!check.ok) {
        SecurityLogger.log('hrms-backend', 'INVALID_INTERNAL_API_KEY', 'critical', {
          ip: request.ip,
          route: request.originalUrl || request.url,
          method: request.method,
          status: 401,
          reason: check.reason,
        });
        throw new UnauthorizedException('Invalid internal request signature');
      }
    }

    return true;
  }
}
