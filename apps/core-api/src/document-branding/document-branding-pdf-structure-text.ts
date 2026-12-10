/**
 * Latin1 text of a PDF with the content of every stream removed, leaving
 * dictionaries, xref and trailer. Token scans on compressed stream bytes
 * produce random false positives (e.g. "/EF ", "/AA ").
 */
export function pdfStructureText(bytes: Buffer): string {
  return bytes
    .toString('latin1')
    .replace(/stream\r?\n[\s\S]*?endstream/g, 'stream\nendstream');
}
