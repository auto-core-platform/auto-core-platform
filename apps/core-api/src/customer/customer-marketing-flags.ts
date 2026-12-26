import type { Prisma } from '@prisma/client';

export type MarketingFlag = 'mail_stop' | 'privacy_objection';

export type MarketingFlagOrigin = 'IMPORT' | 'PERSON';

export const MARKETING_FLAGS: readonly MarketingFlag[] = [
  'mail_stop',
  'privacy_objection',
];

const ORIGIN_SUFFIXES = ['origin', 'at', 'by'] as const;
const REMOVAL_SUFFIXES = ['at', 'by', 'reason', 'consent_id'] as const;

type FlagKeySuffix =
  | (typeof ORIGIN_SUFFIXES)[number]
  | `removed_${(typeof REMOVAL_SUFFIXES)[number]}`;

/** Every key written below is built here, so a new one has to be listed above. */
const flagKey = (flag: MarketingFlag, suffix: FlagKeySuffix) =>
  `${flag}_${suffix}`;

/** All keys this module stores on Customer.custom_fields. */
export const MARKETING_FLAG_STORAGE_KEYS: readonly string[] =
  MARKETING_FLAGS.flatMap((flag) => [
    flag,
    ...ORIGIN_SUFFIXES.map((suffix) => flagKey(flag, suffix)),
    ...REMOVAL_SUFFIXES.map((suffix) => flagKey(flag, `removed_${suffix}`)),
  ]);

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
  const personSet = record[flagKey(flag, 'origin')] === 'PERSON';
  const origin: MarketingFlagOrigin = personSet ? 'PERSON' : 'IMPORT';
  return {
    active,
    origin: active ? origin : null,
    setAt: active ? readString(record, flagKey(flag, 'at')) : null,
    setBy: active ? readString(record, flagKey(flag, 'by')) : null,
    removedAt: readString(record, flagKey(flag, 'removed_at')),
    removedBy: readString(record, flagKey(flag, 'removed_by')),
    removalReason: readString(record, flagKey(flag, 'removed_reason')),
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
  for (const suffix of REMOVAL_SUFFIXES) {
    delete next[flagKey(flag, `removed_${suffix}`)];
  }
  next[flag] = true;
  next[flagKey(flag, 'origin')] = meta.origin;
  next[flagKey(flag, 'at')] = meta.at.toISOString();
  if (meta.by) {
    next[flagKey(flag, 'by')] = meta.by;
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
  delete next[flagKey(flag, 'origin')];
  delete next[flagKey(flag, 'at')];
  delete next[flagKey(flag, 'by')];
  next[flagKey(flag, 'removed_at')] = removal.at.toISOString();
  const optional: Partial<
    Record<(typeof REMOVAL_SUFFIXES)[number], string | null>
  > = {
    by: removal.by,
    reason: removal.reason,
    consent_id: removal.consentId,
  };
  for (const suffix of REMOVAL_SUFFIXES) {
    if (suffix === 'at') continue;
    const value = optional[suffix];
    if (value) {
      next[flagKey(flag, `removed_${suffix}`)] = value;
    } else {
      delete next[flagKey(flag, `removed_${suffix}`)];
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
