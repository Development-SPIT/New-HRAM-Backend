/* =============================================================================
 * UNIFIED KEYSET (CURSOR) PAGINATION CORE
 * -----------------------------------------------------------------------------
 * ONE place that every list endpoint uses. Replaces:
 *   - applyCursorOrOffsetPagination
 *   - applyCursorPagination
 *   - newapplyCursorPagination
 *   - ListQueryEngine.applyCursor
 *   - the per-entity copies (maintenance / scrap / location-transfer)
 *
 * WHY THE OLD CODE WAS WRONG (read this once, it explains everything):
 *
 *  1. The cursor WHERE clause filtered on `id`, but ORDER BY sorted on some
 *     other column. Keyset pagination ONLY works when the WHERE predicate uses
 *     the EXACT same columns, in the same order and direction, as ORDER BY.
 *     => Fixed here: buildKeyset() always emits predicate + ORDER BY together
 *        from the same (sortColumn, id) pair.
 *
 *  2. No stable tie-breaker. If the sort column had duplicate values, rows
 *     repeated or disappeared between pages.
 *     => Fixed here: the unique id column is ALWAYS appended as the last
 *        ORDER BY key and the last comparison term.
 *
 *  3. Backward ("prev") flipped the comparison operator but NOT the ORDER BY
 *     direction, so "prev" returned rows from the very top of the table.
 *     => Fixed here: for direction='prev' we flip BOTH the operator and the
 *        ORDER BY, fetch N rows, then reverse them (see finalizePage()).
 *
 *  4. Cursors were raw objects ({id, sortValue, sortColumn}) that the frontend
 *     had to understand and rebuild. That is why the payload kept going wrong.
 *     => Fixed here: cursors are OPAQUE base64 tokens. The frontend just stores
 *        the string and sends it back. It never inspects it.
 *
 * WHAT ABOUT "JUMP TO PAGE 5000"?
 *   True keyset cannot random-access page N. For the numbered UI (1,2,3…10,last)
 *   we use a bounded OFFSET fallback (applyOffsetRaw). Prev/Next always use the
 *   fast keyset path. See buildListMeta() + the migration guide.
 * ===========================================================================*/

import { SelectQueryBuilder } from 'typeorm';

export type SortDir = 'ASC' | 'DESC';

export interface SortSpec {
  column: string; // API column name, e.g. "created_at"
  order?: SortDir | 'asc' | 'desc';
}

/** Opaque cursor payload. Never exposed to the client in this shape. */
interface CursorPayload {
  v: unknown; // value of the sort column for the boundary row
  id: number | string; // value of the unique tie-breaker column
}

/* -----------------------------------------------------------------------------
 * OPAQUE CURSOR ENCODE / DECODE
 * The client receives/sends a string like "eyJ2Ijoi...". It is base64url of
 * { v, id }. Keeping it opaque means we can change the internal shape later
 * WITHOUT changing the frontend.
 * ---------------------------------------------------------------------------*/
export function encodeCursor(payload: CursorPayload | null): string | null {
  if (!payload) return null;
  const json = JSON.stringify(payload);
  return Buffer.from(json, 'utf8').toString('base64url');
}

export function decodeCursor(token?: string | null): CursorPayload | null {
  if (!token) return null;
  try {
    const json = Buffer.from(token, 'base64url').toString('utf8');
    const parsed = JSON.parse(json);
    if (parsed && 'id' in parsed) return parsed as CursorPayload;
    return null;
  } catch {
    return null; // malformed token → behave like "no cursor" (first page)
  }
}

function normDir(order?: string): SortDir {
  return String(order || '').toUpperCase() === 'ASC' ? 'ASC' : 'DESC';
}

function opposite(order: SortDir): SortDir {
  return order === 'ASC' ? 'DESC' : 'ASC';
}

/**
 * Active/Inactive is stored as 1/0, so the column runs backwards from its
 * labels: ascending (A-Z) must show Active first. Returns the direction to use
 * in ORDER BY for `expr`; any other column keeps the requested one.
 */
