import { Prisma } from '@prisma/client';
import {
  isOpenItemOverdue,
  legacyOpenItemsCsv,
  toLegacyOpenItemView,
  totalOpenItems,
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
  });

  it('keeps an unknown due date visible as null', () => {
    const view = toLegacyOpenItemView(row({ due_date: null }), TODAY);
    expect(view.due_date).toBeNull();
    expect(view.overdue).toBe(false);
  });

  it('sums signed remaining amounts per customer and overall', () => {
    const items = [
      toLegacyOpenItemView(row(), TODAY),
      toLegacyOpenItemView(
        row({
          id: 'doc-2',
          doc_no: 'OLD-C01',
          gross_total: new Prisma.Decimal('-12.00'),
          remaining_amount: new Prisma.Decimal('-12.00'),
          payload_json: { item_type: 'CREDIT_MEMO' },
        }),
        TODAY,
      ),
      toLegacyOpenItemView(
        row({
          id: 'doc-3',
          customer_id: 'c2',
          customer: {
            id: 'c2',
            company_name: null,
            first_name: 'Eva',
            last_name: 'Test',
          },
          remaining_amount: new Prisma.Decimal('0.50'),
        }),
        TODAY,
      ),
    ];
    const totals = totalOpenItems(items);
    expect(totals.remaining_amount).toBe('58.50');
    expect(totals.by_customer).toEqual([
      {
        customer_id: 'c1',
        customer_name: 'Muster GmbH',
        count: 2,
        remaining_amount: '58.00',
      },
      {
        customer_id: 'c2',
        customer_name: 'Eva Test',
        count: 1,
        remaining_amount: '0.50',
      },
    ]);
  });

  it('exports a CSV with signed amounts and neutralised formula text', () => {
    const csv = legacyOpenItemsCsv([
      toLegacyOpenItemView(
        row({
          doc_no: '=SUM(A1)',
          gross_total: new Prisma.Decimal('-12.00'),
          remaining_amount: new Prisma.Decimal('-12.00'),
        }),
        TODAY,
      ),
    ]);
    const [header, line] = csv.split('\n');
    expect(header).toBe(
      'customer,doc_type,doc_no,doc_date,due_date,currency,original_amount,remaining_amount,overdue',
    );
    expect(line).toBe(
      "Muster GmbH,INVOICE,'=SUM(A1),2026-09-30,2026-10-14,EUR,-12.00,-12.00,true",
    );
  });
});
