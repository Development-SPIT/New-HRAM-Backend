import {
  ArgumentMetadata,
  BadRequestException,
  PipeTransform,
} from '@nestjs/common';

/** Body fields a user types as a name or title. */
const TITLE_KEY = /(name|title|subject|label|category|designation|department)$/i;
/** Values that point at something already stored, so must stay as sent. */
const KEEP_AS_SENT = /^(original|old)|file_?name$/i;
/** Fields that may not be saved as blank; optional name parts just become ''. */
const MUST_NOT_BE_BLANK = /(name|title)$/i;
const OPTIONAL_NAME = /(middle|last|display)/i;

const isTitleKey = (key: string) =>
  TITLE_KEY.test(key) && !KEEP_AS_SENT.test(key);

const isPlainObject = (value: unknown): value is Record<string, unknown> => {
  if (!value || typeof value !== 'object') return false;
  const proto = Object.getPrototypeOf(value);
  // multipart bodies have no prototype
  return proto === Object.prototype || proto === null;
};

const asLabel = (key: string) => {
  const words = key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/_+/g, ' ')
    .trim()
    .toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** Trims in place, so handlers reading `req.body` see the same values. */
function trimNested(value: unknown, depth: number): void {
  if (depth > 6) return;
  if (Array.isArray(value)) {
    value.forEach((item) => trimNested(item, depth + 1));
    return;
  }
  if (!isPlainObject(value)) return;
  for (const [key, child] of Object.entries(value)) {
    if (typeof child !== 'string') trimNested(child, depth + 1);
    else if (isTitleKey(key)) value[key] = child.trim();
  }
}

/**
 * Removes leading and trailing spaces from names and titles in every request
 * body, so forms cannot store "  Pune " beside "Pune".
 */
export class TrimTitlesPipe implements PipeTransform {
  transform(value: unknown, metadata: ArgumentMetadata): unknown {
    if (metadata.type !== 'body') return value;

    // @Body('name') hands over the field on its own
    if (typeof value === 'string') {
      if (!metadata.data || !isTitleKey(metadata.data)) return value;
      this.rejectBlank(metadata.data, value);
      return value.trim();
    }

    if (isPlainObject(value)) {
      for (const [key, child] of Object.entries(value)) {
        if (typeof child === 'string' && isTitleKey(key)) {
          this.rejectBlank(key, child);
        }
      }
    }
    trimNested(value, 0);
    return value;
  }

  /** Spaces only would otherwise be saved as an empty name. */
  private rejectBlank(key: string, raw: string): void {
    if (
      raw.length > 0 &&
      raw.trim() === '' &&
      MUST_NOT_BE_BLANK.test(key) &&
      !OPTIONAL_NAME.test(key)
    ) {
      throw new BadRequestException({
        statusCode: 400,
        message: `${asLabel(key)} cannot be blank.`,
      });
    }
  }
}
