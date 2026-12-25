import {
  BadRequestException,
  HttpException,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { GENERIC_ERROR_MESSAGE, safeErrorMessage } from './safe-error-message';

beforeAll(() => {
  jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
});

describe('safeErrorMessage', () => {
  it('keeps deliberate HttpException messages', () => {
    expect(safeErrorMessage(new BadRequestException('Stock quantity must be a positive whole number.'))).toBe(
      'Stock quantity must be a positive whole number.',
    );
    expect(safeErrorMessage(new HttpException('Asset is already assigned', 409))).toBe('Asset is already assigned');
  });

  it('joins validation message arrays', () => {
    const e = new BadRequestException({ message: ['name must not be empty', 'qty must be a number'] });
    expect(safeErrorMessage(e)).toBe('name must not be empty; qty must be a number');
  });

  it('keeps deliberate plain Error messages from our own code', () => {
    expect(safeErrorMessage(new Error('Serial number is required'), 'Failed')).toBe('Serial number is required');
  });

  it('uses the fallback when there is no message', () => {
    expect(safeErrorMessage(new Error(''), 'Failed to save')).toBe('Failed to save');
    expect(safeErrorMessage(undefined)).toBe(GENERIC_ERROR_MESSAGE);
    expect(safeErrorMessage(null, 'Failed')).toBe('Failed');
  });

  it('hides a duplicate key error and gives a friendly line (pg 23505)', () => {
    const e: any = new Error('duplicate key value violates unique constraint "uq_stock_serial"');
    e.name = 'QueryFailedError';
    e.code = '23505';
    e.driverError = { code: '23505', severity: 'ERROR' };
    expect(safeErrorMessage(e, 'Failed')).toBe('This record already exists.');
  });

  it('hides a missing relation error (pg 42P01) and uses the fallback', () => {
    const e: any = new Error('relation "org_acme.stocks" does not exist');
    e.code = '42P01';
    e.severity = 'ERROR';
    e.routine = 'parserOpenTable';
    const out = safeErrorMessage(e, 'Failed to load');
    expect(out).toBe('Failed to load');
    expect(out).not.toMatch(/org_acme|relation/);
  });

  it('hides sensitive text even when it is wrapped in an HttpException', () => {
    const wrapped = new BadRequestException('column "cost_center_id" of relation "org_acme.assets" does not exist');
    expect(safeErrorMessage(wrapped, 'Failed')).toBe('Failed');
    const wrapped2 = new InternalServerErrorException('duplicate key value violates unique constraint "x"');
    expect(safeErrorMessage(wrapped2, 'Failed')).toBe('Failed');
  });

  it.each([
    'connect ECONNREFUSED 127.0.0.1:5432',
    'Request failed with status code 500',
    'password authentication failed for user "postgres"',
    'select * from org_acme.assets where id = 1',
    'Error: boom at Object.<anonymous> (C:\\app\\src\\a.ts:10:5)',
    '/home/app/src/assets/assets.service.ts failed',
    'jwt malformed',
  ])('hides internal text: %s', (text) => {
    expect(safeErrorMessage(new Error(text), 'Failed')).toBe('Failed');
  });

  it('hides axios errors', () => {
    const e: any = new Error('Request failed with status code 401');
    e.isAxiosError = true;
    expect(safeErrorMessage(e, 'Billing service unavailable')).toBe('Billing service unavailable');
  });

  it('accepts a thrown string', () => {
    expect(safeErrorMessage('Quota exceeded')).toBe('Quota exceeded');
  });

  it('cuts very long messages', () => {
    const out = safeErrorMessage(new Error('x'.repeat(500)));
    expect(out.length).toBeLessThanOrEqual(303);
  });

  it('never throws', () => {
    const weird: any = { get message() { throw new Error('boom'); } };
    expect(safeErrorMessage(weird, 'Failed')).toBe('Failed');
  });
});
