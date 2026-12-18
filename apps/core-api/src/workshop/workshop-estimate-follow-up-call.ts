import {
  isPhoneCallAllowed,
  type PhoneContactState,
} from '../customer-consent/phone-call-permission.js';

/** Without a validity the follow-up call is allowed for 30 days after the estimate was created (AUT-2539). */
export const FOLLOW_UP_CALL_FALLBACK_DAYS = 30;

const DAY_MS = 24 * 60 * 60 * 1000;

export const ESTIMATE_FOLLOW_UP_CALL_BLOCK_REASONS = [
  'CONTACT_BLOCKED',
  'NOT_REQUESTED',
  'WINDOW_PASSED',
] as const;

export type EstimateFollowUpCallBlockReason =
  (typeof ESTIMATE_FOLLOW_UP_CALL_BLOCK_REASONS)[number];

/** End of the follow-up window: the validity of the estimate, otherwise creation plus 30 days. */
export function estimateFollowUpWindowEnd(version: {
  valid_until: Date | null;
  created_at: Date;
}): Date {
  return (
    version.valid_until ??
    new Date(
      version.created_at.getTime() + FOLLOW_UP_CALL_FALLBACK_DAYS * DAY_MS,
    )
  );
}

/**
 * Why a follow-up call for an estimate must not happen, or null when it may. A blocked customer always wins, then the
 * missing customer request, then the end of the window; "unknown" contact consent is enough for this purpose only.
 */
export function estimateFollowUpCallBlockReason(params: {
  state: PhoneContactState;
  requestedByCustomer: boolean;
  valid_until: Date | null;
  created_at: Date;
  now: Date;
}): EstimateFollowUpCallBlockReason | null {
  if (!isPhoneCallAllowed(params.state, 'KVA_FOLLOW_UP')) {
    return 'CONTACT_BLOCKED';
  }
  if (!params.requestedByCustomer) return 'NOT_REQUESTED';
  if (params.now.getTime() > estimateFollowUpWindowEnd(params).getTime()) {
    return 'WINDOW_PASSED';
  }
  return null;
}