export function statusSortOrder(expr: string, order: SortDir): SortDir {
  return /\.is_active"?$/.test(expr) ? opposite(order) : order;
}

/**
 * True when `expr` is a plain `alias.column` of an entity in this query whose
 * column type is a timestamp. Anything else (expressions, aggregates, raw
 * aliases) returns false; callers can still force it with `timestampSort`.
 */
function timestampColumnType(
  qb: SelectQueryBuilder<any>,
  expr: string,
): 'timestamp' | 'timestamptz' | null {
  const m = /^"?([A-Za-z_]\w*)"?\."?([A-Za-z_]\w*)"?$/.exec(
    (expr || '').trim(),
  );
  if (!m) return null;
  const alias = qb.expressionMap.aliases.find((a) => a.name === m[1]);
  if (!alias || !alias.hasMetadata) return null;
  const col = alias.metadata.columns.find(
    (c) => c.propertyName === m[2] || c.databaseName === m[2],
  );
  if (!col) return null;
  if (col.type === Date) return 'timestamp';
  const t = String(col.type).toLowerCase();
  if (t === 'timestamptz' || t.includes('with time zone')) return 'timestamptz';
  return /timestamp|datetime/.test(t) ? 'timestamp' : null;
}

/**
 * A timestamp read from Postgres becomes a JS Date and is stored in the cursor
 * as UTC ISO text ("…T05:47:20.243Z"). node-postgres builds that Date from a
 * `timestamp without time zone` value as LOCAL time, but Postgres ignores the
 * "Z" when it casts the text back to `timestamp`, so the boundary moved by the
 * server's UTC offset (5h30 in IST). Sending the same instant with the local
 * offset ("…T11:17:20.243+05:30") gives back the stored wall-clock time for
 * `timestamp` columns and the same instant for `timestamptz` columns.
 * Any other value is returned unchanged.
 */
function cursorValueForSql(v: unknown): unknown {
  if (
    typeof v !== 'string' ||
    !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,3})?Z$/.test(v)
  ) {
    return v;
  }
  const d = new Date(v);
  if (Number.isNaN(d.getTime())) return v;
  const p = (n: number, w = 2) => String(n).padStart(w, '0');
  const off = -d.getTimezoneOffset();
  const sign = off >= 0 ? '+' : '-';
  const a = Math.abs(off);
  return (
    `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}` +
    `T${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds(), 3)}` +
    `${sign}${p(Math.floor(a / 60))}:${p(a % 60)}`
  );
}

/* =============================================================================
 * CORE: buildKeyset()
 * Applies ORDER BY + the cursor WHERE predicate to a query builder.
 * This is the ONLY function that decides ordering + cursor comparison, so the
 * two can never drift apart again.
 * ===========================================================================*/
export interface KeysetOptions {
  qb: SelectQueryBuilder<any>;

  /**
   * Maps an API column name -> the fully-qualified DB expression.
   * e.g. { created_at: 'm.created_at', asset_title: 'a.asset_title' }
   * Only columns present here are sortable (prevents SQL injection via sort).
   */
  columnMap: Record<string, string>;

  /** User-requested sort (first entry is used as the keyset column). */
  sort?: SortSpec[];

  /** Fallback when the user did not pick a sort. */
  defaultSort: SortSpec;

  /** API name of the unique tie-breaker column, e.g. "maintenance_id". */
  idColumn: string;

  /** Fully-qualified DB expression of the id, e.g. "m.maintenance_id". */
  idDbColumn: string;

  /** Opaque cursor token sent by the client (or null on first page). */
  cursor?: string | null;

  /** 'next' (default) or 'prev'. */
  direction?: 'next' | 'prev';

  /** Bind-parameter prefix, keep unique if you call this twice on one qb. */
  paramPrefix?: string;

