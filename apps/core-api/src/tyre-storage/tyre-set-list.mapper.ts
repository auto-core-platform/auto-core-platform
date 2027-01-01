import type { Prisma } from '@prisma/client';
import type { TyreSetResponseDto } from './dto/tyre-set.dto.js';
import { hasOtherHolder } from './tyre-set-owner.js';
import { customerNameWithContact } from '../common/format/customer-name.js';
import { furtherPhonesField } from '../customer/customer-phones.js';
import {
  billedStorageFeePeriod,
  type StorageFeeState,
} from './tyre-storage-fee.helpers.js';

type TyreSetListRow = Prisma.TyreSetGetPayload<{
  include: {
    customer: {
      select: {
        type: true;
        first_name: true;
        last_name: true;
        company_name: true;
        phone: true;
        further_phones: true;
        email: true;
      };
    };
    vehicle: { select: { plate: true; customer_id: true } };
    location: { select: { code: true } };
  };
}> &
  StorageFeeState;

/** List-row mapping aligned with {@link TyreStorageService} list responses (no events). */
export function toTyreSetListRowDto(
  row: TyreSetListRow,
  canReadCustomer: boolean,
): TyreSetResponseDto {
  return {
    id: row.id,
    number: row.number,
    ...(canReadCustomer ? { customerId: row.customer_id } : {}),
    vehicleId: row.vehicle_id,
    siteId: row.site_id,
    locationId: row.location_id,
    locationCode: row.location?.code ?? null,
    label: row.label,
    season: row.season,
    tyreCount: row.tyre_count,
    rimType: row.rim_type,
    brand: row.brand,
    model: row.model,
    dimension: row.dimension,
    dotCodes: row.dot_codes,
    treadDepthMm: row.tread_depth_mm_json as Record<string, number> | null,
    conditionNotes: row.condition_notes,
    status: row.status,
    storedSince: row.stored_since?.toISOString().slice(0, 10) ?? null,
    plannedSwapOn: row.planned_swap_on?.toISOString().slice(0, 10) ?? null,
    swapRemindedAt: row.swap_reminded_at?.toISOString() ?? null,
    customerInformedAt: row.customer_informed_at?.toISOString() ?? null,
    binLabel: row.bin_label,
    storageFeePeriod: billedStorageFeePeriod(row),
    ...(canReadCustomer
      ? {
          customerName: customerNameWithContact(row.customer),
          customerPhone: row.customer.phone,
          customerFurtherPhones: furtherPhonesField(row.customer)
            .further_phones,
          customerEmail: row.customer.email,
        }
      : {}),
    vehiclePlate: row.vehicle?.plate ?? null,
    otherHolder: hasOtherHolder(row.customer_id, row.vehicle?.customer_id),
  };
}
