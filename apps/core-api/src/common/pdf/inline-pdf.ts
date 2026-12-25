import { StreamableFile } from '@nestjs/common';

/** A freshly rendered PDF that is shown, not downloaded, and never stored. */
export function toInlinePdf(pdf: Buffer): StreamableFile {
  return new StreamableFile(pdf, {
    type: 'application/pdf',
    disposition: 'inline',
    length: pdf.length,
  });
}
