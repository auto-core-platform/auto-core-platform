import { createHmac } from 'node:crypto';
import { readScopeContextHmacSecrets } from '../auth/scope-context/scope-context-secret.js';

/** Purpose-bound key derived from the platform HMAC secret, so ALTCHA and OTP hashes never share a key. */
export function deriveOnlineBookingKey(
  purpose: 'altcha' | 'otp' | 'recipient',
): Buffer {
  return createHmac('sha256', readScopeContextHmacSecrets().current)
    .update(`online-booking-${purpose}-v1`)
    .digest();
}
