import {
  Prisma,
  VehicleInspectionRecordSource,
  VehicleInspectionType,
} from '@prisma/client';
import {
  endOfMonthUtc,
  formatYearMonth,
  parseYearMonthString,
  toViennaDayString,
} from '../vehicle/pickerl/pickerl-date.util.js';

export const PICKERL_MONTH_PATTERN = /^20\d{2}-(0[1-9]|1[0-2])$/;

const DAY_MS = 86_400_000;

/**
 * The sticker was on the car before the dealer took it: dated the day before the receipt, so an inspection
 * done from then on is newer, and never after the sticker month itself (an expired sticker).
 */
export function purchasePickerlInspectedOn(
  stickerMonth: string,
  receivedAt: Date,
): Date {
  const yesterday = toViennaDayString(new Date(receivedAt.getTime() - DAY_MS));
  const monthEnd = endOfMonthUtc(parseYearMonthString(stickerMonth))
    .toISOString()
    .slice(0, 10);
  const day = yesterday < monthEnd ? yesterday : monthEnd;
  return new Date(`${day}T00:00:00.000Z`);
}

/**
 * AUT-3604: writes the sticker month noted at the purchase into the vehicle's inspection records.
 * Nothing is added while the latest record already shows that month.
 */
export async function recordPurchasePickerl(params: {
  tx: Prisma.TransactionClient;
  tenantId: string;
  vehicleId: string;
  stickerMonth: string;
  purchaseId: string;
  purchaseNumber: string;
  receivedAt: Date;
  userId?: string;
}): Promise<void> {
  const { tx, tenantId, vehicleId, stickerMonth } = params;
  const latest = await tx.vehicleInspectionRecord.findFirst({
    where: { tenant_id: tenantId, vehicle_id: vehicleId },
    orderBy: [{ inspected_on: 'desc' }, { createdAt: 'desc' }],
    select: {
      plaketten_valid_until_year: true,
      plaketten_valid_until_month: true,
    },
  });
  if (
    latest &&
    formatYearMonth({
      year: latest.plaketten_valid_until_year,
      month: latest.plaketten_valid_until_month,
    }) === stickerMonth
  ) {
    return;
  }
  const { year, month } = parseYearMonthString(stickerMonth);
  await tx.vehicleInspectionRecord.create({
    data: {
      tenant_id: tenantId,
      vehicle_id: vehicleId,
      inspection_type: VehicleInspectionType.PICKERL_57A,
      inspected_on: purchasePickerlInspectedOn(stickerMonth, params.receivedAt),
      plaketten_valid_until_year: year,
      plaketten_valid_until_month: month,
      source: VehicleInspectionRecordSource.MANUAL,
      notes: params.purchaseNumber,
      vehicle_purchase_id: params.purchaseId,
      created_by_user_id: params.userId ?? null,
    },
  });
}

/**
 * A cancelled purchase takes its record back, so a corrected purchase does not contradict it.
 * Records from any other source stay.
 */
export async function removePurchasePickerl(params: {
  tx: Prisma.TransactionClient;
  tenantId: string;
  purchaseId: string;
}): Promise<void> {
  await params.tx.vehicleInspectionRecord.deleteMany({
    where: {
      tenant_id: params.tenantId,
      vehicle_purchase_id: params.purchaseId,
    },
  });
}
