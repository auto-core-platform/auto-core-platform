const STREAM_KEYWORD = 'stream';
const END_STREAM_KEYWORD = 'endstream';

/**
 * Latin1 text of a PDF with the content of every stream removed, leaving
 * dictionaries, xref and trailer. Token scans on compressed stream bytes
 * produce random false positives (e.g. "/EF ", "/AA ").
 *
 * Linear scan (no regex backtracking): an unterminated `stream` keeps the
 * remaining text unchanged.
 */
export function pdfStructureText(bytes: Buffer): string {
  const text = bytes.toString('latin1');
  const parts: string[] = [];
  let copiedUntil = 0;
  let position = 0;
  while (position < text.length) {
    const keyword = text.indexOf(STREAM_KEYWORD, position);
    if (keyword === -1) break;
    position = keyword + STREAM_KEYWORD.length;
    const afterKeyword = text.startsWith('\r\n', position)
      ? position + 2
      : text.startsWith('\n', position)
        ? position + 1
        : -1;
    if (
      afterKeyword === -1 ||
      (keyword >= 3 && text.startsWith('end', keyword - 3))
    ) {
      continue;
    }
    const end = text.indexOf(END_STREAM_KEYWORD, afterKeyword);
    if (end === -1) break;
    parts.push(text.slice(copiedUntil, afterKeyword));
    copiedUntil = end;
    position = end + END_STREAM_KEYWORD.length;
  }
  parts.push(text.slice(copiedUntil));
  return parts.join('');
}
