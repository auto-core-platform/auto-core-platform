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
      ).trimEnd();
    expect(csvOverdue('70.00').endsWith(',true')).toBe(true);
    expect(csvOverdue('-70.00').endsWith(',false')).toBe(true);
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
      'customer,doc_type,doc_no,doc_date,due_date,currency,original_amount,remaining_amount,overdue\n',
    );
    expect(line).toBe(
      "Muster GmbH,INVOICE,'=SUM(A1),2026-09-30,2026-10-14,EUR,-12.00,-12.00,false\n",
    );
  });
});
