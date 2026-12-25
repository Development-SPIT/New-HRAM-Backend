import { originCheckMiddleware } from './origin-check';

const run = (method: string, headers: Record<string, string>) => {
  const res: any = { status: jest.fn().mockReturnThis(), json: jest.fn() };
  const next = jest.fn();
  originCheckMiddleware()({ method, headers } as any, res, next);
  return next.mock.calls.length ? 'passed' : res.status.mock.calls[0][0];
};

describe('originCheckMiddleware', () => {
  const session = 'jwtToken=x';
  const saved = process.env.CORS_ORIGINS;
  beforeEach(() => (process.env.CORS_ORIGINS = 'https://hrms.example.com/'));
  afterAll(() => {
    if (saved === undefined) delete process.env.CORS_ORIGINS;
    else process.env.CORS_ORIGINS = saved;
  });

  it('refuses a change sent by another website with the visitor session', () => {
    for (const method of ['POST', 'PUT', 'PATCH', 'DELETE']) {
      expect(run(method, { origin: 'https://evil.example', cookie: session })).toBe(403);
    }
    expect(run('POST', { origin: 'null', cookie: session })).toBe(403);
  });

  it('lets our own website, reads, servers and signed-out calls through', () => {
    expect(run('POST', { origin: 'https://hrms.example.com', cookie: session })).toBe('passed');
    expect(run('GET', { origin: 'https://evil.example', cookie: session })).toBe('passed');
    expect(run('POST', { cookie: session })).toBe('passed');
    expect(run('POST', { origin: 'https://evil.example' })).toBe('passed');
  });
});
