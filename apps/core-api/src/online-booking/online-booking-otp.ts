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

/** Fixed code accepted in addition to the mailed one while ONLINE_BOOKING_DEMO_OTP_ENABLED is on (demos only). */
export const DEMO_OTP_CODE = '000000';

/** Never in production: env validation refuses the flag there, and this check refuses it again at runtime. */
export function isDemoOtpEnabled(
  env: NodeJS.ProcessEnv = process.env,
): boolean {
  return (
    env.ONLINE_BOOKING_DEMO_OTP_ENABLED === 'true' &&
    env.NODE_ENV !== 'production'
  );
}

export type OnlineBookingOtpMessage = {
  tenantId: string;
  siteId: string;
  requestId: string;
  email: string;
  code: string;
  locale: string;
  /** 0 (default) is the first mail; each resend (AUT-2331) gets the next number and its own outbox row. */
  sequence?: number;
};

/** Hands the code to the customer. Bound to the notification outbox in the module; tests substitute a capturing one. */
export abstract class OnlineBookingOtpDelivery {
  abstract deliver(message: OnlineBookingOtpMessage): Promise<void>;
}
