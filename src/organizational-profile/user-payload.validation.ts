import { BadRequestException } from '@nestjs/common';

/**
 * Request-shape validation for the user-management endpoints
 * (insert-new-user, update-user-management-data, delete-user-management-data).
 * There is no global ValidationPipe, so malformed payloads used to fall through
 * to the DB and surface as HTTP 500 (or were silently accepted as 201).
 * Every failure here is an HTTP 400 listing all problems at once.
 */

const MAX_INT = 2147483647;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const PHONE_RE = /^\+?[0-9][0-9\s\-()]{5,19}$/;
const NAME_MAX = 100;

const isBlank = (v: any) =>
  v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

export function isValidId(v: any): boolean {
  if (typeof v === 'string' && !/^\d+$/.test(v.trim())) return false;
  if (typeof v !== 'string' && typeof v !== 'number') return false;
  const n = Number(v);
  return Number.isSafeInteger(n) && n > 0 && n <= MAX_INT;
}

function checkName(
  errors: string[],
  payload: any,
  key: string,
  required: boolean,
) {
  const v = payload[key];
  if (isBlank(v)) {
    if (required) errors.push(`${key} is required`);
    return;
  }
  if (typeof v !== 'string') {
    errors.push(`${key} must be a string`);
  } else if (v.trim().length > NAME_MAX) {
    errors.push(`${key} must be at most ${NAME_MAX} characters`);
  }
}

function checkOptionalId(errors: string[], payload: any, key: string) {
  const v = payload[key];
  if (v === undefined || v === null || v === '') return;
  if (!isValidId(v)) errors.push(`${key} must be a positive integer`);
}

function checkOptionalString(errors: string[], payload: any, key: string) {
  const v = payload[key];
  if (v === undefined || v === null) return;
  if (typeof v !== 'string' && typeof v !== 'number') {
    errors.push(`${key} must be a string`);
  }
}

export function validateUserPayload(
  payload: any,
  mode: 'create' | 'update',
): void {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new BadRequestException('Request body must be a JSON object');
  }
  const errors: string[] = [];
  const isCreate = mode === 'create';

  if (!isCreate && !isValidId(payload.userId)) {
    errors.push('userId must be a positive integer');
  }

  checkName(errors, payload, 'first_name', true);
  checkName(errors, payload, 'last_name', false);
  checkName(errors, payload, 'middle_name', false);

  const email = payload.users_business_email;
  if (isBlank(email)) {
    if (isCreate) errors.push('users_business_email is required');
  } else if (typeof email !== 'string' || !EMAIL_RE.test(email.trim())) {
    errors.push('users_business_email must be a valid email address');
  } else if (email.trim().length > 254) {
    errors.push('users_business_email is too long');
  }

  const phone = payload.phone_number;
  if (isBlank(phone)) {
    // optional: the create flow only checks duplicates when provided
  } else if (
    (typeof phone !== 'string' && typeof phone !== 'number') ||
    !PHONE_RE.test(String(phone).trim())
  ) {
    errors.push('phone_number must be a valid phone number');
  }

  if (payload.password !== undefined && payload.password !== null) {
    if (typeof payload.password !== 'string') {
      errors.push('password must be a string');
    }
  }
  if (isCreate && isBlank(payload.password) && payload.invite_user !== true) {
    errors.push('password is required unless the user is invited');
  }

  for (const key of [
    'role_id',
    'branch_id',
    'department_id',
    'designation_id',
  ]) {
    checkOptionalId(errors, payload, key);
  }

  if (payload.branch_access !== undefined && payload.branch_access !== null) {
    if (
      !Array.isArray(payload.branch_access) ||
      !payload.branch_access.every(isValidId)
    ) {
      errors.push('branch_access must be an array of positive integers');
    }
  }

  for (const key of [
    'emp_id',
    'street',
    'landmark',
    'city',
    'state',
    'country',
    'zip',
  ]) {
    checkOptionalString(errors, payload, key);
  }

  if (errors.length) {
    throw new BadRequestException(errors.join('; '));
  }
}

/** Returns the id as a number, or 400 when it is not a positive integer. */
export function requireId(value: any, name: string): number {
  if (!isValidId(value)) {
    throw new BadRequestException(`${name} must be a positive integer`);
  }
  return Number(value);
}

/** The names must be lists of text and the department a valid id (400 otherwise). */
export function validateDesignationPayload(body: any): void {
  const isTextList = (v: any) =>
    v === undefined ||
    (Array.isArray(v) && v.every((name) => typeof name === 'string'));
  if (!body || !isTextList(body.newDesignationNames) || !isTextList(body.existingDesignationNames)) {
    throw new BadRequestException('Designation names must be a list of text values');
  }
  if (!isBlank(body.departmentId)) requireId(body.departmentId, 'departmentId');
}

/** Normalises the delete body to a validated id list (400 on anything else). */
export function validateUserIds(body: any): number[] {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new BadRequestException('Request body must be a JSON object');
  }
  const raw = Array.isArray(body.userIds) ? body.userIds : [body.userIds];
  if (!raw.length || raw.some((id: any) => !isValidId(id))) {
    throw new BadRequestException(
      'userIds must be a non-empty array of positive integers',
    );
  }
  return raw.map(Number);
}
