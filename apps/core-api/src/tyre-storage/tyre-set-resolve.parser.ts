import { formatTyreSetNumber } from './tyre-set-number.js';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHORT_CODE_PATTERN = /^[0-9a-f]{8}$/i;
/** "TS-000036", "ts36" or bare "36"; eight digits without "TS" stay a code. */
const SET_NUMBER_PATTERN = /^(?:ts[- ]?(\d{1,9})|(\d{1,6}))$/i;

export type TyreSetResolveTarget =
  | { kind: 'id'; id: string }
  | { kind: 'code'; prefix: string }
  | { kind: 'number'; number: string };

/**
 * Reads a scanned label URL (any origin), a set UUID, the set number or the
 * 8-character code (first 8 hex characters of the set id). Only the UUID path segment of a URL
 * is used; host, query and fragment are ignored.
 */
export function parseTyreSetResolveInput(
  raw: string,
): TyreSetResolveTarget | null {
  const input = raw.trim();
  if (SHORT_CODE_PATTERN.test(input)) {
    return { kind: 'code', prefix: input.toLowerCase() };
  }
  if (UUID_PATTERN.test(input)) {
    return { kind: 'id', id: input.toLowerCase() };
  }
  const setNumber = SET_NUMBER_PATTERN.exec(input);
  if (setNumber) {
    const sequence = Number(setNumber[1] ?? setNumber[2]);
    return { kind: 'number', number: formatTyreSetNumber(sequence) };
  }
  let pathname: string;
  try {
    pathname = new URL(input).pathname;
  } catch {
    return null;
  }
  const segment = pathname
    .split('/')
    .reverse()
    .find((part) => UUID_PATTERN.test(part));
  return segment ? { kind: 'id', id: segment.toLowerCase() } : null;
}
