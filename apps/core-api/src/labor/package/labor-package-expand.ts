import {
  LaborPackageItemType,
  PriceSource,
  Prisma,
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { distributeFixedPrice } from './labor-package-price.js';

export type PackageItemSource = {
  type: LaborPackageItemType;
  description: string | null;
  quantity: Prisma.Decimal;
  unit_price: Prisma.Decimal | null;
  sort_order: number;
  labor_operation: {
    id: string;
    code: string;
    description: string;
    hourly_rate: Prisma.Decimal;
    fixed_price_net?: Prisma.Decimal | null;
    internal_cost: Prisma.Decimal | null;
    category_id: string | null;
  } | null;
  catalog_item: {
    id: string;
    sku: string;
    name: string;
    retail_price: Prisma.Decimal;
    cost_price: Prisma.Decimal | null;
  } | null;
};

export type PackageLineData = Omit<
  Prisma.WorkshopTaskLineItemUncheckedCreateInput,
  'tenant_id' | 'workshop_task_id'
>;

type Base = {
  packageVersionId: string;
  packageGroupId: string;
  packageName: string;
};

/** First value that is set (not null/undefined), else the fallback. */
function firstSet<T>(fallback: T, ...values: Array<T | null | undefined>): T {
  for (const value of values) {
    if (value !== null && value !== undefined) return value;
  }
  return fallback;
}

function laborLine(item: PackageItemSource, base: Base): PackageLineData {
  const op = item.labor_operation;
  // AUT-4352: a price on the package item wins; else the operation's fixed price is billed once.
  const fixedPrice =
    item.unit_price === null && op ? (op.fixed_price_net ?? null) : null;
  const rate = firstSet(
    new Prisma.Decimal(0),
    item.unit_price,
    fixedPrice,
    op?.hourly_rate,
  );
  return {
    type: WorkshopLineItemType.LABOR,
    item_no: firstSet('LABOR', op?.code),
    description: firstSet(base.packageName, item.description, op?.description),
    quantity: fixedPrice === null ? item.quantity : new Prisma.Decimal(1),
    ...(fixedPrice === null
      ? {}
      : { is_fixed_price: true, standard_aw: item.quantity }),
    unit_price: rate,
    external_operation_code: op?.code ?? null,
    labor_operation_id: op?.id ?? null,
    labor_category_id: op?.category_id ?? null,
    hourly_rate_snapshot: fixedPrice === null ? rate : null,
    internal_cost_rate: op?.internal_cost ?? null,
    package_version_id: base.packageVersionId,
    package_group_id: base.packageGroupId,
  };
}

function partLine(item: PackageItemSource, base: Base): PackageLineData {
  const part = item.catalog_item;
  return {
    type: WorkshopLineItemType.PART,
    part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
    item_no: firstSet('PART', part?.sku),
    description: firstSet(base.packageName, item.description, part?.name),
    quantity: item.quantity,
    unit_price: firstSet(
      new Prisma.Decimal(0),
      item.unit_price,
      part?.retail_price,
    ),
    catalog_item_id: part?.id ?? null,
    cost_price_est: part?.cost_price ?? null,
    // AUT-4354: a price set on the package item wins over the customer's price group.
    ...(item.unit_price === null ? {} : { price_source: PriceSource.PACKAGE }),
    package_version_id: base.packageVersionId,
    package_group_id: base.packageGroupId,
  };
}

/** item_no of package text lines: informational, never priced, so they are exempt from the zero-price send gate. */
export const PACKAGE_TEXT_ITEM_NO = 'TEXT';

function textLine(item: PackageItemSource, base: Base): PackageLineData {
  return {
    type: WorkshopLineItemType.FEE,
    item_no: PACKAGE_TEXT_ITEM_NO,
    description: item.description ?? base.packageName,
    quantity: new Prisma.Decimal(1),
    unit_price: new Prisma.Decimal(0),
    package_version_id: base.packageVersionId,
    package_group_id: base.packageGroupId,
  };
}

/**
 * Turns the items of one package version into task lines. With a fixed price the priced lines
 * carry that price, distributed over the list prices; any cent residual becomes one extra
 * quantity-1 line so the package always sums to exactly the fixed price.
 */
export function expandPackageItems(
  items: PackageItemSource[],
  fixedPriceNet: Prisma.Decimal | null,
  base: Base,
): PackageLineData[] {
  const lines = [...items]
    .sort((a, b) => a.sort_order - b.sort_order)
    .map((item) => {
      if (item.type === LaborPackageItemType.LABOR)
        return laborLine(item, base);
      if (item.type === LaborPackageItemType.PART) return partLine(item, base);
      return textLine(item, base);
    });
  if (fixedPriceNet === null) {
    return lines;
  }
  const { unitPrices, residual } = distributeFixedPrice(
    lines.map((line) => ({
      quantity: new Prisma.Decimal(line.quantity as Prisma.Decimal),
      unit_price: new Prisma.Decimal(line.unit_price as Prisma.Decimal),
      priced: line.type !== WorkshopLineItemType.FEE,
    })),
    fixedPriceNet,
  );
  const priced = lines.map((line, index) =>
    line.type === WorkshopLineItemType.FEE
      ? line
      : {
          ...line,
          unit_price: unitPrices[index],
          ...(line.type === WorkshopLineItemType.PART
            ? { price_source: PriceSource.PACKAGE }
            : {}),
          ...(line.type === WorkshopLineItemType.LABOR && !line.is_fixed_price
            ? { hourly_rate_snapshot: unitPrices[index] }
            : {}),
        },
  );
  if (!residual.isZero()) {
    priced.push({
      type: WorkshopLineItemType.FEE,
      item_no: 'PACKAGE',
      description: base.packageName,
      quantity: new Prisma.Decimal(1),
      unit_price: residual,
      package_version_id: base.packageVersionId,
      package_group_id: base.packageGroupId,
    });
  }
  return priced;
}
