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

/**
 * The link covers a consent that was active when it was issued. It does not cover a real re-opt-in: a revoke recorded
 * after the link was issued followed by a new grant. A further grant without a revoke in between is still covered.
 */
function wasActiveAtTokenCreation(
  events: LedgerEventSlice[],
  purpose: CustomerConsentPurpose,
  channel: CustomerConsentChannel,
  tokenCreatedAt: Date,
): boolean {
  const limit = tokenCreatedAt.getTime();
  const scoped = events.filter(
    (event) => event.purpose === purpose && event.channel === channel,
  );
  const isAfter = (event: LedgerEventSlice) =>
    event.recorded_at !== undefined && event.recorded_at.getTime() > limit;
  if (scoped.some((event) => event.status === 'REVOKED' && isAfter(event))) {
    return false;
  }
  const atCreation = pickLatestLedgerEvent(
    scoped.filter((event) => !isAfter(event)),
    purpose,
    channel,
  );
  return atCreation !== null && atCreation.status !== 'REVOKED';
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
  if (
    tokenCreatedAt &&
    !wasActiveAtTokenCreation(events, purpose, channel, tokenCreatedAt)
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