  /**
   * Where to place the cursor predicate:
   *  - 'where'  (default): normal queries. columnMap values are qualified columns.
   *  - 'having': GROUP BY queries where you sort by an AGGREGATE (e.g. SUM/MAX)
   *    column. A WHERE predicate can't reference aggregates, so we emit HAVING.
   *    For 'having', columnMap values (and idDbColumn) must be the exact SQL
   *    EXPRESSIONS used in ORDER BY — either a grouped column (e.g. 'v.asset_item_id')
   *    or the aggregate expression (e.g. 'COALESCE(SUM(v.total_asset_quantity),0)').
   *    The API name (columnMap key) must equal the row's output alias so the
   *    cursor value can be read back in finalizePage.
   */
  predicate?: 'where' | 'having';

  /**
   * When true, the sort column is a timestamp — the bound cursor value is cast
   * with ::timestamptz so the comparison is unambiguous (needed in HAVING and
   * for aggregate/derived date columns). Safe to leave false for plain columns.
   */
  timestampSort?: boolean;
}

export interface KeysetPlan {
  /** API name of the column actually used for the keyset. */
  sortColumn: string;
  /** The user's requested visual order (NOT the possibly-flipped scan order). */
  requestedOrder: SortDir;
  /** True when we flipped ORDER BY for a backward scan (rows must be reversed). */
  reversed: boolean;
}

export function buildKeyset(opts: KeysetOptions): KeysetPlan {
  const {
    qb,
    columnMap,
    sort,
    defaultSort,
    idColumn,
    idDbColumn,
    cursor,
    direction = 'next',
    paramPrefix = 'ks',
    predicate = 'where',
    timestampSort = false,
  } = opts;

  // 1) Decide the keyset column + the order the USER wants to see.
  const requested = sort && sort.length > 0 ? sort[0] : defaultSort;
  const sortColumn =
    requested.column && columnMap[requested.column]
      ? requested.column
      : defaultSort.column;
  const sortDbColumn = columnMap[sortColumn];
  const requestedOrder = normDir(requested.order ?? defaultSort.order);

  // 2) For a backward page we scan in the OPPOSITE direction, then reverse.
  const isPrev = direction === 'prev';
  const scanOrder: SortDir = isPrev ? opposite(requestedOrder) : requestedOrder;

  // Timestamp columns are compared and ordered at MILLISECOND precision.
  // The cursor value is read back from the row as a JS Date (milliseconds),
  // while Postgres stores microseconds: comparing the raw column with the
  // cursor value dropped every row that shares the boundary's millisecond
  // (bulk-inserted rows share one created_at), so Next returned short pages.
  // Truncating in BOTH the ORDER BY and the predicate keeps them identical;
  // rows in the same millisecond are then ordered by the id tie-breaker.
  const detectedTs = timestampSort
    ? null
    : timestampColumnType(qb, sortDbColumn);
  const isTimestamp = timestampSort || detectedTs !== null;
  const sortExpr = isTimestamp
    ? `date_trunc('milliseconds', ${sortDbColumn})`
    : sortDbColumn;

  // 3) ORDER BY: keyset column first, unique id last. Directions must match.
  //    Empty (NULL) is the LOWEST value: ascending shows empties first,
  //    descending shows them last. (An empty string already sorts below every
  //    other text, so it sits next to the NULLs.) Before, NULLs were last in
  //    BOTH directions, so a column with one value and the rest empty never
  //    moved when its header was clicked. The placement follows the SCAN
  //    order, which also makes a backward scan the exact mirror of a forward one.
  const columnOrder = statusSortOrder(sortDbColumn, scanOrder);
  const nullsAfter = columnOrder === 'DESC';
  qb.orderBy(
    sortExpr,
    columnOrder,
    nullsAfter ? 'NULLS LAST' : 'NULLS FIRST',
  ).addOrderBy(idDbColumn, scanOrder);

  // 4) Cursor predicate — MUST mirror the ORDER BY above.
  //    'where' for flat queries; 'having' for GROUP BY queries sorting by an
  //    aggregate (a WHERE clause can't reference aggregates).
  const decoded = decodeCursor(cursor);
  if (decoded) {
    const op = scanOrder === 'ASC' ? '>' : '<';
    const columnOp = columnOrder === 'ASC' ? '>' : '<';
    const vParam = `${paramPrefix}_v`;
    const idParam = `${paramPrefix}_id`;
    // Cast the value for timestamp sorts so aggregate/derived date comparisons
    // are unambiguous (e.g. `:ks_v::timestamptz`). The VALUE is truncated to
    // milliseconds like the column: some endpoints send the boundary as exact
    // microsecond text (CAST(col AS TEXT)), others as a millisecond Date.
    const vRef = timestampSort
      ? `date_trunc('milliseconds', :${vParam}::timestamptz)`
      : detectedTs
        ? `date_trunc('milliseconds', CAST(:${vParam} AS ${detectedTs}))`
        : `:${vParam}`;
    const add = (sql: string, params: Record<string, unknown>) =>
      predicate === 'having'
        ? qb.andHaving(sql, params)
        : qb.andWhere(sql, params);

    if (decoded.v === null || decoded.v === undefined) {
      // Boundary row's sort value is NULL.
      //  NULLs after the values (DESC scan): only the remaining NULL rows, by id.
      //  NULLs before the values (ASC scan): the remaining NULL rows by id,
      //  then every non-NULL row.
      add(
        nullsAfter
          ? `(${sortExpr} IS NULL AND ${idDbColumn} ${op} :${idParam})`
          : `(${sortExpr} IS NOT NULL OR (${sortExpr} IS NULL AND ${idDbColumn} ${op} :${idParam}))`,
        { [idParam]: decoded.id },
      );
    } else {
      // Standard keyset tuple comparison:
      //   (sort <op> v) OR (sort = v AND id <op> boundaryId)
      // plus, when NULLs come after the values (DESC scan), every NULL row.
      add(
        `(${sortExpr} ${columnOp} ${vRef} OR (${sortExpr} = ${vRef} AND ${idDbColumn} ${op} :${idParam})${nullsAfter ? ` OR ${sortExpr} IS NULL` : ''})`,
        { [vParam]: cursorValueForSql(decoded.v), [idParam]: decoded.id },
      );
    }
  }

  return { sortColumn, requestedOrder, reversed: isPrev };
}

