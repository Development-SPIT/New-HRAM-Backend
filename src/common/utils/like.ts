/**
 * NA-3927: makes user text safe to place inside a LIKE / ILIKE pattern, so
 * that "%" and "_" are searched for literally instead of acting as wildcards.
 * "\" is PostgreSQL's default escape character. Use it on bound values only,
 * never on values compared with "=" or "IN".
 */
export const escapeLike = (value: unknown): string =>
  String(value).replace(/[\\%_]/g, '\\$&');
