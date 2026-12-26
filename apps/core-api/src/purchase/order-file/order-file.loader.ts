import { NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PURCHASE_ORDER_ITEMS_ORDERED } from '../purchase-order-item-order.js';
import { loadSupplierNumbers } from '../purchase-order-supplier-numbers.js';
import type { OrderRow } from './order-file.format.js';
import type { FileNumbers } from './order-file.numbers.js';
import type {
  LineSnapshot,
  OrderLineRef,
  OrderType,
} from './order-file.lines.js';

type Db = Prisma.TransactionClient;

export interface OrderSource {
  id: string;
  lineNumber: number;
  brandId: number | null;
  brandName: string | null;
  partNumber: string;
  quantity: string;
  description: string;
  unit: string;
  reference: string;
  vin: string;
  storagePlace: string;
}

export type OrderFileLine = OrderSource & OrderLineRef;

export function orderTypesOf(value: unknown): OrderType[] {
  return Array.isArray(value) ? (value as OrderType[]) : [];
}

export function toSnapshot(value: unknown): LineSnapshot {
  return value as LineSnapshot;
}

/** The workshop order a line was ordered for: its number is the reference, its vehicle gives the VIN. */
const JOB_SELECT = {
  workshop_task_line_item: {
    select: {
      workshop_task: {
        select: {
          workshop_order: {
            select: {
              order_number: true,
              vehicle: { select: { vin: true } },
            },
          },
        },
      },
    },
  },
} satisfies Prisma.PartsReservationSelect;

/** The default bin of each article at this site; the site-wide one wins over a warehouse's. */
async function loadStoragePlaces(
  db: Db,
  tenantId: string,
  siteId: string,
  catalogItemIds: string[],
) {
  const rows = await db.catalogItemDefaultLocation.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      catalog_item_id: { in: catalogItemIds },
    },
    orderBy: [
      { warehouse_root_id: { sort: 'desc', nulls: 'last' } },
      { createdAt: 'asc' },
    ],
    select: { catalog_item_id: true, location: { select: { code: true } } },
  });
  // Later rows win, and the site-wide row comes last.
  return new Map(rows.map((row) => [row.catalog_item_id, row.location.code]));
}

export async function loadOrder(
  db: Db,
  tenantId: string,
  siteId: string,
  id: string,
) {
  const order = await db.purchaseOrder.findFirst({
    where: { id, tenant_id: tenantId, site_id: siteId },
    include: {
      vendor: true,
      items: {
        ...PURCHASE_ORDER_ITEMS_ORDERED,
        include: {
          catalog_item: { include: { brand: true } },
          parts_reservation: { select: JOB_SELECT },
        },
      },
    },
  });
  if (!order) throw new NotFoundException('Purchase Order not found');
  const supplierNumbers = await loadSupplierNumbers(db, tenantId, order);
  const places = await loadStoragePlaces(
    db,
    tenantId,
    siteId,
    order.items.map((item) => item.catalog_item_id),
  );
  const jobOf = (item: (typeof order.items)[number]) =>
    item.parts_reservation?.workshop_task_line_item.workshop_task
      .workshop_order;
  const lines: OrderFileLine[] = order.items.map((item, index) => ({
    id: item.id,
    lineNumber: index + 1,
    brandId: item.catalog_item.brand_id,
    brandName: item.catalog_item.brand?.name ?? null,
    partNumber: (
      supplierNumbers.get(item.catalog_item_id) || item.catalog_item.sku
    ).trim(),
    quantity: item.quantity.toString(),
    description: item.catalog_item.name,
    unit: item.catalog_item.unit,
    reference: jobOf(item)?.order_number ?? '',
    vin: jobOf(item)?.vehicle.vin ?? '',
    storagePlace: places.get(item.catalog_item_id) ?? '',
  }));
  return { order, lines };
}

export type LoadedOrder = Awaited<ReturnType<typeof loadOrder>>;

const typeFormatIds = (settings: readonly { order_types: unknown }[]) =>
  settings.flatMap((setting) =>
    orderTypesOf(setting.order_types).flatMap((type) => type.formatId ?? []),
  );

/** Settings of a supplier with their format and the formats that single order types use instead. */
export async function loadSettings(db: Db, tenantId: string, vendorId: string) {
  const settings = await db.vendorOrderSetting.findMany({
    where: { tenant_id: tenantId, vendor_id: vendorId },
    include: { format: true, brand: true },
    orderBy: { createdAt: 'asc' },
  });
  const ids = typeFormatIds(settings);
  const formats = ids.length
    ? await db.orderFileFormat.findMany({
        where: { tenant_id: tenantId, id: { in: ids } },
      })
    : [];
  return Promise.all(
    settings.map(async (setting) => ({
      ...setting,
      typeFormats: formats,
      used_short_number: await usedShortNumber(db, tenantId, setting),
    })),
  );
}

/** By supplier and brand, not by setting: a setting that was deleted and created again must not repeat numbers. */
export async function usedShortNumber(
  db: Db,
  tenantId: string,
  setting: {
    vendor_id: string;
    brand_id: number | null;
    short_number_from: number | null;
    short_number_to: number | null;
  },
): Promise<number | null> {
  const { short_number_from: from, short_number_to: to } = setting;
  if (from === null || to === null) return null;
  const result = await db.purchaseOrderFile.aggregate({
    where: {
      tenant_id: tenantId,
      vendor_id: setting.vendor_id,
      brand_id: setting.brand_id,
      short_number: { gte: from, lte: to },
    },
    _max: { short_number: true },
  });
  return result._max.short_number;
}

export type LoadedSetting = Awaited<ReturnType<typeof loadSettings>>[number];

/** The format of the chosen order type, else the one of the setting. */
export function formatFor(setting: LoadedSetting, orderType: string | null) {
  const own = orderTypesOf(setting.order_types).find(
    (type) => type.name === orderType,
  )?.formatId;
  return (
    setting.typeFormats.find((format) => format.id === own) ?? setting.format
  );
}

type RowSetting = Pick<
  LoadedSetting,
  'customer_number' | 'order_types' | 'brand_prefix'
>;

export function toRows(
  loaded: LoadedOrder,
  lines: readonly OrderFileLine[],
  setting: RowSetting | undefined,
  numbers: FileNumbers = { fileCounter: 1, shortNumber: null },
): OrderRow[] {
  const { order } = loaded;
  const code =
    orderTypesOf(setting?.order_types).find((t) => t.name === order.order_type)
      ?.code ?? '';
  return lines.map((line) => ({
    customerNumber:
      setting?.customer_number || order.vendor.own_customer_number || '',
    orderNumber: order.order_number,
    lineNumber: String(line.lineNumber),
    partNumber: line.partNumber,
    quantity: line.quantity,
    unit: line.unit,
    orderType: code,
    wantedDate: order.expected_delivery_date,
    reference: line.reference,
    description: line.description,
    orderDate: order.createdAt,
    vin: line.vin,
    storagePlace: line.storagePlace,
    backOrder: order.back_order_allowed,
    brandPrefix: setting?.brand_prefix ?? '',
    shortOrderNumber:
      numbers.shortNumber === null ? '' : String(numbers.shortNumber),
    fileCounter: String(numbers.fileCounter),
  }));
}