/* =============================================================================
 * OFFSET FALLBACK (for numbered "jump to page N")
 * Use .offset()/.limit() (NOT skip/take) because list queries use getRawMany()
 * with GROUP BY. Deep offsets are slow by nature — the UI should cap how deep
 * a user can jump (see SmartPagination on the frontend).
 * ===========================================================================*/
export function applyOffsetRaw(
  qb: SelectQueryBuilder<any>,
  page: number,
  limit: number,
) {
  const safePage = Math.max(1, Math.floor(page || 1));
  qb.offset((safePage - 1) * limit).limit(limit);
  return qb;
}

/* =============================================================================
 * finalizePage()
 * Call after getRawMany(). Handles the "+1 row" trick, reversal for backward
 * pages, and builds the opaque start/end cursors.
 *
 * IMPORTANT: fetch `limit + 1` rows so we can detect hasMore cheaply.
 * ===========================================================================*/
export interface FinalizeOptions<T> {
  rows: T[];
  limit: number;
  plan: KeysetPlan;
  idColumn: string; // API name, e.g. "maintenance_id"
  /** true if a cursor was supplied on this request (i.e. not the first page). */
  hadCursor: boolean;
}

export interface PageResult<T> {
  data: T[];
  startCursor: string | null;
  endCursor: string | null;
  hasNextPage: boolean;
  hasPrevPage: boolean;
}

