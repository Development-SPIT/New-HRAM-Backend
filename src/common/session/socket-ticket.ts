import { SignJWT } from 'jose';

/**
 * Short-lived "ticket" that lets the browser open the live-notification socket.
 *
 * The socket is served by the Billing backend, which cannot read HRMS's login
 * cookies (different app, different cookie prefix, different database). So the
 * signed-in user asks HRMS for a ticket and shows it to Billing when the socket
 * connects. Billing checks the signature and takes the user, organisation and
 * session from the ticket — never from what the client says.
 *
 * Signed with SOCKET_TICKET_SECRET (the same value must be set in both apps).
 * Fails closed: no secret, or a secret shorter than 32 characters, means no ticket.
 */
// Its own issuer: Asset and HRMS ids overlap, so Billing must tell them apart.
export const SOCKET_TICKET_ISSUER = 'hrms';
export const SOCKET_TICKET_AUDIENCE = 'bell-socket';
export const SOCKET_TICKET_TTL_SEC = 60;

export interface SocketTicketIdentity {
  /** public.register_user_login id (account). */
  systemUserId: number;
  /** Tenant users.user_id — the id notifications are addressed to. */
  tenantUserId: number;
  /** HRMS organisation id. */
  organizationId: number;
  /** sessions.session_id this ticket belongs to. */
  sessionId: string;
}

export async function signSocketTicket(
  identity: SocketTicketIdentity,
): Promise<string | null> {
  const secret = (process.env.SOCKET_TICKET_SECRET ?? '').trim();
  if (secret.length < 32) return null;

  return new SignJWT({
    uid: identity.systemUserId,
    tid: identity.tenantUserId,
    oid: identity.organizationId,
    sid: identity.sessionId,
  })
    .setProtectedHeader({ alg: 'HS256' })
    .setIssuer(SOCKET_TICKET_ISSUER)
    .setAudience(SOCKET_TICKET_AUDIENCE)
    .setIssuedAt()
    .setExpirationTime(`${SOCKET_TICKET_TTL_SEC}s`)
    .sign(new TextEncoder().encode(secret));
}
