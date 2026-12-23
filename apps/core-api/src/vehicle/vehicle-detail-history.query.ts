import type { Prisma } from '@prisma/client';
import {
  invoicesHistorySlice,
  workshopOrdersHistorySlice,
} from '../common/queries/entity-history.query.js';
import {
  buildHistoryMeta,
  type HistoryPagination,
} from '../common/utils/history-pagination.util.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { SALES_ORDER_CLOSED_STATUSES } from '../sales/helpers/sales-order-cancel.helpers.js';

export interface VehicleDetailHistoryScope {
  tenantId: string;
  authorizedSiteIds: string[];
  /** ADR-0022 invoice read scope; empty for holders of `invoice.read.all_sites`. */
  invoiceSiteWhere: Prisma.InvoiceWhereInput;
  pagination: HistoryPagination;
}

/** The requested page of the two history tables of the vehicle detail. */
export function vehicleHistoryIncludes(scope: VehicleDetailHistoryScope) {
  const slice = {
    skip: scope.pagination.skip,
    take: scope.pagination.limit,
  };

  return {
    workshop_orders: {
      ...workshopOrdersHistorySlice('vehicle-detail', slice),
      // The id keeps the page borders stable when timestamps tie.
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      where: {
        tenant_id: scope.tenantId,
        site_id: { in: scope.authorizedSiteIds },
      },
    },
    invoices: {
      ...invoicesHistorySlice(slice),
      orderBy: [{ date: 'desc' }, { id: 'desc' }],
      where: { tenant_id: scope.tenantId, ...scope.invoiceSiteWhere },
    },
  } satisfies Prisma.VehicleInclude;
}

/**
 * Open orders are loaded completely, so they never fall off the history page;
 * the totals tell the page how much history is left to load.
 */
export async function loadVehicleOpenOrdersAndTotals(
  prisma: PrismaService,
  vehicleId: string,
  scope: VehicleDetailHistoryScope,
) {
  const byVehicle = { tenant_id: scope.tenantId, vehicle_id: vehicleId };
  const siteIds = scope.authorizedSiteIds;
  const workshopInclude = workshopOrdersHistorySlice('vehicle-detail', {
    take: scope.pagination.limit,
  }).include;

  const [openSalesOrders, openWorkshopOrders, workshopTotal, invoiceTotal] =
    await Promise.all([
      prisma.salesOrder.findMany({
        where: {
          ...byVehicle,
          site_id: { in: siteIds },
          status: { notIn: SALES_ORDER_CLOSED_STATUSES },
        },
        orderBy: { createdAt: 'desc' },
      }),
      prisma.workshopOrder.findMany({
        where: {
          ...byVehicle,
          site_id: { in: siteIds },
          status: { notIn: ['INVOICED', 'CANCELLED'] },
        },
        orderBy: { createdAt: 'desc' },
        include: workshopInclude,
      }),
      prisma.workshopOrder.count({
        where: { ...byVehicle, site_id: { in: siteIds } },
      }),
      prisma.invoice.count({
        where: {
          tenant_id: scope.tenantId,
          vehicle_id: vehicleId,
          ...scope.invoiceSiteWhere,
        },
      }),
    ]);

  return {
    open_sales_orders: openSalesOrders,
    open_workshop_orders: openWorkshopOrders,
    workshop_orders_meta: buildHistoryMeta(scope.pagination, workshopTotal),
    invoices_meta: buildHistoryMeta(scope.pagination, invoiceTotal),
  };
}
