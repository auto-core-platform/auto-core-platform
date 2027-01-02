import { describe, expect, it } from 'vitest';
import { CustomerType, WorkshopLineItemType } from '@prisma/client';
import { I18N_TRANSLATION_BUNDLE_VERSION } from '../common/i18n/display-language.js';
import {
  loadPdfLocaleJson,
  pdfLocaleString,
} from '../common/i18n/pdf-locale-test-helpers.js';
import type { TypstBlock } from '../pdf-typst/typst-document.js';
import { buildWorkshopEstimateDocument } from './workshop-estimate-pdf.document.js';
import {
  buildWorkshopEstimateValidityWindow,
  formatWorkshopEstimateValidUntil,
  type WorkshopEstimateSnapshot,
} from './workshop-estimate-snapshot.js';
import {
  buildEstimateSnapshot,
  ESTIMATE_ISSUED_AT,
  estimateBrandingFixture,
} from './workshop-estimate.spec.support.js';

const COMPANY = {
  type: CustomerType.COMPANY,
  company_name: 'Flotte Test GmbH',
  first_name: 'Anna',
  last_name: 'Beispiel',
  email: 'fleet@example.test',
  phone: null,
  vat_id: 'ATU12345678',
  address_street: 'Hauptstraße 2',
  address_city: 'Graz',
  address_zip: '8010',
  address_country: 'AT',
};

const build = (snapshot: WorkshopEstimateSnapshot, logoPng?: Buffer) =>
  buildWorkshopEstimateDocument({ tenantId: 'tenant-a', snapshot, logoPng });

/** The content blocks, with those nested in boxes, columns and keeps unwrapped. */
const flatten = (blocks: TypstBlock[]): TypstBlock[] =>
  blocks.flatMap((block) => {
    if (block.type === 'columns') return flatten(block.columns.flat());
    if (block.type === 'box' || block.type === 'keep')
      return flatten(block.blocks);
    return [block];
  });

const blocksOf = (snapshot: WorkshopEstimateSnapshot) =>
  flatten(build(snapshot).snapshot.blocks);

/** The blocks as searchable text, with non-breaking spaces written as spaces. */
const textOf = (snapshot: WorkshopEstimateSnapshot) =>
  JSON.stringify(blocksOf(snapshot)).replace(/\u00a0|\u202f/g, ' ');

const linesTable = (snapshot: WorkshopEstimateSnapshot) => {
  const table = blocksOf(snapshot).find((block) => block.type === 'table');
  if (table?.type !== 'table') throw new Error('estimate without lines table');
  return table;
};

