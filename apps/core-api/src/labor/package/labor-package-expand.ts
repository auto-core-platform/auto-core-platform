import {
  LaborPackageItemType,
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

function laborLine(item: PackageItemSource, base: Base): PackageLineData {
  const op = item.labor_operation;
  const rate = item.unit_price ?? op?.hourly_rate ?? new Prisma.Decimal(0);
  return {
    type: WorkshopLineItemType.LABOR,
    item_no: op?.code ?? 'LABOR',
    description: item.description ?? op?.description ?? base.packageName,
    quantity: item.quantity,
    unit_price: rate,
    external_operation_code: op?.code ?? null,
    labor_operation_id: op?.id ?? null,
    labor_category_id: op?.category_id ?? null,
    hourly_rate_snapshot: rate,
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
    item_no: part?.sku ?? 'PART',
    description: item.description ?? part?.name ?? base.packageName,
    quantity: item.quantity,
    unit_price: item.unit_price ?? part?.retail_price ?? new Prisma.Decimal(0),
    catalog_item_id: part?.id ?? null,
    cost_price_est: part?.cost_price ?? null,
    package_version_id: base.packageVersionId,
    package_group_id: base.packageGroupId,
  };
}

function textLine(item: PackageItemSource, base: Base): PackageLineData {
  return {
    type: WorkshopLineItemType.FEE,
    item_no: 'TEXT',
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
          ...(line.type === WorkshopLineItemType.LABOR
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
