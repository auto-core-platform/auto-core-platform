import {
  validRateSelect,
  toIsoDate,
} from '../labor/labor-price-group-rate.helpers.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { feeAtSite } from '../standard-fee/standard-fee.types.js';
import type {
  CopySourceTask,
  CurrentPrices,
} from './workshop-estimate-copy.lines.js';

const idsOf = (values: Array<string | null>) => [
  ...new Set(values.filter((id): id is string => id !== null)),
];

/** Today's labor rates, operation prices and standard fees for the lines of the source and the new customer. */
export async function loadCurrentPrices(
  prisma: PrismaService,
  scope: { tenantId: string; siteId: string },
  customerId: string,
  tasks: CopySourceTask[],
): Promise<CurrentPrices> {
  const { tenantId, siteId } = scope;
  const lines = tasks.flatMap((task) => task.line_items);
  const [operations, categories, fees, customer] = await Promise.all([
    prisma.laborOperation.findMany({
      where: {
        tenant_id: tenantId,
        is_active: true,
        id: { in: idsOf(lines.map((line) => line.labor_operation_id)) },
      },
      select: {
        id: true,
        standard_aw: true,
        hourly_rate: true,
        fixed_price_net: true,
        fixed_price_follows_price_group: true,
      },
    }),
    prisma.laborCategory.findMany({
      where: {
        tenant_id: tenantId,
        is_active: true,
        id: { in: idsOf(lines.map((line) => line.labor_category_id)) },
      },
      select: { id: true, default_hourly_rate: true },
    }),
    prisma.standardFee.findMany({
      where: {
        tenant_id: tenantId,
        is_active: true,
        id: { in: idsOf(lines.map((line) => line.standard_fee_id)) },
        legal_entity: { sites: { some: { id: siteId } } },
      },
      select: {
        id: true,
        net_price: true,
        site_settings: true,
        is_active: true,
      },
    }),
    prisma.customer.findFirst({
      where: { id: customerId, tenant_id: tenantId },
      select: {
        labor_price_group: {
          select: {
            hourly_rate: true,
            is_active: true,
            rates: validRateSelect(toIsoDate(new Date())),
          },
        },
      },
    }),
  ]);
  const group = customer?.labor_price_group;
  return {
    operations: new Map(operations.map((row) => [row.id, row])),
    categoryRates: new Map(
      categories.flatMap((row) =>
        row.default_hourly_rate ? [[row.id, row.default_hourly_rate]] : [],
      ),
    ),
    feePrices: new Map(
      fees.flatMap((fee) => {
        const { netPrice, available } = feeAtSite(fee, siteId);
        return available ? [[fee.id, netPrice] as const] : [];
      }),
    ),
    priceGroupRate: group?.is_active
      ? (group.rates[0]?.hourly_rate ?? group.hourly_rate)
      : null,
  };
}
