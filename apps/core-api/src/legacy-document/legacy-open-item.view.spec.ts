import { Prisma } from '@prisma/client';
import {
  isOpenItemOverdue,
  LEGACY_OPEN_ITEMS_CSV_HEADER,
  legacyOpenItemCsvLine,
  sumToMoney,
  toLegacyOpenItemView,
  type LegacyOpenItemRow,
} from './legacy-open-item.view.js';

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
    expect(view.overdue_amount).toBe('300.00');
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

  it('falls back to the due date without instalments', () => {
    const view = toLegacyOpenItemView(row(), TODAY);
    expect(view.instalments).toEqual([]);
    expect(view.next_due_date).toBe('2026-10-14');
    expect(view.overdue).toBe(true);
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
    );
    expect(line.trimEnd().endsWith(',true,2026-12-15,1/2,30.00')).toBe(true);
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

  it('marks a positive past-due item as overdue in the CSV and a credit as not', () => {
    const csvOverdue = (remaining: string) =>
      legacyOpenItemCsvLine(
        toLegacyOpenItemView(
          row({ remaining_amount: new Prisma.Decimal(remaining) }),
          TODAY,
        ),
      )
        .trimEnd()
        .split(',');
    expect(csvOverdue('70.00')[8]).toBe('true');
    expect(csvOverdue('-70.00')[8]).toBe('false');
  });

  it('exports a CSV with signed amounts and neutralised formula text', () => {
    const line = legacyOpenItemCsvLine(
      toLegacyOpenItemView(
        row({
          doc_no: '=SUM(A1)',
          gross_total: new Prisma.Decimal('-12.00'),
          remaining_amount: new Prisma.Decimal('-12.00'),
        }),
        TODAY,
      ),
    );
    expect(LEGACY_OPEN_ITEMS_CSV_HEADER).toBe(
      'customer,doc_type,doc_no,doc_date,due_date,currency,original_amount,remaining_amount,overdue,next_due_date,overdue_instalments,overdue_amount\n',
    );
    expect(line).toBe(
      "Muster GmbH,INVOICE,'=SUM(A1),2026-09-30,2026-10-14,EUR,-12.00,-12.00,false,2026-10-14,0/0,0.00\n",
    );
  });
});
