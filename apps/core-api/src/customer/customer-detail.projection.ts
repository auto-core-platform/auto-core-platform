import { omitIntakeSnapshot } from '../common/omit-intake-snapshot.js';
import { omitInvoiceSnapshot } from '../invoices/invoice-response.mapper.js';
import {
  projectVehicleListOperationalFields,
  stripWorkshopOrdersVehicleIdentity,
} from '../common/projections/vehicle-entity.projection.js';
import { omitCustomFields } from '../custom-fields/custom-fields.validation.js';
import { stripVehicleIdentityResolutionState } from '../vehicle/vehicle-identity.util.js';
import {
  buildHistoryMeta,
  type HistoryPagination,
} from '../common/utils/history-pagination.util.js';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { toCustomerVehiclePartyResponse } from '../vehicle/vehicle-party-response.mapper.js';
import {
  customerPhones,
  withoutHiddenPhoneColumns,
} from './customer-phones.js';
import type { CustomerDetailRecord } from './customer-detail.query.js';

export interface CustomerDetailCounts {
  workshopOrders: number;
  invoices: number;
}

type CustomerDetailProjectionInput = Omit<
  CustomerDetailRecord,
  'vehicles' | 'workshop_orders' | 'vehicle_parties' | 'communication_states'
> & {
  vehicles?: CustomerDetailRecord['vehicles'];
  vehicle_parties?: CustomerDetailRecord['vehicle_parties'];
  communication_states?: CustomerDetailRecord['communication_states'];
  workshop_orders?: Array<
    Record<string, unknown> & {
      vehicle?: CustomerDetailRecord['workshop_orders'][number]['vehicle'];
    }
  >;
};

export function projectCustomerDetail(
  customer: CustomerDetailProjectionInput,
  pagination: HistoryPagination,
  counts: CustomerDetailCounts,
  authorizedSiteIds: readonly string[],
  openOrders: {
    salesOrders: unknown[];
    workshopOrders: Array<Record<string, unknown>>;
  } = { salesOrders: [], workshopOrders: [] },
) {
  const { communication_states, ...customerRest } = customer;

  return {
    ...withoutHiddenPhoneColumns(customerRest),
    phone_numbers: customerPhones(customer),
    // The snapshot is private: a margin-scheme invoice carries the Einstand in it (AUT-3578).
    invoices: customerRest.invoices?.map((invoice) =>
      omitInvoiceSnapshot(invoice),
    ),
    vehicles: projectVehicleListOperationalFields(
      customer.vehicles?.map((vehicle): Record<string, unknown> => {
        const stripped = omitCustomFields(
          stripVehicleIdentityResolutionState(vehicle),
        ) as Record<string, unknown> & {
          reserved_for_customer?: { custom_fields?: unknown } | null;
        };
        if (stripped.reserved_for_customer) {
          return {
            ...stripped,
            reserved_for_customer: omitCustomFields(
              stripped.reserved_for_customer,
            ),
          };
        }
        return stripped;
      }),
      authorizedSiteIds,
    ),
    workshop_orders: stripWorkshopOrdersVehicleIdentity(
      customer.workshop_orders?.map(omitIntakeSnapshot),
      authorizedSiteIds,
    ),
    open_sales_orders: openOrders.salesOrders,
    open_workshop_orders: stripWorkshopOrdersVehicleIdentity(
      openOrders.workshopOrders.map(omitIntakeSnapshot),
      authorizedSiteIds,
    ),
    vehicle_parties: customer.vehicle_parties?.map((party) =>
      toCustomerVehiclePartyResponse(party, viennaIsoDay(new Date())),
    ),
    communication_controller_legal_entity_ids: (communication_states ?? []).map(
      (state) => state.controller_legal_entity_id,
    ),
    workshop_orders_meta: buildHistoryMeta(pagination, counts.workshopOrders),
    invoices_meta: buildHistoryMeta(pagination, counts.invoices),
  };
}
