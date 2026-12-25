import { hideSecrets } from './hide-secrets';

describe('hideSecrets', () => {
  it('removes secrets at every level and keeps the rest', () => {
    const body = {
      data: [{ user_id: 1, password: 'hash', userLogin: { otp: '123456', refreshToken: 't' } }],
      passwordSet: false,
      otp_required: true,
      created_at: new Date(0),
    };
    expect(JSON.parse(JSON.stringify(body, hideSecrets))).toEqual({
      data: [{ user_id: 1, userLogin: {} }],
      passwordSet: false,
      otp_required: true,
      created_at: '1970-01-01T00:00:00.000Z',
    });
  });
});
