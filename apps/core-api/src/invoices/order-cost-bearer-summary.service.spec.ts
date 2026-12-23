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

  it('lets the invoice win over the planned amount and does not count cancelled ones', () => {
    const [group] = buildCostBearerGroups(
      [planned(CostBearer.CUSTOMER, 999)],
      [invoice(InvoiceStatus.CANCELLED, 50), invoice(InvoiceStatus.DRAFT, 120)],
    );
    expect(group.total_gross).toBe('120.00');
    expect(group.payer_missing).toBe(false);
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
