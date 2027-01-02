import { beforeAll, describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  buildCreditNoteLineSnapshot,
  buildCreditNoteSnapshot,
} from '../credit-notes/credit-note-snapshot.js';
import { toRenderableCreditNoteSnapshot } from '../credit-notes/credit-note-snapshot-render.adapter.js';
import { I18N_TRANSLATION_BUNDLE_VERSION } from '../common/i18n/display-language.js';
import {
  inspectPdf,
  installTypst,
  textRuns,
} from '../pdf-typst/typst-pdf.spec.support.js';
import { TypstRenderer } from '../pdf-typst/typst-renderer.js';
import { invoiceText } from './invoice-pdf.spec.support.js';
import { InvoicePdfRenderer } from './invoice-pdf.renderer.js';
import { toRenderableInvoiceSnapshot } from './invoice-snapshot-render.adapter.js';
import type {
  InvoiceSnapshotV2,
  InvoiceSnapshotV2Item,
} from './invoice-snapshot-v2.js';

const LONG_PART_NUMBER = 'A2710901480-REPLACEMENT-KIT-0123456789-XL';

const item = (
  id: string,
  extra: Partial<InvoiceSnapshotV2Item>,
): InvoiceSnapshotV2Item => ({
  id,
  description: 'Motoröl',
  quantity: '4.900',
  unit_price: '10.00',
  tax_rate: '20.00',
  line_discount_type: null,
  line_discount_value: null,
  net: '49.00',
  tax: '9.80',
  gross: '58.80',
  revenue_group_name: null,
  accounting_allocation: {} as never,
  ...extra,
});

const snapshot = (
  locale: 'de' | 'en',
  extra: Partial<InvoiceSnapshotV2> = {},
): InvoiceSnapshotV2 => ({
  schema_version: 2,
  document_kind: 'INVOICE',
  document_locale: locale,
  format_locale: 'de-AT',
  translation_bundle_version: I18N_TRANSLATION_BUNDLE_VERSION,
  legal_text_version: null,
  template_version: 'invoice-pdf-v1',
  country_profile_version: 'legal-invoicing-v1',
  site_id: 'site',
  legal_entity_id: 'entity',
  currency: 'EUR',
  seller: {
    name: 'E2E GmbH',
    country_iso: 'AT',
    address_street: 'Hauptstraße 1',
    address_line2: null,
    address_zip: '1010',
    address_city: 'Wien',
    tax_number: null,
    vat_id: 'ATU12345678',
    iban: null,
    bic: null,
    bank_name: null,
    email: null,
    phone: null,
    registration_number: null,
    registration_court: null,
    representatives: null,
  },
  customer: {
    type: 'PRIVATE',
    company_name: null,
    first_name: 'Ada',
    last_name: 'Lovelace',
    email: null,
    phone: null,
    vat_id: null,
    address_street: null,
    address_city: null,
    address_zip: null,
    address_country: null,
  },
  vehicle: {
    make: 'VW',
    model: 'Golf',
    year: 2020,
    engine_code: null,
    vin: null,
    plate: 'W-1234X',
  },
  order_number: 'AU-2026-0042',
  mileage: 45200,
  date: '2026-04-07',
  due_date: '2026-04-21',
  supply_date_from: '2026-04-07',
  supply_date_to: '2026-04-07',
  payment_terms: { days: 14, text: '' },
  items: [
    item('oil', { unit: 'l', part_number: LONG_PART_NUMBER }),
    item('work', { description: 'Arbeit', quantity: '0.900', unit: 'h' }),
  ],
  tax_breakdown: [
    { rate: '20.00', net: '98.00', tax: '19.60', gross: '117.60' },
  ],
  total_net: '98.00',
  total_tax: '19.60',
  total_gross: '117.60',
  notes: null,
  tax_mode: 'STANDARD',
  snapshot_created_at: '2026-04-07T12:00:00.000Z',
  ...extra,
});

const render = (frozen: InvoiceSnapshotV2) =>
  toRenderableInvoiceSnapshot(frozen, 'RE-1', 'inv-1')!;

const textOf = (frozen: InvoiceSnapshotV2) => invoiceText(render(frozen));

