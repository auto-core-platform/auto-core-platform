import { randomUUID } from 'node:crypto';
import type request from 'supertest';
import { TransactionType } from '@prisma/client';
import type { LedgerService } from '../../src/inventory/ledger.service.js';
import type { PrismaService } from '../../src/prisma/prisma.service.js';

export interface SalesPickFixtureContext {
  tenantPrisma: () => PrismaService;
  siteId: () => string;
  itemId: () => string;
  customerId: () => string;
  post: (path: string) => request.Test;
}

/** Stock reads and order creation shared by the sales pick e2e suites (AUT-1203, AUT-1204). */
export function salesPickFixtures(ctx: SalesPickFixtureContext) {
  const stockAt = async (locationId: string) => {
    const stock = await ctx.tenantPrisma().inventoryStock.findFirst({
      where: { catalog_item_id: ctx.itemId(), location_id: locationId },
    });
    return {
      onHand: Number(stock?.quantity_on_hand ?? 0),
      reserved: Number(stock?.quantity_reserved ?? 0),
    };
  };
  const komId = async () =>
    (
      await ctx.tenantPrisma().storageLocation.findFirstOrThrow({
        where: { site_id: ctx.siteId(), code: 'KOM' },
      })
    ).id;

  async function createOrder(quantity: number, extraLines = 0) {
    const line = (description: string, lineQuantity: number) => ({
      catalog_item_id: ctx.itemId(),
      description,
      quantity: lineQuantity,
      unit_price: 10,
      tax_rate: 20,
    });
    const res = await ctx
      .post('/sales-orders')
      .send({
        customer_id: ctx.customerId(),
        items: [
          line('Pick part', quantity),
          ...Array.from({ length: extraLines }, (_, i) =>
            line(`Extra ${i}`, 1),
          ),
        ],
      })
      .expect(201);
    return {
      orderId: res.body.id as string,
      itemIds: res.body.items.map(
        (item: { id: string }) => item.id,
      ) as string[],
    };
  }

  return { stockAt, komId, createOrder };
}

export async function createPickBin(
  tenantPrisma: PrismaService,
  tenantId: string,
  siteId: string,
  code: string,
): Promise<string> {
  const bin = await tenantPrisma.storageLocation.create({
    data: {
      tenant_id: tenantId,
      site_id: siteId,
      code,
      name: code,
      type: 'bin',
    },
  });
  return bin.id;
}

/** A fresh article (its ledger starts clean) with 5 units in the given bin. */
export async function createStockedPart(params: {
  tenantPrisma: PrismaService;
  tenantId: string;
  ledger: LedgerService;
  inSession: <T>(fn: () => T) => T;
  binId: string;
  skuPrefix: string;
}): Promise<string> {
  const item = await params.tenantPrisma.catalogItem.create({
    data: {
      tenant_id: params.tenantId,
      sku: `${params.skuPrefix}-${randomUUID().slice(0, 8)}`,
      name: 'Pick part',
      cost_price: 4.5,
      retail_price: 9.9,
    },
  });
  await params.inSession(() =>
    params.ledger.recordTransactions([
      {
        itemId: item.id,
        locationId: params.binId,
        quantity: 5,
        type: TransactionType.PURCHASE_RECEIPT,
        referenceId: `${params.skuPrefix}-${randomUUID()}`,
        costBasis: 4.5,
      },
    ]),
  );
  return item.id;
}
