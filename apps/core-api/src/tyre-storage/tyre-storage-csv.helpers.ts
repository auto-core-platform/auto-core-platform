import type { TyreSetResponseDto } from './dto/tyre-set.dto.js';

export const DUE_FOR_SWAP_CSV_HEADER =
  'label,season,planned_swap_on,customer,phone,email,plate,bin_label,location_code,appointment_at,workshop_order_number,condition';

const FORMULA_PREFIXES = ['=', '+', '-', '@', '\t', '\r'];

/** Prefixes spreadsheet-formula starters with an apostrophe and quotes CSV special characters. */
export function escapeCsvValue(value: string): string {
  const guarded = FORMULA_PREFIXES.some((prefix) => value.startsWith(prefix))
    ? `'${value}`
    : value;
  if (
    guarded.includes(',') ||
    guarded.includes('"') ||
    guarded.includes('\n')
  ) {
    return `"${guarded.replaceAll('"', '""')}"`;
  }
  return guarded;
}

const PHONE_PATTERN = /^\+[0-9][0-9 ()/-]*$/;

/** Phone-only exception to the formula guard: a full E.164-style match stays dialable. */
export function escapeCsvPhone(value: string): string {
  return PHONE_PATTERN.test(value) ? value : escapeCsvValue(value);
}

export function dueForSwapCsvLine(
  row: TyreSetResponseDto,
  seasonLabel: string,
): string {
  return [
    escapeCsvValue(row.label),
    escapeCsvValue(seasonLabel),
    row.plannedSwapOn ?? '',
    escapeCsvValue(row.customerName ?? ''),
    escapeCsvPhone(row.customerPhone ?? ''),
    escapeCsvValue(row.customerEmail ?? ''),
    escapeCsvValue(row.vehiclePlate ?? ''),
    escapeCsvValue(row.binLabel ?? ''),
    escapeCsvValue(row.locationCode ?? ''),
    row.nextWorkshopOrder?.scheduledStartAt ?? '',
    escapeCsvValue(row.nextWorkshopOrder?.orderNumber ?? ''),
    row.latestMeasurement?.worstStatus ?? '',
  ].join(',');
}
