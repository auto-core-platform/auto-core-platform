import { Prisma, SalesOrderStatus } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { stripVehicleIdentityResolutionState } from '../../vehicle/vehicle-identity.util.js';
import { withIdTieBreak } from '../../common/utils/stable-order-by.js';
import { LINE_COST_SELECT, toFlaggedLines } from './sales-order-below-cost.js';

export type SalesOrderWithRelations = Prisma.SalesOrderGetPayload<{
  include: {
    customer: true;
    vehicle: true;
    items: { include: { catalog_item: typeof LINE_COST_SELECT } };
  };
}>;

export type PublicSalesOrder = Omit<
  SalesOrderWithRelations,
  'vehicle' | 'items'
> & {
  items: ReturnType<
    typeof toFlaggedLines<SalesOrderWithRelations['items'][number]>
  >;
  vehicle: Omit<
    NonNullable<SalesOrderWithRelations['vehicle']>,
    | 'identity_resolution_generation'
    | 'identity_resolution_token'
    | 'pickerl_record_month_idx'
    | 'pickerl_forced_unknown'
    | 'pickerl_due_idx_legacy'
    | 'pickerl_due_idx_kfg42'
    | 'hu_au_applies'
    | 'hu_au_due_date'
    | 'hu_au_due_idx'
  > | null;
};

/** Invoice summary of an order: a draft has no invoice_number yet, only its draft_number. */
export const SALES_ORDER_INVOICE_SELECT = {
  select: { id: true, invoice_number: true, draft_number: true, status: true },
} as const;

/** AUT-3373: what the detail page needs to name and open a linked order. */
export const SALES_ORDER_LINK_SELECT = {
  select: { id: true, order_number: true },
} as const;

export const SALES_ORDER_LIST_INCLUDE = {
  customer: true,
  bill_to_customer: true,
  vehicle: true,
  // The part's cost only feeds `below_cost`, which the invoice prompt of a row names (AUT-3378).
  items: { include: { catalog_item: LINE_COST_SELECT } },
  // List rows and Cmd+K offer "Open invoice" instead of "Create invoice" when one exists.
  invoice: SALES_ORDER_INVOICE_SELECT,
} as const;

export function isSalesOrderFindManyArgs(
  params?: Prisma.SalesOrderFindManyArgs | SalesOrderStatus,
): params is Prisma.SalesOrderFindManyArgs {
  return (
    typeof params === 'object' &&
    params !== null &&
    ('where' in params || 'orderBy' in params || 'skip' in params)
  );
}

export function toPublicSalesOrder(
  order: SalesOrderWithRelations,
): PublicSalesOrder {
  return {
    ...order,
    items: toFlaggedLines(order.items ?? []),
    vehicle: order.vehicle
      ? stripVehicleIdentityResolutionState(order.vehicle)
      : order.vehicle,
  };
}

export async function findPaginatedSalesOrders(
  prisma: Pick<PrismaService, 'salesOrder'>,
  tenantId: string,
  params: Prisma.SalesOrderFindManyArgs,
  siteId?: string,
): Promise<{ data: PublicSalesOrder[]; total: number }> {
  const scopedWhere = {
    ...(params.where ?? {}),
    invoice_only: false,
    tenant_id: tenantId,
    ...(siteId ? { site_id: siteId } : {}),
  };
  const [data, total] = await Promise.all([
    prisma.salesOrder.findMany({
      ...params,
      where: scopedWhere,
      include: SALES_ORDER_LIST_INCLUDE,
      orderBy: withIdTieBreak(params.orderBy),
    }),
    prisma.salesOrder.count({ where: scopedWhere }),
  ]);

  return {
    data: data.map(toPublicSalesOrder),
    total,
  };
}

export async function findDefaultSalesOrders(
  prisma: Pick<PrismaService, 'salesOrder'>,
  tenantId: string,
  status?: SalesOrderStatus,
  siteId?: string,
): Promise<{ data: PublicSalesOrder[]; total: number }> {
  const where: Prisma.SalesOrderWhereInput = {
    invoice_only: false,
    tenant_id: tenantId,
    ...(siteId ? { site_id: siteId } : {}),
  };
  if (status) {
    where.status = status;
  }

  const data = await prisma.salesOrder.findMany({
    where,
    include: SALES_ORDER_LIST_INCLUDE,
    orderBy: { createdAt: 'desc' },
  });

  return {
    data: data.map(toPublicSalesOrder),
    total: data.length,
  };
}
