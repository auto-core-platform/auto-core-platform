import type { Prisma } from '@prisma/client';
import {
  invoicesHistorySlice,
  salesOrdersHistorySlice,
  workshopOrdersHistorySlice,
} from '../common/queries/entity-history.query.js';
import type { HistoryPagination } from '../common/utils/history-pagination.util.js';
import { SALES_ORDER_CLOSED_STATUSES } from '../sales/helpers/sales-order-cancel.helpers.js';

export const CUSTOMER_VEHICLE_PARTY_LIMIT = 100;
export const CUSTOMER_OPEN_ORDERS_LIMIT = 100;

/** Open (not yet invoiced / cancelled) orders, filtered on the server so they never fall off the history page. */
export function buildOpenSalesOrdersArgs(
  tenantId: string,
  customerId: string,
  authorizedSiteIds: readonly string[],
) {
  return {
    ...salesOrdersHistorySlice({ take: CUSTOMER_OPEN_ORDERS_LIMIT }),
    where: {
      tenant_id: tenantId,
      customer_id: customerId,
      site_id: { in: [...authorizedSiteIds] },
      status: { notIn: [...SALES_ORDER_CLOSED_STATUSES] },
      invoice_only: false,
    },
  } satisfies Prisma.SalesOrderFindManyArgs;
}

export function buildOpenWorkshopOrdersArgs(
  tenantId: string,
  customerId: string,
  authorizedSiteIds: readonly string[],
) {
  return {
    ...workshopOrdersHistorySlice('customer-detail', {
      take: CUSTOMER_OPEN_ORDERS_LIMIT,
    }),
    where: {
      tenant_id: tenantId,
      customer_id: customerId,
      site_id: { in: [...authorizedSiteIds] },
      status: { notIn: ['INVOICED', 'CANCELLED'] },
    },
  } satisfies Prisma.WorkshopOrderFindManyArgs;
}

const DEFAULT_BILL_TO_SUMMARY_SELECT = {
  id: true,
  type: true,
  company_name: true,
  first_name: true,
  last_name: true,
} as const;

export type CustomerDetailRecord = Prisma.CustomerGetPayload<{
  include: {
    default_bill_to_customer: {
      select: typeof DEFAULT_BILL_TO_SUMMARY_SELECT;
    };
    vehicles: true;
    sales_orders: true;
    workshop_orders: {
      include: {
        tasks: {
          include: {
            line_items: {
              select: {
                quantity: true;
                unit_price: true;
              };
            };
          };
        };
        vehicle: true;
      };
    };
    invoices: true;
    vehicle_parties: {
      include: {
        vehicle: {
          select: {
            id: true;
            make: true;
            model: true;
            plate: true;
            vin: true;
          };
        };
      };
    };
    communication_states: {
      select: {
        controller_legal_entity_id: true;
      };
    };
  };
}>;

export function buildCustomerDetailInclude(
  pagination: HistoryPagination,
  authorizedSiteIds: readonly string[],
  tenantId: string,
) {
  const slice = { skip: pagination.skip, take: pagination.limit };

  return {
    default_bill_to_customer: { select: DEFAULT_BILL_TO_SUMMARY_SELECT },
    vehicles: {
      include: {
        location: true,
        reserved_for_customer: true,
      },
    },
    sales_orders: {
      ...salesOrdersHistorySlice(slice),
      where: { site_id: { in: [...authorizedSiteIds] }, invoice_only: false },
    },
    workshop_orders: {
      ...workshopOrdersHistorySlice('customer-detail', slice),
      where: { site_id: { in: [...authorizedSiteIds] } },
    },
    invoices: invoicesHistorySlice(slice),
    vehicle_parties: {
      where: { tenant_id: tenantId },
      orderBy: { createdAt: 'desc' },
      take: CUSTOMER_VEHICLE_PARTY_LIMIT,
      include: {
        vehicle: {
          select: {
            id: true,
            make: true,
            model: true,
            plate: true,
            vin: true,
          },
        },
      },
    },
    communication_states: {
      where: {
        tenant_id: tenantId,
        controller_legal_entity: { is_active: true },
      },
      select: {
        controller_legal_entity_id: true,
      },
    },
  } satisfies Prisma.CustomerInclude;
}
