import * as bodyParser from 'body-parser';
import type { NextFunction, Request, Response } from 'express';

/**
 * Body size limits.
 *  - Most routes: 2mb (override with JSON_BODY_LIMIT, e.g. JSON_BODY_LIMIT=20mb to go back).
 *  - Bulk / import routes (last URL segment has "bulk" or "import") and the org profile
 *    update: 20mb (override with BULK_BODY_LIMIT).
 * File uploads use multer (multipart), so they are not affected by these JSON parsers.
 */
export const DEFAULT_JSON_BODY_LIMIT = '2mb';
export const DEFAULT_BULK_BODY_LIMIT = '20mb';

const BULK_SEGMENT = /bulk|import/i;
const BIG_EXACT = new Set(['updateorganizationalprofile']);

export function isBulkBodyPath(path: string): boolean {
  const clean = String(path || '').split('?')[0];
  const last = clean.split('/').filter(Boolean).pop() || '';
  return BULK_SEGMENT.test(last) || BIG_EXACT.has(last.toLowerCase());
}

function pair(limit: string) {
  return {
    json: bodyParser.json({ limit }),
    url: bodyParser.urlencoded({ limit, extended: true }),
  };
}

export function createBodyParsers(env: NodeJS.ProcessEnv = process.env) {
  const small = pair((env.JSON_BODY_LIMIT || '').trim() || DEFAULT_JSON_BODY_LIMIT);
  const big = pair((env.BULK_BODY_LIMIT || '').trim() || DEFAULT_BULK_BODY_LIMIT);

  return (req: Request, res: Response, next: NextFunction) => {
    const p = isBulkBodyPath(req.path) ? big : small;
    p.json(req, res, (err?: any) => (err ? next(err) : p.url(req, res, next)));
  };
}
