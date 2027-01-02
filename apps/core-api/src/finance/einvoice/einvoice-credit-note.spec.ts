import { describe, expect, it } from 'vitest';
import { InvoiceTaxMode } from '@prisma/client';
import { XMLValidator } from 'fast-xml-parser';
import { toRenderableCreditNoteSnapshot } from '../../credit-notes/credit-note-snapshot-render.adapter.js';
import { invoiceText } from '../../invoices/invoice-pdf.spec.support.js';
import { serializeCreditNote } from './einvoice-cii.writer.js';
import type { EInvoiceCreditNoteInput } from './einvoice-credit-note.js';
import { creditNoteInput } from './einvoice-credit-note.spec.support.js';
import { einvoiceProfiles } from './einvoice-profile.registry.js';
import { flatDiscountLines } from './einvoice-standard-invoice.spec.support.js';

const [zugferd] = einvoiceProfiles;

describe('credit note to CII 381 (AUT-4296)', () => {
  it.each(einvoiceProfiles)(
    'writes positive amounts, BG-3 and no payment demand: $profileCode',
    (profile) => {
      const { xml, document } = serializeCreditNote(creditNoteInput(profile));
      const text = xml.toString('utf8');
      expect(XMLValidator.validate(text)).toBe(true);
      expect(text).toContain('<ram:ID>CN-2027-0001</ram:ID>');
      expect(text).toContain('<ram:TypeCode>381</ram:TypeCode>');
      expect(text).toContain(
        '<ram:InvoiceReferencedDocument><ram:IssuerAssignedID>RE-2027-0001</ram:IssuerAssignedID><ram:FormattedIssueDateTime><qdt:DateTimeString format="102">20270111</qdt:DateTimeString>',
      );
      expect(text).not.toContain('<ram:Description>');
      expect(text).not.toMatch(/Amount[^>]*>-/);
      expect(document.lines).toMatchObject([
        { quantity: '1', unitCode: 'H87', net: '50.00' },
        { quantity: '5', unitCode: 'MIN', priceBaseQuantity: '5' },
        { quantity: '1', unitCode: 'C62', net: '2.00' },
      ]);
      expect(document.totals).toMatchObject({
        net: '64.00',
        tax: '11.92',
        due: '75.92',
      });
    },
  );

  it('writes a rounded share above price times quantity as a charge', () => {
    const { xml, document } = serializeCreditNote(
      creditNoteInput(
        zugferd,
        { 'line-1': { quantity: '0.3' } },
        { lines: [{ quantity: '0.5', unit: 'h', price: '0.01' }] },
      ),
    );
    expect(document.lines).toMatchObject([{ net: '0.01', allowance: '-0.01' }]);
    expect(xml.toString('utf8')).toContain(
      '<udt:Indicator>true</udt:Indicator></ram:ChargeIndicator><ram:ActualAmount>0.01</ram:ActualAmount><ram:ReasonCode>ZZZ</ram:ReasonCode>',
    );
  });

  it('prints and writes the same delivery and flat discount for a collective invoice (AUT-4542)', () => {
    const input = creditNoteInput(
      zugferd,
      { 'line-2': { quantity: '1' } },
      { lines: flatDiscountLines },
    );
    const { xml, document } = serializeCreditNote(input);
    const pdf = invoiceText(
      toRenderableCreditNoteSnapshot(input.snapshot, 'CN-2027-0001', 'note-1')!,
    );

    expect(document.lines).toMatchObject([
      {
        net: '77.50',
        allowance: '2.50',
        supplyDate: '2026-12-10',
        note: 'Lieferschein LS-2026-0102',
      },
    ]);
    expect(xml.toString('utf8')).toContain(
      '<ram:Content>Lieferschein LS-2026-0102</ram:Content>',
    );
    expect(pdf).toContain('Lieferschein LS-2026-0102 vom 10.12.2026');
    expect(pdf).toMatch(/2,50/);
    expect(pdf).not.toMatch(/5,00/);
    // Nothing of the delivery that is not credited.
    expect(xml.toString('utf8')).not.toContain('LS-2026-0101');
    expect(pdf).not.toContain('LS-2026-0101');
  });

  type Damage = (input: EInvoiceCreditNoteInput) => void;
  it.each<[string, Damage, string]>([
    [
      'no original number',
      (input) => (input.correction.reference.number = ''),
      'MISSING_FACTS',
    ],
    [
      'no original date',
      (input) => (input.correction.reference.date = ''),
      'MISSING_FACTS',
    ],
    [
      'a line of another invoice',
      (input) => (input.snapshot.items[0].id = 'line-of-another-invoice'),
      'MIXED_ORIGINALS',
    ],
    [
      'a margin scheme original',
      (input) =>
        (input.correction.original.tax_mode = InvoiceTaxMode.MARGIN_SCHEME),
      'MARGIN_SCHEME',
    ],
    [
      'an original line with a tax reason',
      (input) =>
        (input.correction.original.items[0].tax_reason =
          'SMALL_BUSINESS' as never),
      'UNSUPPORTED_TAX_CASE',
    ],
    [
      'totals that do not add up',
      (input) => (input.snapshot.total_gross = '999.00'),
      'AMOUNT_MISMATCH',
    ],
  ])('refuses %s', (_name, damage, reason) => {
    const input = creditNoteInput(zugferd);
    damage(input);
    expect(() => serializeCreditNote(input)).toThrow(
      expect.objectContaining({ reason }),
    );
  });
});
