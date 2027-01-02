/**
 * AUT-4264: masks personal data that has a recognisable shape before text reaches operational logs or Sentry.
 * Names and free text have no shape and are not caught, so log ids, never customer fields.
 */
const EMAIL =
  /[\p{L}\p{N}._%+-]+(?:@|%40)[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)+/gu;
const BEARER = /\bBearer\s+[A-Za-z0-9._~+/=-]+/gi;
const BASIC = /\bBasic\s+[A-Za-z0-9+/=]+/gi;
const API_KEY = /\bacp_live_[0-9a-f-]+_[0-9a-f]+\b/gi;
const JWT =
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g;
const SIGNED_URL_PARAM =
  /((?:\b(?:X-Goog-Signature|X-Goog-Credential|GoogleAccessId))|(?<=[?&])Signature)=[^&\s"'#]+/gi;
const IBAN_CANDIDATE =
  /\b[A-Za-z]{2}\d{2}(?: ?[A-Za-z0-9]{4}){2,7}(?: ?[A-Za-z0-9]{1,3})?\b/g;
/** International numbers only (leading "+"), so ids, amounts and timestamps stay readable. */
const PHONE = /(?:\+|%2B)\d{2}[\d ()/-]{5,}\d/g;

function isPlausibleIban(candidate: string): boolean {
  const compact = candidate.replace(/ /g, '').toUpperCase();
  if (compact.length < 15 || compact.length > 34) {
    return false;
  }
  const rearranged = compact.slice(4) + compact.slice(0, 4);
  let remainder = 0;
  for (let i = 0; i < rearranged.length; i += 1) {
    const code = rearranged.charCodeAt(i);
    if (code >= 48 && code <= 57) {
      remainder = (remainder * 10 + (code - 48)) % 97;
    } else if (code >= 65 && code <= 90) {
      const value = code - 55;
      remainder = (remainder * 10 + Math.floor(value / 10)) % 97;
      remainder = (remainder * 10 + (value % 10)) % 97;
    } else {
      return false;
    }
  }
  return remainder === 1;
}

function findIbanPrefixLength(match: string): number {
  if (isPlausibleIban(match)) {
    return match.length;
  }
  if (!match.includes(' ')) {
    return 0;
  }
  const parts = match.split(' ');
  for (let len = parts.length - 1; len >= 1; len -= 1) {
    const prefix = parts.slice(0, len).join(' ');
    if (isPlausibleIban(prefix)) {
      return prefix.length;
    }
  }
  return 0;
}

function redactIbans(text: string): string {
  const regex = new RegExp(IBAN_CANDIDATE.source, 'g');
  let result = '';
  let cursor = 0;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const prefixLen = findIbanPrefixLength(match[0]);
    if (prefixLen > 0) {
      result += `${text.slice(cursor, match.index)}:iban`;
      cursor = match.index + prefixLen;
      regex.lastIndex = cursor;
    } else if (match[0].includes(' ')) {
      regex.lastIndex = match.index + match[0].indexOf(' ') + 1;
    }
  }
  return result + text.slice(cursor);
}

export function redactPersonalData(text: string): string {
  return redactIbans(
    text
      .replace(BEARER, 'Bearer :redacted')
      .replace(BASIC, 'Basic :redacted')
      .replace(API_KEY, ':api-key')
      .replace(JWT, ':jwt')
      .replace(SIGNED_URL_PARAM, '$1=:redacted')
      .replace(EMAIL, ':email'),
  ).replace(PHONE, ':phone');
}
