import { describe, expect, it, jest } from '@jest/globals';
import { CreditNoteStatus, InvoiceTaxMode, Prisma } from '@prisma/client';
import { DashboardRevenueService } from './dashboard-revenue.service.js';

type CreditWhere = { where: { status: unknown; reversal_date?: unknown } };

const d = (value: string) => new Prisma.Decimal(value);

const note = {
  id: 'credit',
  total_net: d('10.00'),
  total_tax: d('2.00'),
  total_gross: d('12.00'),
  snapshot: null,
  original_invoice: {
    workshop_order_id: null,
    vehicle_sale_id: 'sale',
    cost_bearer: null,
    tax_mode: InvoiceTaxMode.STANDARD,
    total_tax: d('2.00'),
  },
  items: [
    {
      snapshot: { net: '10.00', tax: '2.00', gross: '12.00' },
      original_invoice_item: {},
    },
  ],
};

/** The credit note dated in the period, and, separately, those reversed in it. */
async function revenue(dated: unknown[], reversed: unknown[]) {
  const findMany = jest.fn(({ where }: CreditWhere) =>
    Promise.resolve(where.reversal_date ? reversed : dated),
  );
  const prisma = {
    site: {
      findMany: () =>
        Promise.resolve([{ id: 'site-1', timezone: 'Europe/Vienna' }]),
    },
    invoice: { findMany: () => Promise.resolve([]) },
    creditNote: { findMany },
  };
  const service = new DashboardRevenueService(
    prisma as never,
    { getTenantId: () => Promise.resolve('tenant-1') } as never,
    {
      listAuthorizedSiteIds: () => Promise.resolve(['site-1']),
    } as never,
  );
  const result = await service.summary();
  return { result, findMany };
}

describe('DashboardRevenueService credit notes (AUT-2954)', () => {
  it('counts a reversed note on its date and its reversal on the reversal day', async () => {
    const credited = await revenue([note], []);
    const reversed = await revenue([], [note]);

    expect(credited.result.current.total).toBe('-10.00');
    expect(reversed.result.current.total).toBe('10.00');
    expect(credited.findMany.mock.calls[0]?.[0].where.status).toEqual({
      in: [CreditNoteStatus.FINALIZED, CreditNoteStatus.REVERSED],
    });
  });
});
