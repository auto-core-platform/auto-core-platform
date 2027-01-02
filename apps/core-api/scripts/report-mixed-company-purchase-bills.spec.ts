import { describe, expect, it, vi } from 'vitest';
import { reportMixedCompanyBills } from './report-mixed-company-purchase-bills.js';

const line = (entity: string | null, order: string) => ({
  purchase_order_item: {
    catalog_item: { name: 'Oil filter' },
    purchase_order: {
      order_number: order,
      site: entity ? { legal_entity_id: entity } : null,
    },
  },
});

const bill = (
  id: string,
  company: string | null,
  lines: ReturnType<typeof line>[],
) => ({
  id,
  tenant_id: 't-1',
  invoice_number: `ER-${id}`,
  vendor_invoice_number: `RE-${id}`,
  status: 'POSTED',
  legal_entity_id: company,
  lines,
});

describe('reportMixedCompanyBills (AUT-4592)', () => {
  it('WHEN bills hold lines of another company THEN only those bills are listed, read-only', async () => {
    const findMany = vi
      .fn()
      .mockResolvedValue([
        bill('1', 'le-a', [line('le-a', 'PO-1'), line('le-b', 'PO-2')]),
        bill('2', 'le-a', [line('le-a', 'PO-3'), line(null, 'PO-4')]),
        bill('3', null, [line('le-a', 'PO-5'), line('le-b', 'PO-6')]),
        bill('4', null, [line('le-b', 'PO-7')]),
      ]);
    const store = { purchaseInvoice: { findMany } };

    const mixed = await reportMixedCompanyBills(store);

    expect(mixed.map((b) => [b.billId, b.lines])).toEqual([
      ['1', ['Oil filter (PO-2)']],
      ['3', ['Oil filter (PO-5)', 'Oil filter (PO-6)']],
    ]);
    expect(Object.keys(store.purchaseInvoice)).toEqual(['findMany']);
  });

  it('WHEN no bill is mixed THEN the list is empty', async () => {
    const mixed = await reportMixedCompanyBills({
      purchaseInvoice: { findMany: vi.fn().mockResolvedValue([]) },
    });

    expect(mixed).toEqual([]);
  });
});
