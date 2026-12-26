import { describe, expect, it, jest } from '@jest/globals';
import { NotFoundException } from '@nestjs/common';
import { CostBearer, InvoiceStatus, Prisma } from '@prisma/client';
import {
  buildCostBearerGroups,
  OrderCostBearerSummaryService,
} from './order-cost-bearer-summary.service.js';

const planned = (costBearer: CostBearer, net: number) => ({
  costBearer,
  payerMissing: true,
  totals: {
    totalNet: new Prisma.Decimal(net),
    totalTax: new Prisma.Decimal(net * 0.2),
    totalGross: new Prisma.Decimal(net * 1.2),
  },
});

const invoice = (status: InvoiceStatus, gross: number) => ({
  status,
  cost_bearer: CostBearer.CUSTOMER,
  total_net: new Prisma.Decimal(gross / 1.2),
  total_tax: new Prisma.Decimal(gross - gross / 1.2),
  total_gross: new Prisma.Decimal(gross),
});

describe('buildCostBearerGroups', () => {
  it('uses the planned amount without an invoice and reports the missing payer', () => {
    expect(
      buildCostBearerGroups([planned(CostBearer.WARRANTY, 200)], []),
    ).toMatchObject([
      { cost_bearer: 'WARRANTY', total_gross: '240.00', payer_missing: true },
    ]);
  });

  it('adds what has no invoice yet and does not count cancelled ones', () => {
    const [group] = buildCostBearerGroups(
      [planned(CostBearer.CUSTOMER, 10)],
      [invoice(InvoiceStatus.CANCELLED, 50), invoice(InvoiceStatus.DRAFT, 120)],
    );
    expect(group.total_gross).toBe('132.00');
  });

  it('does not count a fully credited invoice or one an earlier billing round issued', () => {
    const [group] = buildCostBearerGroups(
      [planned(CostBearer.CUSTOMER, 100)],
      [
        { ...invoice(InvoiceStatus.ISSUED, 50), fully_credited_at: new Date() },
        { ...invoice(InvoiceStatus.ISSUED, 60), billing_round: 0 },
      ],
      1,
    );
    expect(group.total_gross).toBe('120.00');
  });

  it('keeps an open draft of an earlier billing round in the amount', () => {
    const [group] = buildCostBearerGroups(
      [],
      [{ ...invoice(InvoiceStatus.DRAFT, 120), billing_round: 0 }],
      1,
    );
    expect(group.total_gross).toBe('120.00');
  });

  it('is empty for an order without lines and invoices', () => {
    expect(buildCostBearerGroups([], [])).toEqual([]);
  });
});

describe('OrderCostBearerSummaryService', () => {
  it('answers 404 for an order outside the authorized sites', async () => {
    const tx = { workshopOrder: { findFirst: jest.fn(async () => null) } };
    const service = new OrderCostBearerSummaryService(
      {
        $transaction: (run: (client: unknown) => unknown) => run(tx),
      } as never,
      { getTenantId: async () => 't1' } as never,
      { listAuthorizedSiteIds: async () => ['s1'] } as never,
    );
    await expect(service.getSummary('order-1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});

describe('order with two warranty payers (AUT-4587)', () => {
  const line = (id: string) => ({
    id,
    type: 'LABOR',
    description: id,
    quantity: new Prisma.Decimal(1),
    unit_price: new Prisma.Decimal(100),
    part_execution_status: null,
    catalog_item_id: null,
    cost_bearer: null,
    customer_share_pct: null,
    parts_reservations: [],
  });
  const task = (id: string, payer: string | null) => ({
    id,
    createdAt: new Date('2026-01-01T00:00:00Z'),
    cost_bearer: CostBearer.WARRANTY,
    payer_customer_id: payer,
    warranty_claim_id: null,
    line_items: [line(`line-${id}`)],
  });
  const issued = (taskId: string, payer: string, net: number) => ({
    status: InvoiceStatus.ISSUED,
    cost_bearer: CostBearer.WARRANTY,
    customer_id: payer,
    billing_round: 0,
    fully_credited_at: null,
    total_net: new Prisma.Decimal(net),
    total_tax: new Prisma.Decimal(net * 0.2),
    total_gross: new Prisma.Decimal(net * 1.2),
    items: [{ workshop_task_line_item_id: `line-${taskId}` }],
  });

  async function summary(
    invoices: ReturnType<typeof issued>[],
    settingPayer: string | null,
  ) {
    const order = {
      id: 'wo-1',
      site_id: 's1',
      customer_id: 'cust-1',
      vehicle_id: 'veh-1',
      billing_round: 0,
      invoices,
      vehicle: { make_brand_id: null },
      tasks: [task('t1', null), task('t2', 'maker')],
    };
    const tx = {
      workshopOrder: { findFirst: jest.fn(async () => order) },
      warrantyClaimLine: { findMany: jest.fn(async () => []) },
      invoice: { findMany: jest.fn(async () => invoices) },
      financeSettings: {
        findFirst: jest.fn(async () => ({ split_invoicing_enabled: true })),
      },
      site: {
        findFirst: jest.fn(async () => ({
          legal_entity_id: 'le-1',
          legal_entity: null,
        })),
      },
      legalEntity: { findFirst: jest.fn(async () => null) },
      revenueGroup: { findMany: jest.fn(async () => []) },
      vehicleParty: { findMany: jest.fn(async () => []) },
      warrantyApprovalRequest: { findMany: jest.fn(async () => []) },
      customer: { findMany: jest.fn(async () => []) },
      costBearerPayer: {
        findMany: jest.fn(async () =>
          settingPayer
            ? [
                {
                  cost_bearer: CostBearer.WARRANTY,
                  brand_id: null,
                  legal_entity_id: null,
                  payer_customer_id: settingPayer,
                  labor_price_group: null,
                },
              ]
            : [],
        ),
      },
    };
    const service = new OrderCostBearerSummaryService(
      {
        $transaction: (run: (client: unknown) => unknown) => run(tx),
      } as never,
      { getTenantId: async () => 't1' } as never,
      { listAuthorizedSiteIds: async () => ['s1'] } as never,
    );
    return (await service.getSummary('wo-1')).groups;
  }

  const both = [issued('t1', 'insurer', 150), issued('t2', 'maker', 100)];

  it.each([
    ['changed', 'maker'],
    ['gone', null],
  ])(
    'WHEN the proposal %s after both were issued THEN only the invoices are counted',
    async (_case, settingPayer) => {
      await expect(summary(both, settingPayer)).resolves.toMatchObject([
        {
          cost_bearer: 'WARRANTY',
          total_net: '250.00',
          payer_missing: false,
        },
      ]);
    },
  );

  it('WHEN one task has no invoice yet THEN it is added to the issued one', async () => {
    await expect(
      summary([issued('t1', 'insurer', 150)], 'maker'),
    ).resolves.toMatchObject([{ total_net: '250.00' }]);
  });
});
