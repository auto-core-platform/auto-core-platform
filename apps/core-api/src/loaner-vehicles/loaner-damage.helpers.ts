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
    repairOrderId: row.repair_order_id,
    hasPhoto,
    createdAt: row.createdAt,
  };
}

/** Damages matching `where`, oldest first, without photos; `take` keeps only the newest ones. */
async function findDamages(
  db: Pick<Prisma.TransactionClient, 'loanerVehicleDamage'>,
  where: Prisma.LoanerVehicleDamageWhereInput,
  take?: number,
) {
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
      repaired_at: true,
      repair_order_id: true,
      cost_bearer: true,
      createdAt: true,
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take,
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

/** Newest known damages of a fleet vehicle, oldest first, without photos (tenant-scoped). */
export async function listLoanerVehicleDamages(
  db: Pick<Prisma.TransactionClient, 'loanerVehicleDamage'>,
  tenantId: string,
  loanerVehicleId: string,
) {
  return findDamages(
    db,
    {
      tenant_id: tenantId,
      loaner_vehicle_id: loanerVehicleId,
      repaired_at: null,
    },
    LOANER_DAMAGE_LIST_LIMIT,
  );
}

/**
 * AUT-3991: the damages printed on one booking's protocol. `atHandover` is what was known when this
 * loan started (this hand-over plus every loan handed over earlier), so later loans never change an
 * old protocol. It goes by hand-over order, not by damage timestamps: a vehicle has only one loan out
 * at a time. A booking that is not handed over yet shows all damages known today. No list limit: the
 * protocol must be complete. AUT-3996: a damage repaired before the hand-over is left out.
 */
export async function listLoanerBookingDamages(
  db: Pick<Prisma.TransactionClient, 'loanerVehicleDamage'>,
  tenantId: string,
  booking: {
    id: string;
    loaner_vehicle_id: string;
    handed_over_at: Date | null;
  },
) {
  const vehicle = {
    tenant_id: tenantId,
    loaner_vehicle_id: booking.loaner_vehicle_id,
  };
  const knownAtHandover: Prisma.LoanerVehicleDamageWhereInput =
    booking.handed_over_at
      ? {
          OR: [
            { booking_id: booking.id, phase: 'HANDOVER' },
            {
              booking: { handed_over_at: { lt: booking.handed_over_at } },
              OR: [
                { repaired_at: null },
                { repaired_at: { gt: booking.handed_over_at } },
              ],
            },
          ],
        }
      : { repaired_at: null };
  const [atHandover, newAtReturn] = await Promise.all([
    findDamages(db, { ...vehicle, ...knownAtHandover }),
    findDamages(db, { ...vehicle, booking_id: booking.id, phase: 'RETURN' }),
  ]);
  return { atHandover, newAtReturn };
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
