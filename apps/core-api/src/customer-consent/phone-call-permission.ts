/** Why a phone call is made (AUT-2539). The permission is checked per purpose, never as one global flag. */
export const PHONE_CALL_PURPOSES = [
  'KVA_FOLLOW_UP',
  'REMINDER',
  'SEASON',
  'SATISFACTION',
  'OFFER',
  'WIN_BACK',
] as const;

export type PhoneCallPurpose = (typeof PHONE_CALL_PURPOSES)[number];

/** Three-valued phone contact state: no ledger entry is "unknown", which is not the same as "blocked". */
export const PHONE_CONTACT_STATES = ['GRANTED', 'UNKNOWN', 'BLOCKED'] as const;
export type PhoneContactState = (typeof PHONE_CONTACT_STATES)[number];

/**
 * Whether a call for `purpose` is allowed. BLOCKED always wins; UNKNOWN counts as allowed only for the follow-up
 * of an estimate the customer asked for (TKG 2021 § 174, DSGVO Art. 6 (1) (b)); every other purpose needs a grant.
 */
export function isPhoneCallAllowed(
  state: PhoneContactState,
  purpose: PhoneCallPurpose,
): boolean {
  if (state === 'BLOCKED') return false;
  if (state === 'GRANTED') return true;
  return purpose === 'KVA_FOLLOW_UP';
}
