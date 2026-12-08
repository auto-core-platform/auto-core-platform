import { Prisma } from '@prisma/client';
import {
  isOpenItemOverdue,
  sumToMoney,
  toLegacyOpenItemView,
  type LegacyOpenItemRow,
} from './legacy-open-item.view.js';
import {
  legacyOpenItemCsvLabels,
  legacyOpenItemCsvLine,
  legacyOpenItemsCsvHeader,
} from './legacy-open-item-csv.js';

const TODAY = '2026-12-05';

function row(overrides: Partial<LegacyOpenItemRow> = {}): LegacyOpenItemRow {
  return {
    id: 'doc-1',
    doc_no: 'OLD-001',
    doc_date: new Date('2026-09-30T00:00:00Z'),
    due_date: new Date('2026-10-14T00:00:00Z'),
    currency: 'EUR',
    gross_total: new Prisma.Decimal('120.00'),
    remaining_amount: new Prisma.Decimal('70.00'),
    customer_id: 'c1',
    customer: {
      id: 'c1',
      company_name: 'Muster GmbH',
      first_name: null,
      last_name: null,
    },
    payload_json: { item_type: 'INVOICE' },
    legal_hold: false,
    ...overrides,
  };
}

describe('legacy open item view', () => {
  it('flags only items with a balance and a past due date as overdue', () => {
    expect(isOpenItemOverdue('2026-12-04', '10.00', TODAY)).toBe(true);
    expect(isOpenItemOverdue(TODAY, '10.00', TODAY)).toBe(false);
    expect(isOpenItemOverdue(null, '10.00', TODAY)).toBe(false);
    expect(isOpenItemOverdue('2026-01-01', '0.00', TODAY)).toBe(false);
    expect(isOpenItemOverdue('2026-01-01', '-120.00', TODAY)).toBe(false);
  });

  it('keeps an unknown due date visible as null', () => {
    const view = toLegacyOpenItemView(row({ due_date: null }), TODAY);
    expect(view.due_date).toBeNull();
    expect(view.overdue).toBe(false);
  });

  it('formats database sums as two-decimal money, zero when empty', () => {
    expect(sumToMoney(new Prisma.Decimal('-58.5'))).toBe('-58.50');
    expect(sumToMoney(null)).toBe('0.00');
  });

  const csvLine = (
    overrides: Partial<LegacyOpenItemRow>,
    language: 'de' | 'en' = 'de',
  ) =>
    legacyOpenItemCsvLine(
      toLegacyOpenItemView(row(overrides), TODAY),
      legacyOpenItemCsvLabels(language),
    ).trimEnd();

  it('marks a positive past-due item as overdue in the CSV and a credit as not', () => {
    expect(csvLine({}).endsWith(';Ja')).toBe(true);
    expect(
      csvLine({ remaining_amount: new Prisma.Decimal('-70.00') }).endsWith(
        ';Nein',
      ),
    ).toBe(true);
    expect(csvLine({}, 'en').endsWith(';Yes')).toBe(true);
  });

  it('writes a German header with BOM, semicolons and translated columns', () => {
    expect(legacyOpenItemsCsvHeader(legacyOpenItemCsvLabels('de'))).toBe(
      '\uFEFFKunde;Art;Beleg;Belegdatum;Fällig;Währung;Ursprung;Rest;Überfällig\r\n',
    );
    expect(legacyOpenItemsCsvHeader(legacyOpenItemCsvLabels('en'))).toBe(
      '\uFEFFCustomer;Type;Document;Doc. date;Due;Currency;Original;Remaining;Overdue\r\n',
    );
  });

  it('exports German dates, decimal commas, translated types and neutralised formula text', () => {
    const overrides = {
      doc_no: '=SUM(A1)',
      payload_json: { item_type: 'CREDIT_MEMO' },
      gross_total: new Prisma.Decimal('-12.00'),
      remaining_amount: new Prisma.Decimal('-12.00'),
    };
    expect(csvLine(overrides)).toBe(
      "Muster GmbH;Gutschrift;'=SUM(A1);30.09.2026;14.10.2026;EUR;-12,00;-12,00;Nein",
    );
    expect(csvLine(overrides, 'en')).toBe(
      "Muster GmbH;Credit memo;'=SUM(A1);2026-09-30;2026-10-14;EUR;-12.00;-12.00;No",
    );
  });

  it('leaves the due date empty and quotes a customer containing a semicolon', () => {
    expect(
      csvLine({
        due_date: null,
        customer: {
          id: 'c1',
          company_name: 'A;B',
          first_name: null,
          last_name: null,
        },
      }),
    ).toBe('"A;B";Rechnung;OLD-001;30.09.2026;;EUR;120,00;70,00;Nein');
  });
});
