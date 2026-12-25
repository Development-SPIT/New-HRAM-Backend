import {
  ArgumentsHost,
  BadRequestException,
  ForbiddenException,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import { ErrorCode, MulterError } from 'multer';
import { AllExceptionsFilter } from './all-exceptions.filter';
import { GENERIC_ERROR_MESSAGE } from './safe-error-message';

function makeHost(overrides?: { type?: string; headersSent?: boolean }) {
  const json = jest.fn();
  const status = jest.fn().mockReturnValue({ json });
  const response = {
    headersSent: overrides?.headersSent ?? false,
    status,
  };
  const request = { method: 'GET', originalUrl: '/test/path?token=secret' };
  const host = {
    getType: () => overrides?.type ?? 'http',
    switchToHttp: () => ({
      getResponse: () => response,
      getRequest: () => request,
    }),
  } as unknown as ArgumentsHost;
  return { host, status, json };
}

describe('AllExceptionsFilter', () => {
  const filter = new AllExceptionsFilter();

  it.each([
    ['LIMIT_FILE_SIZE', 413, 'File too large'],
    ['LIMIT_UNEXPECTED_FILE', 400, 'Unexpected field'],
    ['LIMIT_FIELD_NESTING', 400, 'Field name nesting too deep'],
  ])('answers the upload error %s with %i', (code, expected, message) => {
    const { host, status, json } = makeHost();
    filter.catch(new MulterError(code as ErrorCode, 'logo'), host);
    expect(status).toHaveBeenCalledWith(expected);
    expect(json).toHaveBeenCalledWith(expect.objectContaining({ message }));
  });

  it('hides SQL/schema details from unhandled errors and returns 500', () => {
    const { host, status, json } = makeHost();
    filter.catch(new Error('SELECT * FROM org_demo.users failed at /src/app.ts:10:2'), host);
    expect(status).toHaveBeenCalledWith(500);
    expect(json).toHaveBeenCalledWith({
      statusCode: 500,
      message: GENERIC_ERROR_MESSAGE,
    });
  });

  it('preserves HttpException status and safe message', () => {
    const { host, status, json } = makeHost();
    filter.catch(new ForbiddenException('You do not have permission'), host);
    expect(status).toHaveBeenCalledWith(403);
    expect(json).toHaveBeenCalledWith({
      statusCode: 403,
      message: 'You do not have permission',
      error: 'Forbidden',
    });
  });

  it('preserves BadRequestException array messages while sanitizing each item', () => {
    const { host, status, json } = makeHost();
    filter.catch(
      new BadRequestException([
        'Name is required',
        'SELECT * FROM org_secret.users',
      ]),
      host,
    );
    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith({
      statusCode: 400,
      message: ['Name is required', GENERIC_ERROR_MESSAGE],
      error: 'Bad Request',
    });
  });

  it('preserves custom fields on HttpException while sanitizing message and stripping internals', () => {
    const { host, status, json } = makeHost();
    filter.catch(
      new HttpException(
        {
          status: false,
          field: 'email',
          errorCode: 'DUP_EMAIL',
          errors: [{ field: 'email' }],
          stack: 'should-be-removed',
          query: 'SELECT 1',
          message: 'duplicate key value violates unique constraint "users_pkey"',
        },
        HttpStatus.BAD_REQUEST,
      ),
      host,
    );
    expect(status).toHaveBeenCalledWith(400);
    expect(json).toHaveBeenCalledWith({
      statusCode: 400,
      status: false,
      field: 'email',
      errorCode: 'DUP_EMAIL',
      errors: [{ field: 'email' }],
      message: GENERIC_ERROR_MESSAGE,
    });
  });

  it('does nothing if response headers were already sent', () => {
    const { host, status, json } = makeHost({ headersSent: true });
    filter.catch(new Error('stream error'), host);
    expect(status).not.toHaveBeenCalled();
    expect(json).not.toHaveBeenCalled();
  });

  it('rethrows for non-HTTP contexts', () => {
    const { host } = makeHost({ type: 'ws' });
    const err = new Error('ws error');
    expect(() => filter.catch(err, host)).toThrow(err);
  });
});
