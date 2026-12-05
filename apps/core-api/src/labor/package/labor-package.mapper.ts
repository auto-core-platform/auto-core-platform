import type { Prisma } from '@prisma/client';
import type {
  LaborPackageResponseDto,
  LaborPackageVersionResponseDto,
} from '../dto/labor-package.dto.js';

export const packageInclude = {
  makeBrand: { select: { name: true } },
  versions: {
    orderBy: { version: 'desc' },
    include: {
      items: {
        orderBy: { sort_order: 'asc' },
        include: {
          labor_operation: { select: { code: true } },
          catalog_item: { select: { sku: true } },
        },
      },
    },
  },
} satisfies Prisma.LaborPackageInclude;

export type LaborPackageRecord = Prisma.LaborPackageGetPayload<{
  include: typeof packageInclude;
}>;

const day = (value: Date) => value.toISOString().slice(0, 10);

function mapVersion(
  version: LaborPackageRecord['versions'][number],
): LaborPackageVersionResponseDto {
  return {
    id: version.id,
    version: version.version,
    valid_from: day(version.valid_from),
    valid_to: version.valid_to ? day(version.valid_to) : null,
    fixed_price_net: version.fixed_price_net?.toFixed(2) ?? null,
    fit_make: version.fit_make,
    fit_model: version.fit_model,
    fit_year_from: version.fit_year_from,
    fit_year_to: version.fit_year_to,
    items: version.items.map((item) => ({
      id: item.id,
      type: item.type,
      sort_order: item.sort_order,
      description: item.description,
      labor_operation_id: item.labor_operation_id,
      labor_operation_code: item.labor_operation?.code ?? null,
      catalog_item_id: item.catalog_item_id,
      catalog_item_sku: item.catalog_item?.sku ?? null,
      quantity: item.quantity.toFixed(3),
      unit_price: item.unit_price?.toFixed(2) ?? null,
    })),
  };
}

export function toLaborPackageResponse(
  record: LaborPackageRecord,
): LaborPackageResponseDto {
  return {
    id: record.id,
    code: record.code,
    name: record.name,
    make_brand_id: record.make_brand_id,
    make_brand_name: record.makeBrand?.name ?? null,
    description: record.description,
    is_active: record.is_active,
    versions: record.versions.map(mapVersion),
  };
}
