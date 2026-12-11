import type {
  LoanerDamagePhase,
  LoanerVehicleDamage,
  Prisma,
} from '@prisma/client';
import type { LoanerDamageInputDto } from './dto/loaner-damage.dto.js';
import { LOANER_DAMAGE_LIST_LIMIT } from './loaner-damage.rules.js';

type DamageListRow = Omit<LoanerVehicleDamage, 'photo_data_url'>;

export function mapLoanerDamage(row: DamageListRow, hasPhoto: boolean) {
  return {
    id: row.id,
    loanerVehicleId: row.loaner_vehicle_id,
    bookingId: row.booking_id,
    phase: row.phase,
    zone: row.zone,
    note: row.note,
    hasPhoto,
    createdAt: row.createdAt,
  };
}

/** Newest known damages of a fleet vehicle, oldest first, without photos (tenant-scoped). */
export async function listLoanerVehicleDamages(
  db: Pick<Prisma.TransactionClient, 'loanerVehicleDamage'>,
  tenantId: string,
  loanerVehicleId: string,
) {
  const where = { tenant_id: tenantId, loaner_vehicle_id: loanerVehicleId };
  const rows = await db.loanerVehicleDamage.findMany({
    where,
    select: {
      id: true,
      tenant_id: true,
      loaner_vehicle_id: true,
      booking_id: true,
      phase: true,
      zone: true,
      note: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: LOANER_DAMAGE_LIST_LIMIT,
  });
  const withPhoto = await db.loanerVehicleDamage.findMany({
    where: {
      ...where,
      id: { in: rows.map((row) => row.id) },
      photo_data_url: { not: null },
    },
    select: { id: true },
  });
  const photoIds = new Set(withPhoto.map((row) => row.id));
  return rows
    .reverse()
    .map((row) => mapLoanerDamage(row, photoIds.has(row.id)));
}

/** Photo of one damage of a fleet vehicle, or null (tenant-scoped). */
export async function findLoanerDamagePhoto(
  db: Pick<Prisma.TransactionClient, 'loanerVehicleDamage'>,
  tenantId: string,
  loanerVehicleId: string,
  damageId: string,
): Promise<string | null> {
  const row = await db.loanerVehicleDamage.findFirst({
    where: {
      tenant_id: tenantId,
      loaner_vehicle_id: loanerVehicleId,
      id: damageId,
    },
    select: { photo_data_url: true },
  });
  return row?.photo_data_url ?? null;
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
