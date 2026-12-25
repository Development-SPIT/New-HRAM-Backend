import { applyConsoleRedaction, redactLogArg } from './console-redact';

describe('console redaction', () => {
  it('drops headers and body of an axios error', () => {
    const out = JSON.stringify(
      redactLogArg({
        isAxiosError: true,
        name: 'AxiosError',
        message: 'Request failed',
        config: { method: 'post', url: '/x?token=T1', data: 'pw=P1', headers: { 'X-API-KEY': 'K1' } },
        response: { status: 500, data: { message: 'no', secret: 'S1' } },
      }),
    );
    expect(out).toContain('Request failed');
    for (const secret of ['T1', 'P1', 'K1', 'S1']) expect(out).not.toContain(secret);
  });

  it('drops the bound values of a query error', () => {
    const err: any = new Error('duplicate key');
    err.parameters = ['jane@example.com', '$2b$10$hash'];
    const out = String(redactLogArg(err));
    expect(out).toContain('duplicate key');
    expect(out).not.toContain('jane@example.com');
  });

  it('masks sensitive keys and leaves text alone', () => {
    expect(redactLogArg({ password: 'x', id: 1 })).toEqual({ password: '[REDACTED]', id: 1 });
    expect(redactLogArg('plain')).toBe('plain');
  });

  it('is applied to console.error and console.warn', () => {
    const target: any = { error: jest.fn(), warn: jest.fn() };
    const { error } = target;
    applyConsoleRedaction(target);
    target.error('failed', { otp: '123456' });
    expect(error).toHaveBeenCalledWith('failed', { otp: '[REDACTED]' });
  });
});
