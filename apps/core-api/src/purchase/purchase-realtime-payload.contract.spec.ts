import { describe, expect, it, vi } from 'vitest';
import {
  buildAllModelsHandlers,
  runWithTenant,
  TENANT_ID,
} from '../prisma/prisma-dashboard-realtime.spec.support.js';

const ALLOWED_KEYS = ['action', 'entityId', 'siteId', 'status', 'type'];

const SENSITIVE_ROW = {
  id: 'row-1',
  site_id: 'site-1',
  status: 'OPEN',
  name: 'Supplier GmbH',
  email: 'supplier@example.com',
  iban: 'AT611904300234573201',
  total_gross: '1190.00',
  invoice_number: 'ER-2026-1',
  order_number: 'PO-2026-1',
};

describe('purchase realtime payloads carry only ids, status and siteId (AUT-2508)', () => {
  it.each([
    ['PurchaseOrder', 'PURCHASE_ORDER'],
    ['PurchaseInvoice', 'PURCHASE_INVOICE'],
    ['Vendor', 'VENDOR'],
  ])('%s events', async (model, type) => {
    const { handlers, emitEntityUpdated } = buildAllModelsHandlers();

    await runWithTenant(() =>
      handlers.create.call(undefined, {
        model,
        args: { data: {} },
        query: vi.fn().mockResolvedValue(SENSITIVE_ROW),
      }),
    );
    await runWithTenant(() =>
      handlers.updateMany.call(
        {
          [model.charAt(0).toLowerCase() + model.slice(1)]: {
            findMany: vi.fn().mockResolvedValue([{ id: 'row-2' }]),
          },
        },
        {
          model,
          args: { where: { id: 'row-2' } },
          query: vi.fn().mockResolvedValue({ count: 1 }),
        },
      ),
    );

    const payloads = emitEntityUpdated.mock.calls as [
      string,
      Record<string, unknown>,
    ][];
    expect(payloads).toHaveLength(2);
    for (const [tenantId, payload] of payloads) {
      expect(tenantId).toBe(TENANT_ID);
      expect(payload.type).toBe(type);
      expect(typeof payload.entityId).toBe('string');
      expect(
        Object.keys(payload)
          .sort()
          .filter((key) => !ALLOWED_KEYS.includes(key)),
      ).toEqual([]);
    }
  });
});
