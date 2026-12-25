import {
  ArgumentMetadata,
  Logger,
  PipeTransform,
  ValidationPipe,
} from '@nestjs/common';
import { safeErrorMessage } from '../errors/safe-error-message';

export type ValidationPipeMode = 'off' | 'log' | 'whitelist' | 'enforce';

export function resolveValidationPipeMode(
  env: NodeJS.ProcessEnv = process.env,
): ValidationPipeMode {
  const raw = (env.VALIDATION_PIPE_MODE ?? 'log').trim().toLowerCase();
  if (raw === 'log' || raw === 'whitelist' || raw === 'enforce' || raw === 'off') return raw;
  return 'log';
}

/**
 * Dry-run pipe for `VALIDATION_PIPE_MODE=log`.
 * Validates a shallow clone of incoming objects, logs which field names would
 * be stripped or rejected (never logs field values), and returns the original
 * input completely unchanged.
 */
export class LoggingValidationPipe implements PipeTransform {
  private readonly logger = new Logger('ValidationPipeLog');
  private readonly inner = new ValidationPipe({
    whitelist: true,
    transform: false,
  });

  async transform(value: unknown, metadata: ArgumentMetadata): Promise<unknown> {
    if (!metadata.metatype || metadata.type !== 'body') return value;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return value;

    const originalKeys = Object.keys(value as Record<string, unknown>);
    const clone = { ...(value as Record<string, unknown>) };

    try {
      const validated = await this.inner.transform(clone, metadata);
      if (validated && typeof validated === 'object' && !Array.isArray(validated)) {
        const kept = new Set(Object.keys(validated as Record<string, unknown>));
        const stripped = originalKeys.filter((k) => !kept.has(k));
        if (stripped.length > 0) {
          this.logger.warn(
            `DTO ${metadata.metatype.name}: would strip undecorated fields: ${stripped.join(', ')}`,
          );
        }
      }
    } catch (err: any) {
      const msg = err?.response?.message;
      const summary = Array.isArray(msg) ? msg.join('; ') : safeErrorMessage(err, 'validation failed');
      this.logger.warn(`DTO ${metadata.metatype.name}: would fail validation: ${summary}`);
    }

    return value;
  }
}

/**
 * Creates the global ValidationPipe controlled by VALIDATION_PIPE_MODE:
 *  - off: returns undefined (no global pipe)
 *  - log (default): logs would-be stripped/invalid fields without changing the request
 *  - whitelist: strips undecorated fields, no implicit conversion
 *  - enforce: rejects unknown fields with 400, no implicit conversion
 */
export function createGlobalValidationPipe(
  env: NodeJS.ProcessEnv = process.env,
): PipeTransform | undefined {
  const mode = resolveValidationPipeMode(env);
  if (mode === 'off') return undefined;
  if (mode === 'log') return new LoggingValidationPipe();
  if (mode === 'whitelist') {
    return new ValidationPipe({ whitelist: true, transform: false });
  }
  return new ValidationPipe({
    whitelist: true,
    forbidNonWhitelisted: true,
    transform: false,
  });
}
