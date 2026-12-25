/**
 * Canonical dropdown cache entity names.
 *
 * Use these constants (never raw strings) when calling
 * DropdownCacheService.getOrSet(...) / .invalidate(...) so that the caching
 * side and the invalidation side always agree on the same key namespace.
 */
export const DROPDOWN = {
  BRANCH: 'branch',
  DEPARTMENT: 'department',
  DESIGNATION: 'designation',
  USER: 'user',
  ROLE: 'role',
} as const;

export type DropdownEntity = (typeof DROPDOWN)[keyof typeof DROPDOWN];
