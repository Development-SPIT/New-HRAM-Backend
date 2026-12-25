// ======================
// Build List Cache Key
// ======================

import { ListViewDto } from 'src/common/listviewDTO/list-view.dto';

export function buildListCacheKey({
  prefix,
  dto,
  schema,
  login_user_id,
  branchIds,
}: {
  prefix: string;
  dto?: ListViewDto;
  schema: any;
  login_user_id: any,
  // Branch access (from the branch_access cookie). It scopes the result, so it
  // must be part of the key — otherwise a changed/switched branch scope is
  // served the previous scope's cached rows for the TTL.
  branchIds?: number[];
  // role_id?: any
}): string {

  // console.log("CACHE KEY",`${prefix}:${schema}:${login_user_id ?? 'anonymous'}`)

  return `${prefix}:${schema}:${login_user_id ?? 'anonymous'}:${JSON.stringify({
    search: dto?.search ?? [],
    filters: dto?.filters ?? [],
    sort: dto?.sort ?? [],
    limit: dto?.pagination?.limit ?? (dto as any)?.pageLimit ?? 10,

    // Keyset Pagination
    cursor: dto?.cursor ?? null,
    direction: dto?.direction ?? 'next',

    // Offset Pagination
    // The services also read the page from dto.pagination.page.
    page: dto?.page ?? dto?.pagination?.page ?? null,

    branches: branchIds?.length ? [...branchIds].sort((a, b) => a - b) : [],

    // Last Page Mode
    isLastPageMode: Boolean(dto?.isLastPageMode || (dto as any)?.jumpToLast),
  })}`;
}

