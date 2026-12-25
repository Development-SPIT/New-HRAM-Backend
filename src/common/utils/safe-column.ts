import { BadRequestException } from '@nestjs/common';

/**
 * NA-4112: column names cannot be sent to the database as query parameters,
 * so a name that comes from the client must be checked before it is written
 * into SQL.
 */
export class InvalidColumnException extends BadRequestException {
  constructor() {
    super('Invalid column name');
  }
}

const PLAIN_NAME = /^[A-Za-z_]\w*$/;
const SENSITIVE = /password|secret|token|(^|_)otp/i;

function plainName(name: unknown): string {
  if (typeof name !== 'string') throw new InvalidColumnException();
  const trimmed = name.trim();
  if (!PLAIN_NAME.test(trimmed) || SENSITIVE.test(trimmed)) {
    throw new InvalidColumnException();
  }
  return trimmed;
}

/** Throws unless `name` is a real column of the entity behind `alias`. */
export function assertColumn(qb: any, alias: string, name: unknown): void {
  const column = plainName(name);
  const found = qb.expressionMap.aliases.find((a: any) => a.name === alias);
  const known =
    found?.hasMetadata &&
    found.metadata.columns.some(
      (c: any) => c.propertyName === column || c.databaseName === column,
    );
  if (!known) throw new InvalidColumnException();
}

/** Same check against a set of names, for queries on views without an entity. */
export function assertKnownColumn(
  allowed: ReadonlySet<string>,
  name: unknown,
): void {
  if (!allowed.has(plainName(name))) throw new InvalidColumnException();
}

/** Column names of a table or view, read from the database itself. */
export async function getRelationColumns(
  runner: { query(sql: string, params?: any[]): Promise<any> },
  relation: string,
): Promise<Set<string>> {
  const rows: Array<{ attname: string }> = await runner.query(
    'SELECT attname FROM pg_attribute WHERE attrelid = to_regclass($1) AND attnum > 0 AND NOT attisdropped',
    [relation],
  );
  return new Set(rows.map((r) => r.attname));
}