describe('invoice references on the document (AUT-4423)', () => {
  it.each([
    [
      'de' as const,
      [
        'Auftragsnummer: AU-2026-0042',
        'Kilometerstand: 45.200 km',
        `Art.-Nr.: ${LONG_PART_NUMBER}`,
        '4,9 l',
        '0,9 Std.',
      ],
    ],
    [
      'en' as const,
      [
        'Order number: AU-2026-0042',
        'Mileage: 45.200 km',
        `Part no.: ${LONG_PART_NUMBER}`,
        '4,9 l',
        '0,9 h',
      ],
    ],
  ])('prints them in %s', (locale, expected) => {
    const text = textOf(snapshot(locale));

    for (const value of expected) expect(text).toContain(value);
  });

  it.each([
    ['de' as const, 'Ihre Bestellnummer'],
    ['en' as const, 'Your order number'],
  ])(
    "prints the customer's order number in %s and copies it to the credit note (AUT-4910)",
    (locale, label) => {
      const original = snapshot(locale, { customer_order_number: 'PO-4910' });
      const credit = buildCreditNoteSnapshot({
        originalSnapshot: original,
        originalInvoiceId: 'inv-1',
        originalInvoiceNumber: 'RE-1',
        originalInvoiceDate: new Date('2026-04-07T12:00:00.000Z'),
        reason: 'Falscher Preis',
        creditDate: new Date('2026-04-07T12:00:00.000Z'),
        isFullCredit: true,
        lineSnapshots: [],
        committedAt: new Date('2026-04-07T12:00:00.000Z'),
      });

      expect(textOf(original)).toContain(`${label}: PO-4910`);
      expect(credit.customer_order_number).toBe('PO-4910');
      expect(
        invoiceText(toRenderableCreditNoteSnapshot(credit, 'GS-1', 'cn-1')!),
      ).toContain(`${label}: PO-4910`);
      expect(textOf(snapshot(locale))).not.toContain(label);
    },
  );

  it('prints the first registration of a sold car', () => {
    expect(
      textOf(snapshot('de', { first_registration_date: '2019-03-01' })),
    ).toContain('Erstzulassung: 01.03.2019');
  });

  it('keeps a snapshot from before the change free of empty labels', () => {
    const old = snapshot('de', {
      items: [item('oil', {})],
      order_number: undefined,
      mileage: undefined,
    });

    const text = textOf(old);

    expect(text).not.toMatch(
      /Auftragsnummer|Kilometerstand|Erstzulassung|Art\.-Nr\./,
    );
    expect(text).toContain('Motoröl 4,9 €');
  });

  it('prints the same information on the credit note of the lines', () => {
    const original = snapshot('de');
    const amounts = {
      originalItemId: 'oil',
      originalSnapshotItem: original.items[0],
      quantity: new Prisma.Decimal(1),
      net: new Prisma.Decimal(10),
      tax: new Prisma.Decimal(2),
      gross: new Prisma.Decimal(12),
    };
    const creditOf = (isAmountCredit: boolean) => {
      const frozen = buildCreditNoteSnapshot({
        originalSnapshot: original,
        originalInvoiceId: 'inv-1',
        originalInvoiceNumber: 'RE-1',
        originalInvoiceDate: new Date('2026-04-07T12:00:00.000Z'),
        reason: 'Falscher Preis',
        creditDate: new Date('2026-04-07T12:00:00.000Z'),
        isFullCredit: false,
        lineSnapshots: [
          buildCreditNoteLineSnapshot({ ...amounts, isAmountCredit }),
        ],
        committedAt: new Date('2026-04-07T12:00:00.000Z'),
      });
      return invoiceText(
        toRenderableCreditNoteSnapshot(frozen, 'GS-1', 'cn-1')!,
      );
    };

    const quantityCredit = creditOf(false);
    for (const value of [
      'Auftragsnummer: AU-2026-0042',
      'Kilometerstand: 45.200 km',
      `Art.-Nr.: ${LONG_PART_NUMBER}`,
      '1 l',
    ]) {
      expect(quantityCredit).toContain(value);
    }
    // A price reduction is "1 x amount", so it carries no unit of the article.
    const priceReduction = creditOf(true);
    expect(priceReduction).toContain(`Art.-Nr.: ${LONG_PART_NUMBER}`);
    expect(priceReduction).not.toContain('1 l');
  });

  describe('rendered with Typst', () => {
    let renderer: InvoicePdfRenderer;

    beforeAll(() => {
      installTypst();
      renderer = new InvoicePdfRenderer(new TypstRenderer());
    }, 180_000);

    it.each(['de' as const, 'en' as const])(
      'keeps long part numbers on the page over two pages in %s',
      async (locale) => {
        const items = Array.from({ length: 30 }, (_, index) =>
          item(`line-${index}`, {
            unit: 'l',
            part_number: `${'9'.repeat(70)}-${index}`,
          }),
        );
        const pdf = await renderer.render(
          'tenant-a',
          render(snapshot(locale, { items })),
          {},
        );

        const { pages } = await inspectPdf(pdf);
        expect(pages.length).toBeGreaterThanOrEqual(2);
        const printed = pages
          .map((page) => page.text)
          .join(' ')
          .replace(/[\s\u200b]/g, '');
        for (let index = 0; index < items.length; index += 1) {
          expect(printed).toContain(`${'9'.repeat(70)}-${index}`);
        }
        const runs = await textRuns(pdf);
        expect(runs.filter((run) => run.y < 0)).toEqual([]);
      },
      180_000,
    );
  });
});
