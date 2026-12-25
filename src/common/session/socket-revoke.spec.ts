import axios from 'axios';
import { revokeSockets } from './socket-revoke';

jest.mock('axios');
const post = axios.post as unknown as jest.Mock;
const SID = '11111111-1111-4111-8111-111111111111';
const SID2 = '22222222-2222-4222-8222-222222222222';

describe('revokeSockets', () => {
  beforeEach(() => {
    process.env.BILLING_API_URL = 'http://billing.test/';
    process.env.BILLING_INTERNAL_API_KEY = 'k';
    process.env.BILLING_HRMS_ENABLED = 'true';
    post.mockReset().mockResolvedValue({});
    jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => jest.restoreAllMocks());

  it('posts a session to the internal route with the internal key', () => {
    revokeSockets({ sessionId: SID });
    expect(post).toHaveBeenCalledWith(
      'http://billing.test/internal/socket/disconnect',
      { productId: 2, sessionId: SID },
      expect.objectContaining({
        headers: expect.objectContaining({ 'X-API-KEY': 'k' }),
        timeout: 3000,
      }),
    );
  });

  it('posts an account and the session to keep', () => {
    revokeSockets({ systemUserId: 70, exceptSessionId: SID2 });
    expect(post.mock.calls[0][1]).toEqual({ productId: 2, systemUserId: 70, exceptSessionId: SID2 });
  });

  it('does not send an account id while Billing cannot tell HRMS and Asset apart', () => {
    delete process.env.BILLING_HRMS_ENABLED;
    revokeSockets({ systemUserId: 70 });
    expect(post).not.toHaveBeenCalled();
    revokeSockets({ sessionId: SID, systemUserId: 70 });
    expect(post.mock.calls[0][1]).toEqual({ productId: 2, sessionId: SID });
  });

  it('sends nothing without a usable target', () => {
    revokeSockets({});
    revokeSockets({ systemUserId: 'abc' });
    expect(post).not.toHaveBeenCalled();
  });

  it('never throws: Billing down or not configured', async () => {
    post.mockRejectedValue(new Error('down'));
    expect(() => revokeSockets({ sessionId: SID })).not.toThrow();
    await new Promise((r) => setImmediate(r));
    delete process.env.BILLING_INTERNAL_API_KEY;
    expect(() => revokeSockets({ sessionId: SID })).not.toThrow();
  });
});
