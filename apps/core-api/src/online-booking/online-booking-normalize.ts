import { createHash } from 'node:crypto';

export function normalizeEmail(email: string): string {
  return email.trim().toLowerCase();
}

/** Uppercase without spaces or hyphens (ADR-0041 §6.4). */
export function normalizePlate(plate: string): string {
  return plate.replace(/[\s-]+/g, '').toUpperCase();
}

/** Same key, same payload: the hash is over the fields that decide the outcome of a verify call. */
export function hashVerifyPayload(input: {
  requestId: string;
  code: string;
  slotStartAt: string;
}): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        input.requestId,
        input.code,
        new Date(input.slotStartAt).toISOString(),
      ]),
    )
    .digest('hex');
}