export function finalizePage<T extends Record<string, any>>(
  opts: FinalizeOptions<T>,
): PageResult<T> {
  const { limit, plan, idColumn, hadCursor } = opts;
  let rows = [...opts.rows];

  // We asked for limit+1. The extra row tells us another page exists.
  const hasExtra = rows.length > limit;
  if (hasExtra) rows.pop();

  // Backward scan was done in reversed order → flip back to the user's order.
  if (plan.reversed) rows.reverse();

  const first = rows[0];
  const last = rows[rows.length - 1];

  const startCursor = first
    ? encodeCursor({ v: first[plan.sortColumn] ?? null, id: first[idColumn] })
    : null;
  const endCursor = last
    ? encodeCursor({ v: last[plan.sortColumn] ?? null, id: last[idColumn] })
    : null;

  // hasNext/hasPrev depend on scan direction:
  //  - forward: extra row => more ahead; a cursor means we came from a prev page
  //  - backward: extra row => more behind; there is always a "next" (where we came from)
  let hasNextPage: boolean;
  let hasPrevPage: boolean;
  if (plan.reversed) {
    hasNextPage = true; // we navigated back, so a forward page exists
    hasPrevPage = hasExtra; // extra row => still older rows behind
  } else {
    hasNextPage = hasExtra;
    hasPrevPage = hadCursor; // if we used a cursor to get here, a prev exists
  }

  return { data: rows, startCursor, endCursor, hasNextPage, hasPrevPage };
}

/* =============================================================================
 * buildListMeta()
 * Assembles the standard `meta` object every list endpoint returns. Keeping it
 * uniform is what makes the frontend simple and consistent.
 * ===========================================================================*/
export interface ListMetaInput<T> {
  page: PageResult<T>;
  limit: number;
  /** Total matching rows (cached — see getCachedCount). null if unknown. */
  total?: number | null;
  /** 1-based current page number (for the numbered UI). */
  currentPage?: number;
}

export function buildListMeta<T>(input: ListMetaInput<T>) {
  const { page, limit, total = null, currentPage = 1 } = input;
  const totalPages =
    total != null && limit > 0 ? Math.max(1, Math.ceil(total / limit)) : null;

  return {
    total,
    totalPages,
    currentPage,
    limit,
    count: page.data.length,
    hasNextPage: page.hasNextPage,
    hasPrevPage: page.hasPrevPage,
    // Opaque tokens — frontend stores & echoes these, never inspects them.
    startCursor: page.startCursor,
    endCursor: page.endCursor,
    nextCursor: page.hasNextPage ? page.endCursor : null,
    prevCursor: page.hasPrevPage ? page.startCursor : null,
  };
}

/* =============================================================================
 * getCachedCount()
 * COUNT(*) on a 2-crore table (with filters) is expensive and is needed for the
 * numbered UI (totalPages). Cache it in Redis keyed by the query signature.
 *
 * `redis` is your existing RedisService (must expose get/set). TTL in seconds.
 * `signature` should be the SAME filter/search signature you use for the row
 * cache key (reuse buildSerialsKey-style hashing) but WITHOUT cursor/limit,
 * since the count is identical across pages of the same filter set.
 * ===========================================================================*/
export async function getCachedCount(
  redis: {
    get: (k: string) => Promise<any>;
    set: (k: string, v: any, ttl: number) => Promise<any>;
  },
  cacheKey: string,
  countFn: () => Promise<number>,
  ttlSeconds = 5,
  knownTotal?: number | null,
): Promise<number> {
  // The client already knows the total for this filter set (it is navigating
  // pages) — skip COUNT(*) entirely. This is the single biggest win for page
  // changes on large tables. Pass `dto.knownTotal ?? dto.known_total` here.
  if (knownTotal !== undefined && knownTotal !== null) {
    const k = Number(knownTotal);
    if (!Number.isNaN(k)) return k;
  }
  try {
    const cached = await redis.get(cacheKey);
    if (cached !== null && cached !== undefined) {
      const n =
        typeof cached === 'string' ? parseInt(cached, 10) : Number(cached);
      if (!Number.isNaN(n)) return n;
    }
  } catch {
    /* cache read failure is non-fatal — fall through to DB */
  }

  const total = await countFn();

  try {
    await redis.set(cacheKey, String(total), ttlSeconds);
  } catch {
    /* cache write failure is non-fatal */
  }
  return total;
}
