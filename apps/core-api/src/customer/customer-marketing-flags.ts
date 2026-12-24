import type { Prisma } from '@prisma/client';

export type MarketingFlag = 'mail_stop' | 'privacy_objection';

export type MarketingFlagOrigin = 'IMPORT' | 'PERSON';

export const MARKETING_FLAGS: readonly MarketingFlag[] = [
  'mail_stop',
  'privacy_objection',
];

function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  return { ...(value as Record<string, unknown>) };
}

function readString(
  record: Record<string, unknown>,
  key: string,
): string | null {
  const value = record[key];
  return typeof value === 'string' && value ? value : null;
}

/** Stored on Customer.custom_fields. No schema column in this slot; unknown keys stay hidden from the custom-field API and survive a later merge. */
export function readMarketingContactFlags(customFields: unknown): {
  privacyObjection: boolean;
  mailStop: boolean;
} {
  const record = asRecord(customFields);
  return {
    privacyObjection: record.privacy_objection === true,
    mailStop: record.mail_stop === true,
  };
}

/** Origin and history of one flag (AUT-4333). A set flag without an origin came from an import before that was recorded. */
export function readMarketingFlagDetails(
  customFields: unknown,
  flag: MarketingFlag,
) {
  const record = asRecord(customFields);
  const active = record[flag] === true;
  const personSet = record[`${flag}_origin`] === 'PERSON';
  const origin: MarketingFlagOrigin = personSet ? 'PERSON' : 'IMPORT';
  return {
    active,
    origin: active ? origin : null,
    setAt: active ? readString(record, `${flag}_at`) : null,
    setBy: active ? readString(record, `${flag}_by`) : null,
    removedAt: readString(record, `${flag}_removed_at`),
    removedBy: readString(record, `${flag}_removed_by`),
    removalReason: readString(record, `${flag}_removed_reason`),
  };
}

/** Sets a flag with its origin. A flag that is already set keeps its first origin and date. */
export function withMarketingFlagSet(
  customFields: unknown,
  flag: MarketingFlag,
  meta: { origin: MarketingFlagOrigin; at: Date; by?: string | null },
): Record<string, unknown> {
  const next = asRecord(customFields);
  if (next[flag] === true) {
    return next;
  }
  for (const suffix of ['at', 'by', 'reason', 'consent_id']) {
    delete next[`${flag}_removed_${suffix}`];
  }
  next[flag] = true;
  next[`${flag}_origin`] = meta.origin;
  next[`${flag}_at`] = meta.at.toISOString();
  if (meta.by) {
    next[`${flag}_by`] = meta.by;
  }
  return next;
}

export function withMarketingFlagRemoved(
  customFields: unknown,
  flag: MarketingFlag,
  removal: {
    at: Date;
    by: string | null;
    reason: string | null;
    consentId: string | null;
  },
): Prisma.InputJsonObject {
  const next = asRecord(customFields);
  delete next[flag];
  delete next[`${flag}_origin`];
  delete next[`${flag}_at`];
  delete next[`${flag}_by`];
  next[`${flag}_removed_at`] = removal.at.toISOString();
  const optional = {
    by: removal.by,
    reason: removal.reason,
    consent_id: removal.consentId,
  };
  for (const [suffix, value] of Object.entries(optional)) {
    if (value) {
      next[`${flag}_removed_${suffix}`] = value;
    } else {
      delete next[`${flag}_removed_${suffix}`];
    }
  }
  return next as Prisma.InputJsonObject;
}

/** Import path: sets the flags the source row carries; it never clears one. */
export function withMarketingContactFlags(
  customFields: unknown,
  flags: { privacyObjection: boolean; mailStop: boolean },
  now: Date = new Date(),
): Record<string, unknown> {
  const meta = { origin: 'IMPORT' as const, at: now };
  let next = asRecord(customFields);
  if (flags.privacyObjection) {
    next = withMarketingFlagSet(next, 'privacy_objection', meta);
  }
  if (flags.mailStop) {
    next = withMarketingFlagSet(next, 'mail_stop', meta);
  }
  return next;
}
