import { describe, expect, it, jest } from '@jest/globals';
import { creditNoteInput } from '../finance/einvoice/einvoice-credit-note.spec.support.js';
import { einvoiceProfiles } from '../finance/einvoice/einvoice-profile.registry.js';
import {
  caseThreeLines,
  flatDiscountLines,
} from '../finance/einvoice/einvoice-standard-invoice.spec.support.js';
import type { InvoiceSnapshotV2 } from '../invoices/invoice-snapshot-v2.js';
import {
  creditNoteCandidate,
  creditNoteCorrection,
  withStructuredFacts,
} from './credit-note-e-invoice.js';
import type { CreditNoteSnapshotV2 } from './credit-note-snapshot.js';

const [, xrechnung] = einvoiceProfiles;

const note = {
  template_version: 'invoice-pdf-v1',
  total_gross: '119.00',
} as CreditNoteSnapshotV2;

const row = (value: unknown) => ({
  findFirst: jest.fn(async () => value),
  findFirstOrThrow: jest.fn(async () => value),
});

describe('creditNoteCandidate', () => {
  it('writes a credit note on a collective invoice with the units frozen there (AUT-4542)', async () => {
    const { snapshot, correction } = creditNoteInput(
      xrechnung,
      { 'line-1': { quantity: '1' } },
      { lines: caseThreeLines },
    );
    // No stored invoice lines here: reading them would fail the test.
    const tx = {
      legalEntity: row({
        ...snapshot.seller,
        seller_contact_name: 'Erika Muster',
        electronic_address: 'rechnung@example.invalid',
        electronic_address_scheme: 'EM',
        payment_means_code: '58',
        eInvoiceSetting: {
          entitled: true,
          enabled: true,
          profile_codes: [xrechnung.profileCode],
        },
        eInvoiceApprovals: [],
        eInvoiceRecipients: [
          { required_profile: xrechnung.profileCode, preferred_profile: null },
        ],
      }),
      eInvoiceRecipientRequirement: row({
        electronic_address: 'ap@example.invalid',
        electronic_address_scheme: 'EM',
        buyer_reference: 'LEITWEG-1',
      }),
      invoiceEInvoiceOverride: row(null),
      legalEntityFinanceSettings: row({ credit_note_prefix: 'GS-{YYYY}-' }),
      creditNoteSequence: row(null),
    };

    const candidate = await creditNoteCandidate(
      tx as never,
      {
        tenantId: 'tenant-a',
        creditNote: {
          id: 'note-1',
          site_id: 'site-1',
          legal_entity_id: 'le-1',
          date: new Date('2027-01-12T10:00:00.000Z'),
          updatedAt: new Date('2027-01-12T10:00:00.000Z'),
        },
        invoice: {
          id: 'invoice-1',
          customer_id: 'customer-1',
          vehicle_sale_id: null,
          global_discount_type: null,
          global_discount_value: null,
          items: [],
          supply_date_to: new Date('2026-12-29T00:00:00.000Z'),
          tax_mode: 'STANDARD',
          customer: {
            id: 'customer-1',
            type: 'COMPANY',
            address_country: 'DE',
          },
        },
        snapshot,
        correction: creditNoteCorrection(
          correction.original as never,
          snapshot as never,
          [],
        ),
        timeZone: 'Europe/Berlin',
      } as never,
    );

    expect(candidate?.number).toBe('GS-2027-0001');
    const xml = candidate?.xml.toString('utf8');
    expect(xml).toContain('<ram:TypeCode>381</ram:TypeCode>');
    expect(xml).toContain('Lieferschein LS-2026-0101');
    expect(xml).toContain('unitCode="H87"');
  });
});

describe('withStructuredFacts', () => {
  it('takes over the letterhead of the original invoice', () => {
    const branding = { tokens: { header_text: 'Alt' } };

    expect(
      withStructuredFacts(note, {
        branding,
      } as unknown as InvoiceSnapshotV2),
    ).toEqual({
      ...note,
      template_version: 'invoice-brand-v1',
      branding,
    });
  });

  it('leaves the note as it is for an unbranded ordinary original', () => {
    expect(withStructuredFacts(note, {} as InvoiceSnapshotV2)).toBe(note);
  });

  it('freezes the credited deliveries and the credited share of a flat discount (AUT-4542)', () => {
    const { snapshot } = creditNoteInput(
      xrechnung,
      { 'line-2': { quantity: '1' } },
      { lines: flatDiscountLines },
    );

    expect(snapshot).toMatchObject({
      schema_version: 2,
      deliveries: [{ number: 'LS-2026-0102', date: '2026-12-10' }],
      items: [
        {
          delivery_id: 'delivery-LS-2026-0102',
          line_discount_value: '2.50',
          net: '77.50',
        },
      ],
    });
    expect(snapshot.deliveries).toHaveLength(1);
  });
});
