import { PurchaseInvoiceService } from '../../purchase/purchase-invoice.service.js';
import { PurchaseService } from '../../purchase/purchase.service.js';
import { StockTransferService } from '../../stock-transfer/stock-transfer.service.js';
import {
  retryExpiredTransaction as retry,
  runAs,
  service,
  type UiAuditSeedContext,
} from './ui-audit-context.js';
import { viennaDate } from './ui-audit-dates.js';

type PurchaseOrderSpec = {
  outcome: 'DRAFT' | 'SENT' | 'PARTIAL' | 'COMPLETED';
  items: { sku: string; quantity: number; unitCost: number }[];
};

const PURCHASE_ORDERS: PurchaseOrderSpec[] = [
  {
    outcome: 'DRAFT',
    items: [{ sku: 'BP-1026-HEL', quantity: 4, unitCost: 36 }],
  },
  {
    outcome: 'SENT',
    items: [{ sku: 'OF-1007-MAH', quantity: 10, unitCost: 17 }],
  },
  {
    outcome: 'PARTIAL',
    items: [
      { sku: 'WB-1034-BOS', quantity: 6, unitCost: 44 },
      { sku: 'AF-1006-BOS', quantity: 8, unitCost: 16 },
    ],
  },
  {
    outcome: 'COMPLETED',
    items: [{ sku: 'OF-1043-VOL', quantity: 12, unitCost: 53 }],
  },
];

export async function seedUiAuditPurchasing(
  ctx: UiAuditSeedContext,
): Promise<void> {
  // "prisma db seed" creates no purchase orders; any existing one means this step already ran.
  const existingOrders = await ctx.prisma.purchaseOrder.count({
    where: { tenant_id: ctx.tenantId, site_id: ctx.sites.main },
  });
  if (existingOrders > 0) {
    ctx.log('purchasing: purchase orders already present, skipped');
  } else {
    for (const spec of PURCHASE_ORDERS) {
      await createPurchaseOrder(ctx, spec);
    }
    ctx.log(`purchasing: ${PURCHASE_ORDERS.length} purchase orders created`);
  }
  await seedPurchaseBills(ctx);
  await seedStockTransfers(ctx);
}

/** The seed vendors are one per brand; a purchase order goes to the vendor of the item's brand. */
export async function vendorForItem(
  ctx: UiAuditSeedContext,
  sku: string,
): Promise<string> {
  const item = await ctx.prisma.catalogItem.findFirst({
    where: { tenant_id: ctx.tenantId, sku },
    select: { brand_id: true },
  });
  const vendor = await ctx.prisma.vendor.findFirst({
    where: {
      tenant_id: ctx.tenantId,
      ...(item?.brand_id
        ? { supportedBrands: { some: { id: item.brand_id } } }
        : {}),
    },
    orderBy: { name: 'asc' },
    select: { id: true },
  });
  if (!vendor) throw new Error(`No vendor for catalog item ${sku}`);
  return vendor.id;
}

async function createPurchaseOrder(
  ctx: UiAuditSeedContext,
  spec: PurchaseOrderSpec,
) {
  const purchases = service(ctx, PurchaseService);
  const vendorId = await vendorForItem(ctx, spec.items[0].sku);
  const items: { catalogItemId: string; quantity: number; unitCost: number }[] =
    [];
  for (const item of spec.items) {
    items.push({
      catalogItemId: await catalogItemId(ctx, item.sku),
      quantity: item.quantity,
      unitCost: item.unitCost,
    });
  }
  const order = await retry(() =>
    purchases.createPurchaseOrder(vendorId, items),
  );
  if (spec.outcome === 'DRAFT') return;
  await purchases.markAsSent(order.id);
  if (spec.outcome === 'SENT') return;
  const lines = await purchases.getPurchaseOrderItems(order.id);
  const received = lines.map((line, index) => ({
    itemId: line.id,
    // PARTIAL: the first line arrives in full, the second only half.
    quantity:
      spec.outcome === 'PARTIAL' && index > 0
        ? Math.floor(Number(line.quantity) / 2)
        : Number(line.quantity),
  }));
  // MAIN has the parts warehouse and the tyre hotel: name the parts warehouse (AUT-1284).
  const warehouse = await ctx.prisma.storageLocation.findFirst({
    where: {
      tenant_id: ctx.tenantId,
      site_id: ctx.sites.main,
      code: 'WH-VIE-01',
      type: 'warehouse',
    },
    select: { id: true },
  });
  if (!warehouse) throw new Error('Parts warehouse WH-VIE-01 missing at MAIN');
  await retry(() => purchases.receiveItems(order.id, received, warehouse.id));
}

