import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  isOpenItemOverdue,
  sumToMoney,
  overdueCentsOf,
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
    legal_entity_id: 'le-1',
    legal_entity: { name: 'Seller One' },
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

  it('is overdue when the earliest instalment is past, with the overdue part and next rate', () => {
    const view = toLegacyOpenItemView(
      row({
        remaining_amount: new Prisma.Decimal('600.00'),
        due_date: new Date('2026-12-15T00:00:00Z'),
        payload_json: {
          item_type: 'INVOICE',
          instalments: [
            { due_date: '2026-12-15', remaining_amount: '300.00' },
            { due_date: '2026-11-15', remaining_amount: '300.00' },
          ],
        },
      }),
      TODAY,
    );
    expect(view.overdue).toBe(true);
    expect(view.overdue_instalment_count).toBe(1);
    expect(view.instalments).toHaveLength(2);
    expect(view.overdue_amount).toBe('300.00');
    expect(view.due_date).toBe('2026-11-15');
    expect(view.next_due_date).toBe('2026-12-15');
    expect(view.instalments.map((entry) => entry.overdue)).toEqual([
      true,
      false,
    ]);
  });

  it('is not overdue while every instalment lies ahead, even if due_date is past', () => {
    const view = toLegacyOpenItemView(
      row({
        payload_json: {
          instalments: [{ due_date: '2026-12-20', remaining_amount: '70.00' }],
        },
      }),
      TODAY,
    );
    expect(view.overdue).toBe(false);
    expect(view.overdue_amount).toBe('0.00');
    expect(view.next_due_date).toBe('2026-12-20');
  });

  it('ignores a paid instalment (remaining 0.00) for overdue, count and next date', () => {
    const view = toLegacyOpenItemView(
      row({
        remaining_amount: new Prisma.Decimal('600.00'),
        payload_json: {
          instalments: [
            { due_date: '2026-11-15', remaining_amount: '0.00' },
            { due_date: '2026-12-15', remaining_amount: '600.00' },
          ],
        },
      }),
      TODAY,
    );
    expect(view.overdue).toBe(false);
    expect(view.overdue_instalment_count).toBe(0);
    expect(view.instalments).toHaveLength(1);
    expect(view.due_date).toBe('2026-12-15');
    expect(view.next_due_date).toBe('2026-12-15');
  });

  it('never marks instalments of a credit overdue', () => {
    const view = toLegacyOpenItemView(
      row({
        remaining_amount: new Prisma.Decimal('-100.00'),
        payload_json: {
          instalments: [
            { due_date: '2026-11-01', remaining_amount: '-100.00' },
          ],
        },
      }),
      TODAY,
    );
    expect(view.overdue).toBe(false);
    expect(view.overdue_instalment_count).toBe(0);
  });

  it('ignores a negative instalment of a receivable, like the SQL column does', () => {
    const view = toLegacyOpenItemView(
      row({
        remaining_amount: new Prisma.Decimal('600.00'),
        payload_json: {
          instalments: [
            { due_date: '2026-11-15', remaining_amount: '-100.00' },
            { due_date: '2026-12-20', remaining_amount: '700.00' },
          ],
        },
      }),
      TODAY,
    );
    expect(view.overdue).toBe(false);
    expect(view.overdue_instalment_count).toBe(0);
    expect(view.due_date).toBe('2026-12-20');
    expect(view.next_due_date).toBe('2026-12-20');
    expect(view.instalments.map((entry) => entry.overdue)).toEqual([
      false,
      false,
    ]);
  });

  it('shows the oldest of several overdue instalments, never a later date', () => {
    const view = toLegacyOpenItemView(
      row({
        due_date: new Date('2026-12-25T00:00:00Z'),
        payload_json: {
          instalments: [
            { due_date: '2026-12-25', remaining_amount: '10.00' },
            { due_date: '2026-11-25', remaining_amount: '30.00' },
            { due_date: '2026-10-25', remaining_amount: '30.00' },
          ],
        },
      }),
      TODAY,
    );
    expect(view.overdue).toBe(true);
    expect(view.due_date).toBe('2026-10-25');
  });

  it('falls back to the due date without instalments', () => {
    const view = toLegacyOpenItemView(row(), TODAY);
    expect(view.instalments).toEqual([]);
    expect(view.due_date).toBe('2026-10-14');
    expect(view.next_due_date).toBe('2026-10-14');
    expect(view.overdue).toBe(true);
    expect(view.days_overdue).toBe(52);
  });

  it('reports the whole remaining amount as overdue without instalments', () => {
    const view = toLegacyOpenItemView(row(), TODAY);
    expect(view.overdue_amount).toBe('70.00');
    expect(view.overdue_instalment_count).toBe(0);
    expect(csvLine({})).toMatch(/;Ja;52;14\.10\.2026;0;70,00$/);
    expect(csvLine({}, 'en')).toMatch(/;Yes;52;2026-10-14;0;70\.00$/);
  });

  it('uses the whole remaining amount when every instalment is paid', () => {
    const view = toLegacyOpenItemView(
      row({
        payload_json: {
          instalments: [{ due_date: '2026-11-15', remaining_amount: '0.00' }],
        },
      }),
      TODAY,
    );
    expect(view.overdue_amount).toBe('70.00');
  });

  it('reports 0.00 overdue for items that are not overdue and for credits', () => {
    for (const overrides of [
      { due_date: new Date(`${TODAY}T00:00:00Z`) },
      { due_date: null },
      { remaining_amount: new Prisma.Decimal('0.00') },
      { remaining_amount: new Prisma.Decimal('-70.00') },
    ]) {
      expect(toLegacyOpenItemView(row(overrides), TODAY).overdue_amount).toBe(
        '0.00',
      );
    }
  });

  it('lists the instalments in the CSV', () => {
    const line = legacyOpenItemCsvLine(
      toLegacyOpenItemView(
        row({
          payload_json: {
            instalments: [
              { due_date: '2026-11-15', remaining_amount: '30.00' },
              { due_date: '2026-12-15', remaining_amount: '40.00' },
            ],
          },
        }),
        TODAY,
      ),
      legacyOpenItemCsvLabels('en'),
    );
    expect(line.split(';')[4]).toBe('2026-11-15');
    expect(line.trimEnd().endsWith(';Yes;20;2026-12-15;1;30.00')).toBe(true);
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
    expect(csvLine({})).toMatch(/;Ja;52;14\.10\.2026;0;70,00$/);
    expect(csvLine({ remaining_amount: new Prisma.Decimal('-70.00') })).toMatch(
      /;Nein;0;14\.10\.2026;0;0,00$/,
    );
    expect(csvLine({}, 'en')).toMatch(/;Yes;52;2026-10-14;0;70\.00$/);
  });

  it('writes a German header with BOM, semicolons and translated columns', () => {
    expect(legacyOpenItemsCsvHeader(legacyOpenItemCsvLabels('de'))).toBe(
      '\uFEFFKunde;Art;Beleg;Belegdatum;Fällig;Währung;Ursprung;Rest;Überfällig;Tage überfällig;Nächste Fälligkeit;Überfällige Raten;Überfälliger Betrag\r\n',
    );
    expect(legacyOpenItemsCsvHeader(legacyOpenItemCsvLabels('en'))).toBe(
      '\uFEFFCustomer;Type;Document;Doc. date;Due;Currency;Original;Remaining;Overdue;Days overdue;Next due;Overdue instalments;Overdue amount\r\n',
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
      "Muster GmbH;Gutschrift;'=SUM(A1);30.09.2026;14.10.2026;EUR;-12,00;-12,00;Nein;0;14.10.2026;0;0,00",
    );
    expect(csvLine(overrides, 'en')).toBe(
      "Muster GmbH;Credit memo;'=SUM(A1);2026-09-30;2026-10-14;EUR;-12.00;-12.00;No;0;2026-10-14;0;0.00",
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
    ).toBe(
      '"A;B";Rechnung;OLD-001;30.09.2026;;EUR;120,00;70,00;Nein;0;;0;0,00',
    );
  });
});

describe('overdueCentsOf', () => {
  const row = (amount: string, instalments?: unknown) => ({
    remaining_amount: new Prisma.Decimal(amount),
    payload_json: instalments ? { instalments } : {},
  });
  const part = (due_date: string, remaining_amount = '300.00') => ({
    due_date,
    remaining_amount,
  });

  it('counts only past instalments, not the ones due today or later', () => {
    const instalments = [
      part('2026-05-31'),
      part('2026-06-01'),
      part('2026-07-01'),
    ];
    expect(overdueCentsOf(row('900.00', instalments), '2026-06-01')).toBe(
      30000n,
    );
  });

  it('counts the whole remaining amount without open instalments', () => {
    expect(overdueCentsOf(row('450.00'), '2026-06-01')).toBe(45000n);
    expect(
      overdueCentsOf(row('450.00', [part('2026-07-01', '0.00')]), '2026-06-01'),
    ).toBe(45000n);
  });
});
