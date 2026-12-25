import { BadRequestException } from '@nestjs/common';

const MAX_ID = 2147483647; // notification_id is a 4-byte integer

const toId = (value: unknown): number | null => {
  const id =
    typeof value === 'number'
      ? value
      : typeof value === 'string' && /^\d+$/.test(value)
        ? Number(value)
        : NaN;
  return Number.isInteger(id) && id > 0 && id <= MAX_ID ? id : null;
};

/**
 * NA-3903: mark-read must say which notifications. A missing, empty or bad
 * `ids` used to mark every unread notification of the user.
 */
export function parseMarkReadIds(ids: unknown): number | number[] {
  const list = Array.isArray(ids) ? ids : [ids];
  const parsed = list.map(toId);
  if (!parsed.length || parsed.includes(null)) {
    throw new BadRequestException(
      'ids must be a notification id or a non-empty list of notification ids',
    );
  }
  return Array.isArray(ids) ? parsed : parsed[0];
}
