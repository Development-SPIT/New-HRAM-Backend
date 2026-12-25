import { Injectable, NestMiddleware } from '@nestjs/common';
import { NextFunction, Request, Response } from 'express';
import { RequestContextService } from '../context/request-context.service';

/** Opens the per-request context every later layer (schema, caches, DB) reads. */
@Injectable()
export class OrgContextMiddleware implements NestMiddleware {
  constructor(private readonly context: RequestContextService) {}

  use(req: Request, res: Response, next: NextFunction) {
    this.context.run(() => {
      const orgId = req.cookies?.organization_id;
      if (orgId) {
        this.context.set('organization_id', orgId);
      }
      next();
    });
  }
}
