import { jest } from '@jest/globals';
import {
  diffDraftLines,
  executeRegenerateDraftInvoice,
} from './invoice-draft-staleness.helpers.js';

const item = (id: string | null, description: string, unit = 100) => ({
  workshop_task_line_item_id: id,
  description,
  quantity: 1,
  unit_price: unit,
  tax_rate: 20,
  is_shop_supplies: false,
});

const line = (id: string, description: string, unit = 100) => ({
  id,
  description,
  quantity: 1,
  unit_price: unit,
  tax_rate: 20,
});

describe('diffDraftLines', () => {
  it('reports no change when draft and order lines match', () => {
    expect(diffDraftLines([item('a', 'Labor')], [line('a', 'Labor')])).toEqual({
      added: [],
      removed: [],
      changed: [],
    });
  });

  it('reports added, removed and changed lines', () => {
    const changes = diffDraftLines(
      [item('a', 'Labor'), item('b', 'Old part')],
      [line('a', 'Labor', 120), line('c', 'Loaner car', 50)],
    );
    expect(changes).toEqual({
      added: ['Loaner car'],
      removed: ['Old part'],
      changed: ['Labor'],
    });
  });
});

describe('executeRegenerateDraftInvoice estimate gate (AUT-3894)', () => {
  it('refuses a never approved estimate without limit cover or a recorded reason', async () => {
    const find = (value: unknown) =>
      jest.fn<() => Promise<unknown>>().mockResolvedValue(value);
    const tx = {
      $queryRaw: find([{ id: 'inv-1' }]),
      invoice: {
        findFirst: find({
          id: 'inv-1',
          status: 'DRAFT',
          site_id: 'site-1',
          workshop_order_id: 'order-1',
          items: [],
        }),
      },
      workshopOrder: {
        findFirst: find({
          id: 'order-1',
          status: 'COMPLETED',
          customer_id: 'customer-1',
          site_id: 'site-1',
          tasks: [],
        }),
      },
      workshopEstimate: {
        findFirst: find({
          estimate_number: 'KV-2026-0004',
          site_id: 'site-1',
          versions: [{ status: 'DRAFT', sent_at: null }],
        }),
      },
      auditLog: { findFirst: find(null) },
      invoiceItem: { deleteMany: jest.fn() },
    };

    await expect(
      executeRegenerateDraftInvoice(tx as any, {
        tenantId: 'tenant-1',
        invoiceId: 'inv-1',
      }),
    ).rejects.toMatchObject({
      response: { code: 'WORKSHOP_ESTIMATE_NOT_APPROVED' },
    });
    expect(tx.invoiceItem.deleteMany).not.toHaveBeenCalled();
  });
});
