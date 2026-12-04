function asRecord(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return {};
  }
  return { ...(value as Record<string, unknown>) };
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

export function withMarketingContactFlags(
  customFields: unknown,
  flags: { privacyObjection: boolean; mailStop: boolean },
): Record<string, unknown> {
  const next = asRecord(customFields);
  if (flags.privacyObjection) {
    next.privacy_objection = true;
  }
  if (flags.mailStop) {
    next.mail_stop = true;
  }
  return next;
}
