/**
 * Frozen check-in signature acknowledgement copy (simple e-signature for evidence only, not QES).
 * Must match locales/{de,en}/workshop.json `checkIn.review.signatureAcknowledgementLabel` exactly.
 */
export const CHECK_IN_ACKNOWLEDGEMENT_VERSION = 'check-in-signature-v1';

export type CheckInAcknowledgementLocale = 'de' | 'en';

/** Canonical German text stored on completion. */
export const CHECK_IN_ACKNOWLEDGEMENT_TEXT_DE =
  'Ich bestätige, dass die oben dokumentierten Angaben zum Fahrzeugzustand und zu den übergebenen Gegenständen gemeinsam aufgenommen wurden. Dies ist keine Freigabe von Reparaturen oder eines Kostenvoranschlags.';

/** Canonical English text stored on completion. */
export const CHECK_IN_ACKNOWLEDGEMENT_TEXT_EN =
  'I confirm the vehicle condition and handed-over items documented above were recorded together. This is not approval of repairs or a cost estimate.';

export function resolveCheckInAcknowledgementText(
  locale: CheckInAcknowledgementLocale,
): string {
  return locale === 'en'
    ? CHECK_IN_ACKNOWLEDGEMENT_TEXT_EN
    : CHECK_IN_ACKNOWLEDGEMENT_TEXT_DE;
}

/**
 * AUT-3913: completion by staff without the customer. Nobody confirms anything, so this is the note on the
 * record. Must match locales/{de,en}/workshop.json `checkIn.absent.notice` exactly.
 */
export const CHECK_IN_ABSENT_ACKNOWLEDGEMENT_VERSION =
  'check-in-customer-absent-v1';

export const CHECK_IN_ABSENT_ACKNOWLEDGEMENT_TEXT_DE =
  'Kunde nicht anwesend. Fahrzeugzustand und übergebene Gegenstände wurden ohne den Kunden aufgenommen. Dies ist keine Freigabe von Reparaturen oder eines Kostenvoranschlags.';

export const CHECK_IN_ABSENT_ACKNOWLEDGEMENT_TEXT_EN =
  'Customer not present. Vehicle condition and handed-over items were recorded without the customer. This is not approval of repairs or a cost estimate.';

export function resolveCheckInAbsentAcknowledgementText(
  locale: CheckInAcknowledgementLocale,
): string {
  return locale === 'en'
    ? CHECK_IN_ABSENT_ACKNOWLEDGEMENT_TEXT_EN
    : CHECK_IN_ABSENT_ACKNOWLEDGEMENT_TEXT_DE;
}

/**
 * AUT-3916: the optional signature under an addendum. Must match locales/{de,en}/workshop.json
 * `checkIn.addendum.acknowledgement` exactly.
 */
export const CHECK_IN_ADDENDUM_ACKNOWLEDGEMENT_VERSION =
  'check-in-addendum-signature-v1';

export const CHECK_IN_ADDENDUM_ACKNOWLEDGEMENT_TEXT_DE =
  'Ich bestätige, dass ich diesen Nachtrag zur Fahrzeugannahme zur Kenntnis genommen habe. Dies ist keine Freigabe von Reparaturen oder eines Kostenvoranschlags.';

export const CHECK_IN_ADDENDUM_ACKNOWLEDGEMENT_TEXT_EN =
  'I confirm that I have taken note of this addendum to the vehicle check-in. This is not approval of repairs or a cost estimate.';

export function resolveCheckInAddendumAcknowledgementText(
  locale: CheckInAcknowledgementLocale,
): string {
  return locale === 'en'
    ? CHECK_IN_ADDENDUM_ACKNOWLEDGEMENT_TEXT_EN
    : CHECK_IN_ADDENDUM_ACKNOWLEDGEMENT_TEXT_DE;
}

/**
 * Language of the statement frozen in the record (AUT-3927), so a PDF labels it in the same language.
 * Undefined for a text we do not know; the caller then keeps its own language.
 */
export function signedCheckInLanguage(record: {
  signature?: { acknowledgement_text: string } | null;
  customer_absent?: { acknowledgement_text: string };
}): CheckInAcknowledgementLocale | undefined {
  const text = (record.signature ?? record.customer_absent)
    ?.acknowledgement_text;
  return (['de', 'en'] as const).find((locale) =>
    [
      resolveCheckInAcknowledgementText(locale),
      resolveCheckInAbsentAcknowledgementText(locale),
    ].includes(text ?? ''),
  );
}
