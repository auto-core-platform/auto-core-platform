import iconv from 'iconv-lite';

/**
 * Whether a file in this single-byte encoding can hold every character of the text. iconv-lite gives the
 * replacement character U+FFFD the unused Windows-1252 byte 0x9D and reads it back, so a round trip alone
 * lets it through (AUT-4949).
 */
export function isEncodableText(value: string, encoding: string): boolean {
  return (
    !value.includes('\uFFFD') &&
    iconv.decode(iconv.encode(value, encoding), encoding) === value
  );
}
