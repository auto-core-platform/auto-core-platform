import { describe, expect, it, jest } from '@jest/globals';
import { NotFoundException } from '@nestjs/common';
import { Prisma, ShopSuppliesBase } from '@prisma/client';
import { asFake } from './invoice-fixtures.spec.support.js';
import { loadShopSuppliesPreview } from './shop-supplies-preview.helpers.js';

type Line = Record<string, unknown>;

const labor: Line = {
  id: 'li-labor',
  type: 'LABOR',
  description: 'Arbeit',
  quantity: new Prisma.Decimal(2),
  unit_price: new Prisma.Decimal(100),
};
const part: Line = {
  id: 'li-part',
  type: 'PART',
  description: 'Teil',
  quantity: new Prisma.Decimal(1),
  unit_price: new Prisma.Decimal('8.50'),
};

function database(options: {
  lines?: Line[];
  cap?: number | null;
  enabled?: boolean;
  missing?: boolean;
  status?: string;
  split?: boolean;
  billingRound?: number;
  invoices?: unknown[];
  country?: 'AT' | 'DE';
}) {
  const orderFindFirst = jest.fn(async (_args: unknown) =>
    options.missing
      ? null
      : {
          id: 'wo-1',
          status: options.status ?? 'IN_PROGRESS',
          purpose: 'CUSTOMER_SERVICE',
          billing_round: options.billingRound ?? 0,
          invoices: options.invoices ?? [],
          tasks: [{ id: 't1', line_items: options.lines ?? [labor, part] }],
        },
  );
  const siteFindFirst = jest.fn(async (_args: unknown) => ({
    legal_entity: {
      country_iso: options.country ?? 'AT',
      shop_supplies_enabled: options.enabled ?? true,
      shop_supplies_percent: new Prisma.Decimal(3),
      shop_supplies_base: ShopSuppliesBase.LABOR,
      shop_supplies_cap_net:
        options.cap == null ? null : new Prisma.Decimal(options.cap),
      shop_supplies_revenue_group: null,
    },
  }));
  const tx = asFake<Prisma.TransactionClient>({
    workshopOrder: { findFirst: orderFindFirst },
    site: { findFirst: siteFindFirst },
    costBearerPayer: { findMany: jest.fn(async () => []) },
    warrantyClaimLine: { findMany: jest.fn(async () => []) },
    warrantyApprovalRequest: { findMany: jest.fn(async () => []) },
    revenueGroup: { findMany: jest.fn(async () => []) },
    financeSettings: {
      findFirst: jest.fn(async () => ({
        split_invoicing_enabled: options.split ?? false,
      })),
    },
  } as never);
  return { tx, orderFindFirst, siteFindFirst };
}

const load = (tx: Prisma.TransactionClient) =>
  loadShopSuppliesPreview(tx, 'tenant-1', 'site-1', 'wo-1');

describe('loadShopSuppliesPreview (AUT-4048)', () => {
  it('returns the surcharge of the draft before a draft exists, scoped to the tenant and site', async () => {
    const { tx, orderFindFirst, siteFindFirst } = database({});

    await expect(load(tx)).resolves.toEqual({
      percent: '3',
      net: '6.00',
      tax_rate: '20.00',
    });
    expect(orderFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'wo-1', tenant_id: 'tenant-1', site_id: 'site-1' },
      }),
    );
    expect(siteFindFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'site-1', tenant_id: 'tenant-1' },
      }),
    );
  });

  it('takes the rate of the country of the legal entity (AUT-4343)', async () => {
    await expect(load(database({ country: 'DE' }).tx)).resolves.toMatchObject({
      net: '6.00',
      tax_rate: '19.00',
    });
  });

  it('applies the cap', async () => {
    await expect(load(database({ cap: 5 }).tx)).resolves.toMatchObject({
      net: '5.00',
    });
  });

  it('works out the surcharge on the customer lines only with split invoicing', async () => {
    const lines = [
      labor,
      { ...labor, id: 'li-warranty', cost_bearer: 'WARRANTY' },
    ];

    await expect(
      load(database({ lines, split: true }).tx),
    ).resolves.toMatchObject({ net: '6.00' });
  });

  const invoiceOf = (round: number, lineIds: string[]) => ({
    id: `inv-${round}`,
    billing_round: round,
    fully_credited_at: null,
    items: lineIds.map((id) => ({ workshop_task_line_item_id: id })),
  });

  it('keeps the surcharge while a 0 % line still lacks its reason', async () => {
    const fee = {
      id: 'li-fee',
      type: 'FEE',
      description: 'Anmeldung',
      quantity: new Prisma.Decimal(1),
      unit_price: new Prisma.Decimal(50),
      tax_rate: new Prisma.Decimal(0),
      tax_reason: null,
    };

    await expect(
      load(database({ lines: [labor, fee] }).tx),
    ).resolves.toMatchObject({ net: '6.00', tax_rate: '20.00' });
  });

  it('keeps the surcharge on the customer share when no goodwill payer is configured', async () => {
    const goodwill = {
      ...labor,
      cost_bearer: 'GOODWILL',
      customer_share_pct: new Prisma.Decimal(50),
    };

    await expect(
      load(database({ lines: [goodwill], split: true }).tx),
    ).resolves.toMatchObject({ net: '3.00' });
  });

  it('leaves out what an earlier billing round invoiced', async () => {
    const lines = [labor, { ...labor, id: 'li-new', quantity: 1 }];
    const invoices = [invoiceOf(0, ['li-labor'])];

    await expect(
      load(database({ lines, invoices, billingRound: 1 }).tx),
    ).resolves.toMatchObject({ net: '3.00' });
    await expect(
      load(
        database({
          invoices: [invoiceOf(0, ['li-labor', 'li-part'])],
          billingRound: 1,
        }).tx,
      ),
    ).resolves.toBeNull();
  });

  it('keeps the surcharge while the draft of the current round exists', async () => {
    const invoices = [invoiceOf(0, ['li-labor', 'li-part'])];

    await expect(load(database({ invoices }).tx)).resolves.toMatchObject({
      net: '6.00',
    });
  });

  it.each([
    ['the surcharge is off', { enabled: false }],
    ['the order has no lines', { lines: [] }],
    [
      'all work is internal',
      { lines: [{ ...labor, cost_bearer: 'INTERNAL' }] },
    ],
    ['the order is cancelled', { status: 'CANCELLED' }],
    ['nothing is in the base', { lines: [part] }],
  ])('returns null when %s', async (_name, options) => {
    await expect(load(database(options).tx)).resolves.toBeNull();
  });

  it('answers not found for an order of another tenant or site', async () => {
    await expect(load(database({ missing: true }).tx)).rejects.toThrow(
      NotFoundException,
    );
  });
});
