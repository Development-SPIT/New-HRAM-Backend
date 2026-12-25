import axios from 'axios';
import { buildInternalHeaders } from 'src/auth/internal-hmac';
import { HRMS_PRODUCT_ID, isBillingReadyForHrms } from '../config/billing-product';

/**
 * Tells the Billing backend (which serves the live-notification socket) to close
 * the sockets of a session or an account right now, instead of waiting for the
 * socket's own time limit.
 *
 * Fire-and-forget on purpose:
 *   - it never throws and is never awaited, so logout can never fail or slow
 *     down because of it;
 *   - if Billing is down or not configured, nothing breaks — the socket still
 *     ends at its maximum lifetime and cannot reconnect without a new ticket.
 *
 * Uses the existing BILLING_API_URL and BILLING_INTERNAL_API_KEY settings.
 */
export interface SocketRevokeTarget {
  /** Close the sockets of this one session. */
  sessionId?: string | null;
  /** Close every socket of this account (public register user id). */
  systemUserId?: number | string | null;
  /** With systemUserId: keep the sockets of this session (e.g. "change my password"). */
  exceptSessionId?: string | null;
}

let warnedNotConfigured = false;

export function revokeSockets(target: SocketRevokeTarget): void {
  try {
    const base = (process.env.BILLING_API_URL ?? '').trim().replace(/\/+$/, '');
    const key = (process.env.BILLING_INTERNAL_API_KEY ?? '').trim();
    if (!base || !key) {
      if (!warnedNotConfigured) {
        warnedNotConfigured = true;
        console.warn(
          '[socket-revoke] BILLING_API_URL / BILLING_INTERNAL_API_KEY not set; sockets end at their time limit only.',
        );
      }
      return;
    }

    const sessionId = target.sessionId ? String(target.sessionId) : undefined;
    const uid = Number(target.systemUserId);
    // An older Billing would close the sockets of the Asset user with this id.
    const systemUserId =
      isBillingReadyForHrms() && Number.isInteger(uid) && uid > 0 ? uid : undefined;
    if (!sessionId && !systemUserId) return;

    const body: Record<string, unknown> = { productId: HRMS_PRODUCT_ID };
    if (sessionId) body.sessionId = sessionId;
    if (systemUserId) body.systemUserId = systemUserId;
    if (systemUserId && target.exceptSessionId) {
      body.exceptSessionId = String(target.exceptSessionId);
    }

    void axios
      .post(`${base}/internal/socket/disconnect`, body, {
        headers: buildInternalHeaders('POST', '/internal/socket/disconnect', body),
        timeout: 3000,
      })
      .catch((err) => {
        console.warn('[socket-revoke] request failed:', err?.message ?? err);
      });
  } catch (err) {
    console.warn('[socket-revoke] skipped:', (err as Error)?.message ?? err);
  }
}
