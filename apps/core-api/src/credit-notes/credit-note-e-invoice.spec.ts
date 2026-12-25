import { describe, expect, it } from '@jest/globals';
import type { InvoiceSnapshotV2 } from '../invoices/invoice-snapshot-v2.js';
import { withFrozenLetterhead } from './credit-note-e-invoice.js';
import type { CreditNoteSnapshotV2 } from './credit-note-snapshot.js';

const note = {
  template_version: 'invoice-pdf-v1',
  total_gross: '119.00',
} as CreditNoteSnapshotV2;

describe('withFrozenLetterhead', () => {
  it('takes over the letterhead of the original invoice', () => {
    const branding = { tokens: { header_text: 'Alt' } };

    expect(
      withFrozenLetterhead(note, {
        branding,
      } as unknown as InvoiceSnapshotV2),
    ).toEqual({
      ...note,
      template_version: 'invoice-brand-v1',
      branding,
    });
  });

  it('leaves the note unbranded for an unbranded original', () => {
    expect(withFrozenLetterhead(note, {} as InvoiceSnapshotV2)).toBe(note);
  });
});
