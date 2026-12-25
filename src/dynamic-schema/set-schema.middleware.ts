// set-schema.middleware.ts
import { Injectable, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { RequestContextService } from '../common/context/request-context.service';
import { decrypt } from '../common/encryption_decryption/crypto-utils';
import { isTenantSearchPathGuardActive } from '../common/tenant/tenant-search-path';
import { DatabaseService } from './database.service';

const SCHEMA_RE = /^org_[A-Za-z0-9_]+$/;

/**
 * Resolves the tenant schema for the request.
 *
 * The `x-organization-schema` cookie reaching this point has already been
 * checked against the signed access token by sessionBindingMiddleware (a
 * mismatching or forged cookie is stripped before Nest runs), so it can be
 * trusted here.
 *
 * The schema is stored in the request context. TenantSearchPathService applies
 * it to every pooled connection the request borrows — the old
 * `SET search_path` on a single random pooled connection is only kept as a
 * fallback when that guard is switched off.
 */
@Injectable()
export class SetSchemaMiddleware implements NestMiddleware {
  constructor(
    private readonly databaseService: DatabaseService,
    private readonly context: RequestContextService,
  ) {}

  async use(req: Request, res: Response, next: NextFunction) {
    const schemaName = req.cookies?.['x-organization-schema'];

    if (schemaName) {
      try {
        const decryptedSchemaName = decrypt(schemaName);
        const fullSchemaName = `org_${decryptedSchemaName}`;

        if (decryptedSchemaName && SCHEMA_RE.test(fullSchemaName)) {
          this.context.set('schema', fullSchemaName);
          this.context.set('search_path', fullSchemaName);
          if (!isTenantSearchPathGuardActive()) {
            await this.databaseService.setSchema(fullSchemaName);
          }
        }
      } catch (error) {
        console.error('Error decrypting schema name:', error.message);
      }
    }

    next();
  }
}
