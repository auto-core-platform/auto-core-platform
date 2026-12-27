/**
 * AUT-4264: masks personal data that has a recognisable shape before text reaches operational logs or Sentry.
 * Names and free text have no shape and are not caught, so log ids, never customer fields.
 */
const EMAIL =
  /[\p{L}\p{N}._%+-]+(?:@|%40)[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
const IBAN = /\b[A-Z]{2}\d{2}(?: ?[A-Z0-9]{4}){2,7}(?: ?[A-Z0-9]{1,3})?\b/g;
/** International numbers only (leading "+"), so ids, amounts and timestamps stay readable. */
const PHONE = /(?:\+|%2B)\d{2}[\d ()/-]{5,}\d/g;

export function redactPersonalData(text: string): string {
  return text
    .replace(EMAIL, ':email')
    .replace(IBAN, ':iban')
    .replace(PHONE, ':phone');
}
