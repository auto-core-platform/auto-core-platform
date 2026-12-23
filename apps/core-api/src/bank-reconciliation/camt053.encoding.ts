import { BadRequestException } from '@nestjs/common';

/** The file's character set is not supported, or its bytes do not match it (AUT-2928). */
export class Camt053EncodingError extends BadRequestException {}

const DECODER_LABELS = new Map([
  ['utf-8', 'utf-8'],
  ['utf8', 'utf-8'],
  ['us-ascii', 'utf-8'],
  // Windows-1252 only differs from ISO-8859-1 in bytes that are control characters there.
  ['iso-8859-1', 'windows-1252'],
  ['iso-8859-15', 'iso-8859-15'],
  ['windows-1252', 'windows-1252'],
]);

const DECLARED_ENCODING =
  /^(?:\xEF\xBB\xBF)?\s*<\?xml\s[^>]*?\sencoding\s*=\s*["']([^"'>]*)["']/;

function isUtf16(buffer: Buffer): boolean {
  const start = buffer.toString('latin1', 0, 2);
  return ['\xFF\xFE', '\xFE\xFF', '<\0', '\0<'].includes(start);
}

/** Decodes an XML file with the character set named in its declaration (default UTF-8). */
export function decodeCamt053(buffer: Buffer): string {
  const head = buffer.toString('latin1', 0, 200);
  const declared = DECLARED_ENCODING.exec(head)?.[1] ?? 'utf-8';
  const label = DECODER_LABELS.get(declared.toLowerCase());
  if (!label || isUtf16(buffer)) {
    throw new Camt053EncodingError('Unsupported character encoding.');
  }
  try {
    return new TextDecoder(label, { fatal: true }).decode(buffer);
  } catch {
    throw new Camt053EncodingError('File does not match its encoding.');
  }
}
