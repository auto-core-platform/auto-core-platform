import {
  createHash,
  createHmac,
  randomBytes,
  randomInt,
  timingSafeEqual,
} from 'node:crypto';
import { ALTCHA_VALIDITY_MS } from './online-booking.constants.js';
import { deriveOnlineBookingKey } from './online-booking-secrets.js';

/** Proof-of-work work factor. About one second on a mid-range phone; ADR-0041 §4.1 allows tuning. */
export const ALTCHA_MAX_NUMBER = 50_000;

export type AltchaChallenge = {
  algorithm: 'SHA-256';
  challenge: string;
  maxnumber: number;
  salt: string;
  signature: string;
};

export type AltchaSolution = {
  algorithm: string;
  challenge: string;
  number: number;
  salt: string;
  signature: string;
};

function sha256Hex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function sign(challenge: string): string {
  return createHmac('sha256', deriveOnlineBookingKey('altcha'))
    .update(challenge)
    .digest('hex');
}

function safeEqualHex(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

/** A fresh HMAC-signed challenge. It carries its own expiry in the salt, so no row is written to hand it out. */
export function createAltchaChallenge(now: Date): AltchaChallenge {
  const expiresAt = Math.floor((now.getTime() + ALTCHA_VALIDITY_MS) / 1000);
  const salt = `${randomBytes(12).toString('hex')}?expires=${expiresAt}`;
  const number = randomInt(0, ALTCHA_MAX_NUMBER + 1);
  const challenge = sha256Hex(`${salt}${number}`);
  return {
    algorithm: 'SHA-256',
    challenge,
    maxnumber: ALTCHA_MAX_NUMBER,
    salt,
    signature: sign(challenge),
  };
}

/** Decodes the base64 JSON payload the ALTCHA widget sends. Null when it is not shaped like a solution. */
export function parseAltchaPayload(payload: string): AltchaSolution | null {
  try {
    const parsed: unknown = JSON.parse(
      Buffer.from(payload, 'base64').toString('utf8'),
    );
    if (typeof parsed !== 'object' || parsed === null) {
      return null;
    }
    const candidate = parsed as Record<string, unknown>;
    if (
      typeof candidate.algorithm !== 'string' ||
      typeof candidate.challenge !== 'string' ||
      typeof candidate.number !== 'number' ||
      typeof candidate.salt !== 'string' ||
      typeof candidate.signature !== 'string'
    ) {
      return null;
    }
    return {
      algorithm: candidate.algorithm,
      challenge: candidate.challenge,
      number: candidate.number,
      salt: candidate.salt,
      signature: candidate.signature,
    };
  } catch {
    return null;
  }
}

function saltExpiry(salt: string): number | null {
  const match = /\?expires=(\d{1,12})$/.exec(salt);
  return match ? Number(match[1]) * 1000 : null;
}

export type AltchaCheck =
  { ok: false } | { ok: true; challengeHash: string; expiresAt: Date };

/** Stateless part of the check: signature, work and expiry. Single use is enforced by the caller with a DB row. */
export function checkAltchaSolution(
  solution: AltchaSolution,
  now: Date,
): AltchaCheck {
  if (solution.algorithm !== 'SHA-256') {
    return { ok: false };
  }
  if (
    !Number.isInteger(solution.number) ||
    solution.number < 0 ||
    solution.number > ALTCHA_MAX_NUMBER
  ) {
    return { ok: false };
  }
  const expiresAt = saltExpiry(solution.salt);
  if (expiresAt === null || expiresAt < now.getTime()) {
    return { ok: false };
  }
  if (sha256Hex(`${solution.salt}${solution.number}`) !== solution.challenge) {
    return { ok: false };
  }
  if (!safeEqualHex(sign(solution.challenge), solution.signature)) {
    return { ok: false };
  }
  return {
    ok: true,
    challengeHash: sha256Hex(`${solution.challenge}:${solution.salt}`),
    expiresAt: new Date(expiresAt),
  };
}
