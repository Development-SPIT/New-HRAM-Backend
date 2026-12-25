import { HttpException, HttpStatus } from '@nestjs/common';

export const ROLE_NAME_MAX_LENGTH = 50;

/**
 * Role name rules (NA-3570, NA-3571): trimmed, 1 to 50 characters, no digits 0-9.
 * Returns the trimmed name. Throws a 400 with a user-facing message otherwise.
 */
export function validateRoleName(raw: unknown): string {
  const name = typeof raw === 'string' ? raw.trim() : '';
  if (!name) {
    throw new HttpException({ status: HttpStatus.BAD_REQUEST, message: 'Role name is required' }, HttpStatus.BAD_REQUEST);
  }
  if (name.length > ROLE_NAME_MAX_LENGTH) {
    throw new HttpException(
      { status: HttpStatus.BAD_REQUEST, message: `Role name can be at most ${ROLE_NAME_MAX_LENGTH} characters` },
      HttpStatus.BAD_REQUEST,
    );
  }
  if (/[0-9]/.test(name)) {
    throw new HttpException(
      { status: HttpStatus.BAD_REQUEST, message: 'Role name cannot contain numbers' },
      HttpStatus.BAD_REQUEST,
    );
  }
  return name;
}
