import type {
  CustomerConsentChannel,
  CustomerConsentPurpose,
} from '@prisma/client';
import {
  pickLatestLedgerEvent,
  type LedgerEventSlice,
} from './customer-consent.permissions.js';
import { MARKETING_CONSENT_PURPOSES } from './customer-consent.purposes.js';

export function buildUnsubscribeIdempotencyKey(
  tokenHash: string,
  purpose: CustomerConsentPurpose,
  supersededSequence: number,
): string {
  return `unsubscribe:${tokenHash}:${purpose}:after-seq:${supersededSequence}`;
}

export function marketingPurposeNeedsUnsubscribe(
  events: LedgerEventSlice[],
  purpose: CustomerConsentPurpose,
  channel: CustomerConsentChannel,
  tokenCreatedAt?: Date,
): { needed: boolean; supersededSequence: number } {
  const latest = pickLatestLedgerEvent(events, purpose, channel);
  if (!latest || latest.status === 'REVOKED') {
    return { needed: false, supersededSequence: 0 };
  }
  // A consent recorded after the link was issued (re-opt-in) is not covered by the link.
  if (
    tokenCreatedAt &&
    latest.recorded_at &&
    latest.recorded_at.getTime() > tokenCreatedAt.getTime()
  ) {
    return { needed: false, supersededSequence: 0 };
  }
  return { needed: true, supersededSequence: latest.sequence };
}

export function anyMarketingPurposeNeedsUnsubscribe(
  events: LedgerEventSlice[],
  channel: CustomerConsentChannel,
  tokenCreatedAt?: Date,
): boolean {
  return MARKETING_CONSENT_PURPOSES.some(
    (purpose) =>
      marketingPurposeNeedsUnsubscribe(events, purpose, channel, tokenCreatedAt)
        .needed,
  );
}
