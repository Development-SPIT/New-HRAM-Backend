import { jwtVerify } from 'jose';
import { signSocketTicket } from './socket-ticket';

const SECRET = 'unit-test-secret-unit-test-secret-1234';
const ID = {
  systemUserId: 70,
  tenantUserId: 7,
  organizationId: 5,
  sessionId: '11111111-1111-4111-8111-111111111111',
};

describe('signSocketTicket', () => {
  afterEach(() => delete process.env.SOCKET_TICKET_SECRET);

  it('signs a short-lived ticket with the caller identity', async () => {
    process.env.SOCKET_TICKET_SECRET = SECRET;
    const t = await signSocketTicket(ID);
    const { payload } = await jwtVerify(t!, new TextEncoder().encode(SECRET), {
      issuer: 'hrms',
      audience: 'bell-socket',
    });
    expect(payload).toMatchObject({ uid: 70, tid: 7, oid: 5, sid: ID.sessionId });
    expect(payload.exp! - payload.iat!).toBe(60);
  });

  it('issues nothing when the secret is missing or too short', async () => {
    expect(await signSocketTicket(ID)).toBeNull();
    process.env.SOCKET_TICKET_SECRET = 'short';
    expect(await signSocketTicket(ID)).toBeNull();
  });
});
