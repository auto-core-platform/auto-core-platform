import { describe, expect, it, jest } from '@jest/globals';
import { CreditNoteStatus, InvoiceTaxMode, Prisma } from '@prisma/client';
import {
  prepareCollective,
  returnedPennyLine,
} from '../../invoices/collective/collective-invoice.spec.support.js';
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
async function revenue(
  dated: unknown[],
  reversed: unknown[],
  findInvoices: unknown = () => Promise.resolve([]),
) {
  const findMany = jest.fn(({ where }: CreditWhere) =>
    Promise.resolve(where.reversal_date ? reversed : dated),
  );
  const prisma = {
    site: {
      findMany: () =>
        Promise.resolve([{ id: 'site-1', timezone: 'Europe/Vienna' }]),
    },
    invoice: { findMany: findInvoices },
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

describe('DashboardRevenueService collective invoices (AUT-4537)', () => {
  const invoice = (origin: string | null) => ({
    id: 'invoice-1',
    origin,
    tax_mode: InvoiceTaxMode.STANDARD,
    workshop_order_id: null,
    vehicle_sale_id: null,
    cost_bearer: null,
    global_discount_type: null,
    global_discount_value: null,
    total_net: d('0.05'),
    total_tax: d('0.01'),
    total_gross: d('0.06'),
    items: [
      {
        id: '1',
        quantity: d('1'),
        unit_price: d('20.00'),
        line_total: d('20.00'),
        line_discount_type: null,
        line_discount_value: null,
        tax_rate: d('20'),
        non_revenue: null,
        catalog_item_id: 'part-1',
        workshop_task_line_item: null,
      },
    ],
  });

  async function parts(origin: string | null) {
    const { snapshot } = await prepareCollective({
      lines: [returnedPennyLine()],
    });
    const findMany = jest.fn(({ select }: { select: { snapshot?: true } }) =>
      Promise.resolve(
        select.snapshot ? [{ id: 'invoice-1', snapshot }] : [invoice(origin)],
      ),
    );
    const { result } = await revenue([], [], findMany);
    return { net: result.current.parts, calls: findMany.mock.calls.length };
  }

  it('counts the frozen net as parts', async () => {
    await expect(parts('COLLECTIVE_COUNTER')).resolves.toEqual({
      net: '0.05',
      calls: 4,
    });
  });

  it('loads no snapshot when there is no collective invoice', async () => {
    await expect(parts(null)).resolves.toEqual({ net: '20.00', calls: 2 });
  });
});
