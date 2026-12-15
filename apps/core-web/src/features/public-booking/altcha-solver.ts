import type { PublicBookingAltchaChallenge } from '@/api/public-online-booking'
import { sha256Bytes } from './sha256-fallback'

const encoder = new TextEncoder()

async function sha256Hex(value: string): Promise<string> {
  const bytes = encoder.encode(value)
  // crypto.subtle only exists in secure contexts; a phone on http://<LAN-IP> (demo setup) falls back to plain JS.
  const digest = globalThis.crypto?.subtle ? new Uint8Array(await crypto.subtle.digest('SHA-256', bytes)) : sha256Bytes(bytes)
  return Array.from(digest, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * Solves the self-hosted ALTCHA proof of work (ADR-0041 §4.1): the number n in [0, maxnumber] with
 * sha256(salt + n) === challenge. Returns the base64 JSON payload the submit endpoint expects, or null when
 * no number matches.
 */
export async function solveAltcha(challenge: PublicBookingAltchaChallenge): Promise<string | null> {
  for (let number = 0; number <= challenge.maxnumber; number += 1) {
    if ((await sha256Hex(`${challenge.salt}${number}`)) === challenge.challenge) {
      const payload = {
        algorithm: challenge.algorithm,
        challenge: challenge.challenge,
        number,
        salt: challenge.salt,
        signature: challenge.signature,
      }
      return btoa(JSON.stringify(payload))
    }
  }
  return null
}
