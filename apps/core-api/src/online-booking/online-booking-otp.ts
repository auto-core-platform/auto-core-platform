import { createHmac, randomInt, timingSafeEqual } from 'node:crypto';
import { deriveOnlineBookingKey } from './online-booking-secrets.js';

/** Six digits from a CSPRNG (ADR-0041 §4.2). */
export function generateOtpCode(): string {
  return randomInt(0, 1_000_000).toString().padStart(6, '0');
}

/** The code is stored only as a keyed hash, bound to its request. */
export function hashOtpCode(requestId: string, code: string): string {
  return createHmac('sha256', deriveOnlineBookingKey('otp'))
    .update(`${requestId}:${code}`)
    .digest('hex');
}

export function otpMatches(
  requestId: string,
  code: string,
  storedHash: string,
): boolean {
  const expected = Buffer.from(hashOtpCode(requestId, code), 'utf8');
  const actual = Buffer.from(storedHash, 'utf8');
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export type OnlineBookingOtpMessage = {
  tenantId: string;
  siteId: string;
  requestId: string;
  email: string;
  code: string;
  locale: string;
};

/**
 * Hands the code to the customer. The email template and the outbox row belong to the mail ticket (N1-5), which
 * binds this port to the notification outbox. Until then the module binds a delivery that sends nothing.
 */
export abstract class OnlineBookingOtpDelivery {
  abstract deliver(message: OnlineBookingOtpMessage): Promise<void>;
}

export class NoopOnlineBookingOtpDelivery extends OnlineBookingOtpDelivery {
  deliver(): Promise<void> {
    return Promise.resolve();
  }
}
