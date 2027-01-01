import { omitIntakeSnapshot } from '../common/omit-intake-snapshot.js';
import { omitInvoiceSnapshot } from '../invoices/invoice-response.mapper.js';
import {
  projectVehicleListOperationalFields,
  projectVehicleOperationalFields,
} from '../common/projections/vehicle-entity.projection.js';
import { viennaIsoDay } from '../vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import { omitKaufvertragArchiveInternals } from '../vehicle-stock/kaufvertrag/kaufvertrag-sale-response.js';
import { toGewaehrleistungReadFields } from '../vehicle-stock/vehicle-sale.warranty.js';
import { attachPickerlDue } from './pickerl/attach-pickerl-due.js';
import type { PickerlBarrierFlags } from './pickerl/apply-pickerl-record-selection.js';
import { stripVehicleIdentityResolutionState } from './vehicle-identity.util.js';
import { omitCustomFields } from '../custom-fields/custom-fields.validation.js';
import { withCanonicalPhones } from '../customer/customer-phones.js';
import { toPartyResponse } from './vehicle-party-response.mapper.js';
import { splitOpenNotices } from './vehicle-notice.mapper.js';
import type { VehiclePersistenceService } from './vehicle-persistence.service.js';

type VehicleListRow = Awaited<
  ReturnType<VehiclePersistenceService['listVehicles']>
>['rows'][number];

type VehicleDetailRow = NonNullable<
  Awaited<ReturnType<VehiclePersistenceService['findVehicleDetail']>>
>;

export function toVehicleListResponse(input: {
  rows: VehicleListRow[];
  total: number;
  page: number;
  pageSize: number;
  authorizedSiteIds: readonly string[];
}) {
  return {
    data: projectVehicleListOperationalFields(
      input.rows.map((row) => {
        const stripped = stripVehicleIdentityResolutionState(row);
        return {
          ...stripped,
          ...(stripped.customer
            ? { customer: omitCustomFields(stripped.customer) }
            : {}),
        };
      }),
      input.authorizedSiteIds,
    ),
    meta: {
      total: input.total,
      page: input.page,
      pageSize: input.pageSize,
      pageCount: Math.ceil(input.total / input.pageSize),
    },
  };
}

export function toVehicleDetailResponse(
  vehicle: VehicleDetailRow,
  authorizedSiteIds: readonly string[],
  onDate: Date,
  pickerlBarriers?: PickerlBarrierFlags,
) {
  const today = viennaIsoDay(onDate);
  const { parties, notices, invoices, ...rest } = vehicle;
  const stripped = stripVehicleIdentityResolutionState({
    ...rest,
    workshop_orders: rest.workshop_orders?.map(omitIntakeSnapshot),
    open_workshop_orders: rest.open_workshop_orders?.map(omitIntakeSnapshot),
    // The snapshot is private: a margin-scheme invoice carries the Einstand in it (AUT-3578).
    invoices: invoices?.map((invoice) => omitInvoiceSnapshot(invoice)),
    sales: vehicle.sales.map((sale) => ({
      ...omitKaufvertragArchiveInternals(sale),
      ...toGewaehrleistungReadFields(sale, today),
    })),
  });
  const projected = projectVehicleOperationalFields(
    {
      ...stripped,
      ...(stripped.customer
        ? {
            customer: withCanonicalPhones(omitCustomFields(stripped.customer)),
          }
        : {}),
      ...(stripped.reserved_for_customer
        ? {
            reserved_for_customer: omitCustomFields(
              stripped.reserved_for_customer,
            ),
          }
        : {}),
    },
    authorizedSiteIds,
  );

  return attachPickerlDue(
    {
      ...projected,
      parties: (parties ?? []).map((party) => toPartyResponse(party, today)),
      ...splitOpenNotices(notices ?? []),
      pickerl_barriers: pickerlBarriers,
    },
    onDate,
  );
}
