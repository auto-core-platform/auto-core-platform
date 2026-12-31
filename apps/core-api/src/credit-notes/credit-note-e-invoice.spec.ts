import { describe, expect, it } from '@jest/globals';
import { collectiveTx } from '../invoices/collective/collective-invoice.spec.support.js';
import type { InvoiceSnapshotV2 } from '../invoices/invoice-snapshot-v2.js';
import {
  creditNoteCandidate,
  withFrozenLetterhead,
} from './credit-note-e-invoice.js';
import type { CreditNoteSnapshotV2 } from './credit-note-snapshot.js';

const note = {
  template_version: 'invoice-pdf-v1',
  total_gross: '119.00',
} as CreditNoteSnapshotV2;

describe('creditNoteCandidate', () => {
  it('refuses a collective invoice of a recipient who needs a structured e-invoice (AUT-4541)', async () => {
    const tx = collectiveTx({
      eInvoiceSetting: {
        entitled: true,
        enabled: true,
        profile_codes: ['XRECHNUNG_CII_3_0'],
      },
      eInvoiceRecipients: [
        {
          customer_id: 'customer-1',
          required_profile: 'XRECHNUNG_CII_3_0',
          preferred_profile: null,
        },
      ],
    });

    await expect(
      creditNoteCandidate(
        tx as never,
        {
          tenantId: 'tenant-a',
          creditNote: { id: 'note-1', legal_entity_id: 'le-1' },
          invoice: {
            id: 'invoice-1',
            origin: 'COLLECTIVE_COUNTER',
            supply_date_to: new Date('2026-12-03T00:00:00.000Z'),
            tax_mode: 'STANDARD',
            customer: {
              id: 'customer-1',
              type: 'COMPANY',
              address_country: 'AT',
            },
          },
        } as never,
      ),
    ).rejects.toMatchObject({
      status: 422,
      response: { code: 'COLLECTIVE_E_INVOICE_UNSUPPORTED' },
    });
  });
});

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