describe('buildWorkshopEstimateDocument', () => {
  it('prints title, number, version, exact expiry, order, odometer and issue date', () => {
    const { validUntil } =
      buildWorkshopEstimateValidityWindow(ESTIMATE_ISSUED_AT);
    const text = textOf(buildEstimateSnapshot());

    for (const expected of [
      'Kostenvoranschlag',
      'KV-2026-0001 · Version 1',
      'Gültig bis',
      `${formatWorkshopEstimateValidUntil(validUntil)} Uhr`,
      'WO-2026-0007',
      `${new Intl.NumberFormat('de-AT').format(98450).replace(/\s/g, ' ')} km`,
      '10.10.2026',
    ]) {
      expect(text).toContain(expected);
    }
  });

  it('AUT-4906: prints the contact after the order number only when the snapshot names one', () => {
    const order = { order_number: 'WO-2026-0007', odometer: 98450 };
    const withContact = (documentLocale: 'de' | 'en') =>
      textOf(
        buildEstimateSnapshot({
          documentLocale,
          order: { ...order, service_advisor: 'Eva Berger' },
        }),
      );

    expect(withContact('de')).toMatch(
      /WO-2026-0007.{0,40}Ansprechpartner.{0,20}Eva Berger/,
    );
    expect(withContact('en')).toMatch(/Contact.{0,20}Eva Berger/);
    expect(textOf(buildEstimateSnapshot({ order }))).not.toContain(
      'Ansprechpartner',
    );
  });

  it('labels every page footer with the estimate number, version and page numbers', () => {
    expect(build(buildEstimateSnapshot()).snapshot.footer).toEqual({
      label: 'Kostenvoranschlag KV-2026-0001 · Version 1',
      page_numbers: true,
    });
  });

  it('prints the frozen legal paragraphs as stored, with the free-of-charge sentence only while free', () => {
    const free = buildEstimateSnapshot();
    const texts = blocksOf(free).flatMap((block) =>
      block.type === 'text' ? [block.text] : [],
    );

    expect(texts).toEqual(expect.arrayContaining(free.legal.paragraphs));
    expect(textOf(free)).toContain(
      'Die Erstellung dieses Kostenvoranschlags ist für Sie kostenlos.',
    );
    expect(
      textOf(buildEstimateSnapshot({ freeOfCharge: false })),
    ).not.toContain('ist für Sie kostenlos');
  });

  it('keeps the legal copy within the approved wording', () => {
    const text = textOf(buildEstimateSnapshot());

    expect(text).not.toMatch(/digital signiert/i);
    expect(text).not.toMatch(/Preiserhöhung|Preissteigerung/i);
    expect(text).toContain('unverbindlich');
  });

  it('prints gross amounts with totals and a tax breakdown for a private customer', () => {
    const snapshot = buildEstimateSnapshot();
    const text = textOf(snapshot);

    expect(snapshot.document.price_display).toBe('GROSS');
    expect(text).toContain('Betrag brutto');
    expect(text).toContain('Gesamtbetrag brutto');
    expect(text).toContain('216,00 €');
    expect(text).toContain('USt-Satz');
    expect(text).not.toContain('Einzelpreis netto');
  });

  it('prints net amounts with the VAT lines for a company customer', () => {
    const snapshot = buildEstimateSnapshot({ customer: COMPANY });
    const text = textOf(snapshot);

    expect(snapshot.document.price_display).toBe('NET_WITH_VAT');
    for (const expected of [
      'Einzelpreis netto',
      'Betrag netto',
      'Flotte Test GmbH',
      'UID: ATU12345678',
      'Gesamtbetrag brutto',
    ]) {
      expect(text).toContain(expected);
    }
  });

  it('AUT-1168: prints salutation, title, name and suffix in the customer block', () => {
    const base = buildEstimateSnapshot();
    const snapshot = buildEstimateSnapshot({
      customer: {
        ...base.customer,
        first_name: 'Max',
        last_name: 'Muster',
        salutation: 'MR',
        title: 'Dr.',
        title_suffix: 'BSc',
      },
    });

    expect(textOf(snapshot)).toContain('Herrn Dr. Max Muster, BSc');
  });

  it('AUT-1168: prints the plain name when no salutation fields are set', () => {
    const snapshot = buildEstimateSnapshot();
    const { first_name, last_name } = snapshot.customer;

    expect(textOf(snapshot)).toContain(`${first_name} ${last_name}`);
    expect(textOf(snapshot)).not.toContain(`${last_name},`);
  });

  it('AUT-2994: prints a company without a contact person exactly once', () => {
    const base = buildEstimateSnapshot();
    const snapshot = {
      ...base,
      customer: {
        ...base.customer,
        type: CustomerType.COMPANY,
        company_name: 'Muster Taxi KG',
        first_name: '',
        last_name: '',
      },
    };

    expect(textOf(snapshot).split('Muster Taxi KG')).toHaveLength(2);
  });

  it('keeps markup in customer and line text literal', () => {
    const base = buildEstimateSnapshot();
    const hostile = '<script>alert(1)</script> #panic("x")';
    const snapshot = buildEstimateSnapshot({
      customer: { ...base.customer, first_name: hostile },
      lines: [{ ...base.lines[0], description: hostile }],
    });
    const blocks = blocksOf(snapshot);

    expect(linesTable(snapshot).rows[0]?.cells[1]).toContain(hostile);
    expect(
      blocks.some(
        (block) => block.type === 'text' && block.text.includes(hostile),
      ),
    ).toBe(true);
  });

  it('carries the logo only when a frozen logo is pinned', () => {
    const logo = Buffer.from('logo');
    expect(build(buildEstimateSnapshot(), logo).logoPng).toBeUndefined();

    const pinned = buildEstimateSnapshot({
      branding: {
        ...estimateBrandingFixture,
        logo: {
          asset_id: 'asset-1',
          bucket: 'brand-assets',
          key: 'logos/asset-1.png',
          generation: '17',
          sha256: 'a'.repeat(64),
          mime_type: 'image/png',
          width: 120,
          height: 40,
        },
      },
    });
    const document = build(pinned, logo);
    expect(document.logoPng).toBe(logo);
    expect(document.snapshot.branding.logo).toEqual({ sha256: 'a'.repeat(64) });
  });

  it('right-aligns the number columns with their headers and fixes the widths', () => {
    const gross = linesTable(buildEstimateSnapshot()).columns;
    const net = linesTable(
      buildEstimateSnapshot({ customer: COMPANY }),
    ).columns;

    expect(gross.map((column) => column.align)).toEqual([
      'left',
      'left',
      'right',
      'right',
      'right',
    ]);
    expect(net).toHaveLength(6);
    for (const columns of [gross, net]) {
      expect(columns.filter((column) => column.width_mm === null)).toHaveLength(
        1,
      );
    }
  });

  it.each([
    [WorkshopLineItemType.LABOR, '1.2', '1,2 Std.'],
    [WorkshopLineItemType.LABOR, '1.333', '1,333 Std.'],
    [WorkshopLineItemType.LABOR, '12.345', '12,345 Std.'],
    [WorkshopLineItemType.PART, '1.2', '1,2'],
    [WorkshopLineItemType.PART, '1.333', '1,333'],
    [WorkshopLineItemType.PART, '12.345', '12,345'],
  ])(
    'prints %s quantity %s in the quantity column',
    (type, quantity, printed) => {
      const base = buildEstimateSnapshot();
      const table = linesTable(
        buildEstimateSnapshot({
          lines: [{ ...base.lines[0], type, quantity }],
        }),
      );

      expect(table.columns[2]?.label).toBe('Menge');
      expect(table.rows[0]?.cells[2]).toBe(printed);
    },
  );

  it('prints a free line as "kostenlos" instead of an amount (AUT-4775)', () => {
    const base = buildEstimateSnapshot();
    const table = linesTable(
      buildEstimateSnapshot({
        lines: [
          {
            ...base.lines[0],
            unit_price: '0.00',
            net: '0.00',
            tax: '0.00',
            gross: '0.00',
            is_free_of_charge: true,
          },
        ],
      }),
    );

    const cells = table.rows[0]?.cells.join(' | ');
    expect(cells).toContain('kostenlos');
    expect(cells).not.toContain('0,00');
  });

  it('takes German presentation labels from pdf.json', () => {
    const de = loadPdfLocaleJson('de');
    const text = textOf(buildEstimateSnapshot({ documentLocale: 'de' }));

    for (const key of [
      'estimate.title',
      'estimate.dateLabel',
      'estimate.validUntilLabel',
      'estimate.providerLabel',
      'estimate.customerLabel',
      'estimate.lineDescriptionHeader',
    ] as const) {
      expect(text).toContain(pdfLocaleString(de, key));
    }
  });

  it('takes English presentation labels and the German notice from pdf.json', () => {
    const en = loadPdfLocaleJson('en');
    const text = textOf({
      ...buildEstimateSnapshot({ documentLocale: 'en' }),
      document_locale: 'en',
      format_locale: 'de-AT',
      translation_bundle_version: I18N_TRANSLATION_BUNDLE_VERSION,
      legal_text_version: null,
    });

    for (const key of [
      'estimate.title',
      'estimate.dateLabel',
      'estimate.providerLabel',
      'estimate.customerLabel',
      'estimate.lineDescriptionHeader',
      'legal.authoritativeGermanNotice',
    ] as const) {
      expect(text).toContain(pdfLocaleString(en, key));
    }
  });

  it('prints the English translation, then the German original, with written-out dates (AUT-3884)', () => {
    const snapshot = buildEstimateSnapshot({ documentLocale: 'en' });
    const text = textOf({ ...snapshot, document_locale: 'en' });
    const translation = snapshot.legal_en!;

    const englishAt = text.indexOf(translation.paragraphs[0]);
    const germanAt = text.indexOf(snapshot.legal.paragraphs[0]);
    expect(englishAt).toBeGreaterThan(-1);
    expect(germanAt).toBeGreaterThan(englishAt);
    expect(text).toContain('German version (authoritative)');
    expect(text).toContain('(Vienna time)');
    expect(text).not.toContain('(local time)');
  });
});
