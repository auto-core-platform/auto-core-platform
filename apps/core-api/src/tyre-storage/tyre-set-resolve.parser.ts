const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SHORT_CODE_PATTERN = /^[0-9a-f]{8}$/i;

export type TyreSetResolveTarget =
  { kind: 'id'; id: string } | { kind: 'code'; prefix: string };

/**
 * Reads a scanned label URL (any origin), a set UUID or the 8-character code
 * (first 8 hex characters of the set id). Only the UUID path segment of a URL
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
