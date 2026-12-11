import type {
  LoanerDamagePhase,
  LoanerVehicleDamage,
  Prisma,
} from '@prisma/client';
import type { LoanerDamageInputDto } from './dto/loaner-damage.dto.js';

export function mapLoanerDamage(row: LoanerVehicleDamage) {
  return {
    id: row.id,
    loanerVehicleId: row.loaner_vehicle_id,
    bookingId: row.booking_id,
    phase: row.phase,
    zone: row.zone,
    note: row.note,
    photoDataUrl: row.photo_data_url,
    createdAt: row.createdAt,
  };
}

/** Known damages of a fleet vehicle, oldest first (tenant-scoped). */
export async function listLoanerVehicleDamages(
  db: Pick<Prisma.TransactionClient, 'loanerVehicleDamage'>,
  tenantId: string,
  loanerVehicleId: string,
) {
  const rows = await db.loanerVehicleDamage.findMany({
    where: { tenant_id: tenantId, loaner_vehicle_id: loanerVehicleId },
    orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
  });
  return rows.map(mapLoanerDamage);
}

/** Persists the damages captured in a hand-over or return protocol; returns how many were stored. */
export async function recordLoanerDamages(
  tx: Pick<Prisma.TransactionClient, 'loanerVehicleDamage'>,
  args: {
    tenantId: string;
    loanerVehicleId: string;
    bookingId: string;
    phase: LoanerDamagePhase;
    damages: LoanerDamageInputDto[] | undefined;
  },
): Promise<number> {
  const damages = args.damages ?? [];
  if (damages.length === 0) {
    return 0;
  }
  const result = await tx.loanerVehicleDamage.createMany({
    data: damages.map((damage) => ({
      tenant_id: args.tenantId,
      loaner_vehicle_id: args.loanerVehicleId,
      booking_id: args.bookingId,
      phase: args.phase,
      zone: damage.zone,
      note: damage.note,
      photo_data_url: damage.photoDataUrl ?? null,
    })),
  });
  return result.count;
}
