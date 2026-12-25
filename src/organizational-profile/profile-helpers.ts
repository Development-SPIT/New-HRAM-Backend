import { BadRequestException, ForbiddenException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import {
  isValidOrgId,
  saveTenantBuffer,
} from 'src/common/upload/tenant-uploads';

// Small helpers shared by the organization profile services.

const USER_PROFILE_IMAGE_MAX_BYTES = 5 * 1024 * 1024;

export function sanitizeValue(value: any, type: 'string' | 'number' | 'boolean') {
  if (value === undefined) return undefined; // do not update
  if (value === null) return null; // set null
  if (type === 'string') return value.toString();
  if (type === 'number') {
    const n = Number(value);
    return isNaN(n) ? null : n; // convert "" to null
  }
  if (type === 'boolean') return value ? 1 : 0;
  return value;
}

export function sanitizeValue2(value: any, type: 'string' | 'number' | 'boolean') {
  if (value === undefined) return undefined; // do not touch
  if (value === null) return null;

  if (type === 'string') {
    const str = value.toString().trim();
    return str === '' ? null : str;
  }

  if (type === 'number') {
    const n = Number(value);
    // convert empty, NaN, 0 (invalid foreign key) → null
    return isNaN(n) || n <= 0 ? null : n;
  }

  if (type === 'boolean') {
    return value ? 1 : 0;
  }

  return value;
}

// ======================
// BRANCH SCOPE HELPERS
// Empty branchIds = org-wide (product rule: empty branch_access means all
// branches), so every helper below is a no-op in that case.
// ======================

/** Stable cache-key fragment for a branch scope ("all" when unscoped). */
export function branchScopeKey(branchIds: number[] = []): string {
  return branchIds?.length
    ? [...branchIds]
        .map(Number)
        .sort((a, b) => a - b)
        .join('-')
    : 'all';
}

/** Branch-ids as plain integers, safe to inline in raw SQL. */
export function scopeIntegers(branchIds: number[] = []): number[] {
  return (branchIds || []).map(Number).filter((n) => Number.isInteger(n));
}

export function sanitize(value: any) {
  return value === '' || value === undefined ? null : value;
}

/**
 * Save a base64 profile image into the caller's own organization folder.
 * The kind is decided from the real bytes (not from the client's type), a
 * script SVG is refused, and the size is capped.
 */
export async function saveUserProfileImageBase64(
  base64: string,
  verifiedOrgId: unknown,
): Promise<string> {
  if (!isValidOrgId(verifiedOrgId)) {
    throw new ForbiddenException(
      'Your organization could not be verified for this upload.',
    );
  }
  const clean = String(base64 ?? '').replace(/^data:[^;]+;base64,/, '');
  if (clean.length > USER_PROFILE_IMAGE_MAX_BYTES * 1.4) {
    throw new BadRequestException('Profile image is too large.');
  }
  const saved = await saveTenantBuffer(Buffer.from(clean, 'base64'), {
    orgId: verifiedOrgId as number,
    prefix: 'user',
    allowedExtensions: ['png', 'jpg', 'webp', 'gif', 'svg'],
    maxBytes: USER_PROFILE_IMAGE_MAX_BYTES,
  });
  return saved.storedPath;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = await bcrypt.genSalt(12);
  return bcrypt.hash(password, salt);
}