/** Vendor bills in every status, against the receipts of the demo purchase orders. */
async function seedPurchaseBills(ctx: UiAuditSeedContext) {
  const bills = service(ctx, PurchaseInvoiceService);
  const receivedItems = await ctx.prisma.purchaseOrderItem.findMany({
    where: { tenant_id: ctx.tenantId, quantity_received: { gt: 0 } },
    select: { purchase_order: { select: { vendor_id: true } } },
    orderBy: { createdAt: 'asc' },
  });
  const vendorIds = [
    ...new Set(receivedItems.map((item) => item.purchase_order.vendor_id)),
  ];
  const specs = [
    { number: 'UIA-ER-01', outcome: 'DRAFT', dueInDays: 30 },
    { number: 'UIA-ER-02', outcome: 'POSTED', dueInDays: -5 },
    { number: 'UIA-ER-03', outcome: 'PAID', dueInDays: 14 },
  ] as const;
  let created = 0;
  for (const [index, spec] of specs.entries()) {
    const existing = await ctx.prisma.purchaseInvoice.findFirst({
      where: { tenant_id: ctx.tenantId, vendor_invoice_number: spec.number },
      select: { id: true },
    });
    const vendorId = vendorIds[index % Math.max(vendorIds.length, 1)];
    if (existing || !vendorId) continue;
    const receipt = (await bills.getUnbilledReceipts(vendorId))[0];
    const bill = await bills.create({
      vendorId,
      vendorInvoiceNumber: spec.number,
      invoiceDate: viennaDate(-10),
      dueDate: viennaDate(spec.dueInDays),
      items: receipt
        ? [
            {
              purchaseOrderItemId: receipt.purchaseOrderItemId,
              description: receipt.catalogItemName,
              quantity: receipt.quantityPending,
              unitPrice: receipt.lastUnitCost,
              taxRate: 20,
            },
          ]
        : [
            {
              description: 'Werkstattbedarf Kleinteile',
              quantity: 1,
              unitPrice: 84.5,
              taxRate: 20,
            },
          ],
    });
    if (spec.outcome !== 'DRAFT') await bills.post(bill.id);
    if (spec.outcome === 'PAID') await bills.pay(bill.id);
    created += 1;
  }
  ctx.log(`purchasing: ${created} vendor bills created`);
}

/** Stock transfers MAIN → GRZ: requested, approved, shipped and completed. */
async function seedStockTransfers(ctx: UiAuditSeedContext) {
  const existing = await ctx.prisma.stockTransfer.count({
    where: { tenant_id: ctx.tenantId, from_site_id: ctx.sites.main },
  });
  if (existing > 0) {
    ctx.log('stock transfers: already present, skipped');
    return;
  }
  const transfers = service(ctx, StockTransferService);
  const grazBin = await ensureGrazBin(ctx);
  const outcomes = ['REQUESTED', 'APPROVED', 'SHIPPED', 'COMPLETED'] as const;
  // Transfers ship from bins only; the purchase receipts above put stock into the MAIN bin.
  const skus = ['OF-1043-VOL', 'WB-1034-BOS', 'OF-1043-VOL', 'AF-1006-BOS'];
  for (const [index, outcome] of outcomes.entries()) {
    const itemId = await catalogItemId(ctx, skus[index]);
    const source = await ctx.prisma.inventoryStock.findFirst({
      where: {
        tenant_id: ctx.tenantId,
        site_id: ctx.sites.main,
        catalog_item_id: itemId,
        location: { type: 'bin' },
      },
      select: { location_id: true },
    });
    let current = await retry(() =>
      transfers.create({
        fromSiteId: ctx.sites.main,
        toSiteId: ctx.sites.graz,
        lines: [
          {
            catalogItemId: itemId,
            requestedQty: 2,
            sourceLocationId: source?.location_id,
          },
        ],
      }),
    );
    if (outcome === 'REQUESTED') continue;
    current = await transfers.approve(current.id, {
      expectedVersion: current.version,
    });
    if (outcome === 'APPROVED') continue;
    current = await transfers.ship(current.id, {
      expectedVersion: current.version,
      lines: current.lines.map((line) => ({
        id: line.id,
        sourceLocationId: line.sourceLocationId ?? source?.location_id,
      })),
    });
    if (outcome === 'SHIPPED') continue;
    const shipped = current;
    await runAs(ctx, ctx.sites.graz, () =>
      transfers.receive(shipped.id, {
        expectedVersion: shipped.version,
        idempotencyKey: `UIA-UMB-${index + 1}`,
        lines: shipped.lines.map((line) => ({
          id: line.id,
          receiveQty: Number(line.shippedQty),
          destLocationId: grazBin.id,
        })),
      }),
    );
  }
  ctx.log(`stock transfers: ${outcomes.length} created`);
}

/** Transfers receive into a bin; the standard seed gives GRZ only a warehouse location. */
async function ensureGrazBin(ctx: UiAuditSeedContext): Promise<{ id: string }> {
  const code = 'WH-GRZ-01-GEN';
  const existing = await ctx.prisma.storageLocation.findFirst({
    where: { tenant_id: ctx.tenantId, site_id: ctx.sites.graz, code },
    select: { id: true },
  });
  if (existing) return existing;
  const warehouse = await ctx.prisma.storageLocation.findFirst({
    where: {
      tenant_id: ctx.tenantId,
      site_id: ctx.sites.graz,
      code: 'WH-GRZ-01',
    },
    select: { id: true },
  });
  return ctx.prisma.storageLocation.create({
    data: {
      tenant_id: ctx.tenantId,
      site_id: ctx.sites.graz,
      code,
      name: 'Allgemeines Fach',
      type: 'bin',
      parent_id: warehouse?.id,
    },
    select: { id: true },
  });
}

export async function catalogItemId(
  ctx: UiAuditSeedContext,
  sku: string,
): Promise<string> {
  const item = await ctx.prisma.catalogItem.findFirst({
    where: { tenant_id: ctx.tenantId, sku },
    select: { id: true },
  });
  if (!item)
    throw new Error(`Catalog item ${sku} from "prisma db seed" is missing`);
  return item.id;
}
