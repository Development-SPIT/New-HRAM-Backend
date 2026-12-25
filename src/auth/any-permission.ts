import { SetMetadata } from '@nestjs/common';

/**
 * "Any of these permissions" for a route (OR).
 *
 * Complements @RequirePermission (a single action permission) for routes that
 * are reached from several UI actions, and for the "special permissions"
 * (Super Admin assigns them per role, e.g. complete_transfer) that the UI
 * already checks with hasSpecialPermission. Enforced by AnyPermissionGuard.
 * Access always follows the permissions assigned to the role, never a role name.
 */
export const REQUIRED_ANY_PERMISSION = 'required_any_permission';

export type PermissionRule =
  | { kind: 'action'; module: string; action: string; submodule?: string }
  | { kind: 'special'; submodule: string; attrKey: string };

/** A normal action permission (same meaning as @RequirePermission). */
export const actionRule = (module: string, action: string, submodule?: string): PermissionRule => ({
  kind: 'action',
  module,
  action,
  submodule,
});

/** A special permission (policy_attributes) of a submodule, matched by its attr_key. */
export const specialRule = (submodule: string, attrKey: string): PermissionRule => ({
  kind: 'special',
  submodule,
  attrKey,
});

export const RequireAnyPermission = (...rules: PermissionRule[]) =>
  SetMetadata<string, PermissionRule[]>(REQUIRED_ANY_PERMISSION, rules);
