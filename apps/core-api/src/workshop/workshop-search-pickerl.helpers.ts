import type { PrismaService } from '../prisma/prisma.service.js';
import { attachPickerlDue } from '../vehicle/pickerl/attach-pickerl-due.js';
import { VehiclePickerlBarrierService } from '../vehicle/vehicle-pickerl-barrier.service.js';

/** The inspection records the §57a due month of a search hit is computed from. */
export function searchInspectionRecords(tenantId: string) {
  return {
    where: { tenant_id: tenantId },
    orderBy: [
      { inspected_on: 'asc' as const },
      { plaketten_valid_until_year: 'asc' as const },
      { plaketten_valid_until_month: 'asc' as const },
    ],
    select: {
      inspected_on: true,
      plaketten_valid_until_year: true,
      plaketten_valid_until_month: true,
      source: true,
      external_inspection_result_id: true,
    },
  };
}

type SearchHit = Parameters<typeof attachPickerlDue>[0] & { id: string };

/** AUT-3922: each hit carries `pickerl_due` like the vehicle detail, so intake can name a due §57a. */
export async function attachSearchPickerlDue<T extends SearchHit>(
  prisma: PrismaService,
  tenantId: string,
  vehicles: T[],
  onDate: Date,
) {
  const barriers = await new VehiclePickerlBarrierService(
    prisma,
  ).loadBarrierFlagsByVehicleIds(
    tenantId,
    vehicles.map((vehicle) => vehicle.id),
  );
  return vehicles.map((vehicle) =>
    attachPickerlDue(
      { ...vehicle, pickerl_barriers: barriers.get(vehicle.id) },
      onDate,
    ),
  );
}
