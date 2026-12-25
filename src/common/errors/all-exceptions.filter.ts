import {
  ArgumentsHost,
  BadRequestException,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
  PayloadTooLargeException,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { MulterError } from 'multer';
import {
  GENERIC_ERROR_MESSAGE,
  safeErrorMessage,
} from './safe-error-message';

const STRIPPED_KEYS = new Set([
  'stack',
  'detail',
  'query',
  'parameters',
  'driverError',
]);

/**
 * Turns an upload error into a 4xx answer. Nest 10 compares multer's message
 * texts, and multer changed and added some, so those errors would become a 500.
 */
function fromUploadError(exception: unknown): unknown {
  if (!(exception instanceof MulterError)) return exception;
  // Newer than the codes in @types/multer.
  const code: string = exception.code;
  if (code === 'LIMIT_FILE_SIZE') {
    return new PayloadTooLargeException(exception.message);
  }
  return new BadRequestException(
    code === 'LIMIT_UNEXPECTED_FILE' ? 'Unexpected field' : exception.message,
  );
}

/**
 * Global catch-all exception filter.
 *
 * Ensures no unhandled error (database, driver, network, stack trace, schema
 * name, or file path) leaks to HTTP clients, even if a controller/service
 * forgets to call safeErrorMessage().
 *
 * - For HttpException with an object body, preserves all original non-internal
 *   fields (additive) while sanitizing `message` (including string arrays).
 * - For unhandled errors, returns 500 with GENERIC_ERROR_MESSAGE and logs
 *   details server-side only (no cookies, headers, or request bodies).
 * - Leaves non-HTTP contexts and already-sent responses untouched.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(error: unknown, host: ArgumentsHost): void {
    if (host.getType() !== 'http') {
      throw error;
    }

    const exception = fromUploadError(error);

    const ctx = host.switchToHttp();
    const response = ctx.getResponse<Response>();
    const request = ctx.getRequest<Request>();

    if (response.headersSent) {
      this.logger.warn(
        `Response already sent for ${request?.method} ${String(request?.originalUrl || request?.url || '').split('?')[0]}`,
      );
      return;
    }

    const isHttp = exception instanceof HttpException;
    const status = isHttp
      ? exception.getStatus()
      : HttpStatus.INTERNAL_SERVER_ERROR;

    if (status >= 500) {
      const route = String(request?.originalUrl || request?.url || '').split('?')[0];
      const errMsg =
        exception instanceof Error ? exception.message : String(exception);
      this.logger.error(
        `[${status}] ${request?.method || 'UNKNOWN'} ${route} - ${errMsg}`,
        exception instanceof Error ? exception.stack : undefined,
      );
    }

    let body: Record<string, unknown>;

    if (isHttp) {
      const raw = exception.getResponse();
      if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
        const out: Record<string, unknown> = {};
        for (const [key, value] of Object.entries(raw as Record<string, unknown>)) {
          if (STRIPPED_KEYS.has(key)) continue;
          out[key] = value;
        }
        if (Array.isArray(out.message)) {
          out.message = out.message.map((item) =>
            safeErrorMessage(item, GENERIC_ERROR_MESSAGE),
          );
        } else {
          out.message = safeErrorMessage(exception, GENERIC_ERROR_MESSAGE);
        }
        body = { statusCode: status, ...out };
      } else {
        body = {
          statusCode: status,
          message: safeErrorMessage(exception, GENERIC_ERROR_MESSAGE),
        };
      }
    } else {
      body = {
        statusCode: status,
        message: safeErrorMessage(exception, GENERIC_ERROR_MESSAGE),
      };
    }

    response.status(status).json(body);
  }
}
