import type { PickerlHideReason } from '@prisma/client';
import type { PickerlHiddenDto } from '../dto/pickerl-hide.dto.js';

export interface PickerlHiddenRow {
  vehicle_id: string;
  reason: PickerlHideReason;
  note: string | null;
  due_month: string | null;
  customer_id: string | null;
  hidden_at: Date;
  hidden_by_member?: {
    user?: {
      firstName: string | null;
      lastName: string | null;
      email: string;
    } | null;
  } | null;
}

/**
 * A hide only counts while the vehicle still has the due month and keeper it was hidden with: a new plaque moves
 * the due month and a keeper change moves the customer, which brings the vehicle back without any write (AUT-1810).
 */
export function isPickerlHideEffective(
  row: Pick<PickerlHiddenRow, 'due_month' | 'customer_id'>,
  vehicle: { customer_id?: string | null },
  dueMonth: string | null,
): boolean {
  return (
    (row.due_month ?? null) === dueMonth &&
    (row.customer_id ?? null) === (vehicle.customer_id ?? null)
  );
}

export function toPickerlHiddenDto(
  row: PickerlHiddenRow,
  hiddenBy: string | null,
): PickerlHiddenDto {
  return {
    reason: row.reason,
    note: row.note,
    hidden_at: row.hidden_at.toISOString(),
    hidden_by: hiddenBy,
  };
}

/** Hidden rows by vehicle, kept only where the hide still counts. */
export function indexEffectiveHides<
  TVehicle extends {
    id: string;
    customer_id?: string | null;
    pickerl_due: { due_month?: string | null };
  },
>(
  vehicles: TVehicle[],
  rows: PickerlHiddenRow[],
): Map<string, PickerlHiddenRow> {
  const rowByVehicle = new Map(rows.map((row) => [row.vehicle_id, row]));
  const effective = new Map<string, PickerlHiddenRow>();
  for (const vehicle of vehicles) {
    const row = rowByVehicle.get(vehicle.id);
    if (
      row &&
      isPickerlHideEffective(
        row,
        vehicle,
        vehicle.pickerl_due.due_month ?? null,
      )
    ) {
      effective.set(vehicle.id, row);
    }
  }
  return effective;
}
