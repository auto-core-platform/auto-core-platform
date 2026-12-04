import type { PrismaService } from '../prisma/prisma.service.js';
import {
  worstTyreStatus,
  type TyreEvaluation,
} from '../tyre-measurement/tyre-evaluation.js';
import { loadLatestTyreMeasurements } from '../tyre-storage/tyre-set-latest-measurement.js';
import type { PlannerTyreSetDto } from './dto/workshop-planner.dto.js';

type PlannerTyreSetReader = Pick<PrismaService, 'tyreSet' | 'tyreMeasurement'>;

/**
 * Stored (IN_STORAGE) tyre sets of the planned vehicles on the site, grouped by vehicle id.
 * One tyre-set query per planner request, plus the batched latest-measurement read.
 */
export async function loadPlannerTyreSets(
  prisma: PlannerTyreSetReader,
  tenantId: string,
  siteId: string,
  orders: ReadonlyArray<{ vehicle: { id: string } | null }>,
): Promise<Map<string, PlannerTyreSetDto[]>> {
  const vehicleIds = [
    ...new Set(orders.flatMap((o) => (o.vehicle ? [o.vehicle.id] : []))),
  ];
  const byVehicle = new Map<string, PlannerTyreSetDto[]>();
  if (vehicleIds.length === 0) return byVehicle;

  const sets = await prisma.tyreSet.findMany({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      status: 'IN_STORAGE',
      vehicle_id: { in: vehicleIds },
    },
    select: {
      id: true,
      vehicle_id: true,
      label: true,
      season: true,
      bin_label: true,
      location: { select: { code: true } },
    },
    orderBy: [{ label: 'asc' }, { id: 'asc' }],
  });
  const latest = await loadLatestTyreMeasurements(
    prisma,
    { tenantId, siteId },
    sets.map((set) => set.id),
  );

  for (const set of sets) {
    if (!set.vehicle_id) continue;
    const wheels = latest.get(set.id)?.wheels ?? [];
    const dto: PlannerTyreSetDto = {
      id: set.id,
      label: set.label,
      season: set.season,
      locationCode: set.location?.code ?? null,
      binLabel: set.bin_label,
      worstStatus: worstTyreStatus(
        wheels.map((w) => (w.evaluation as unknown as TyreEvaluation).status),
      ),
    };
    byVehicle.set(set.vehicle_id, [
      ...(byVehicle.get(set.vehicle_id) ?? []),
      dto,
    ]);
  }
  return byVehicle;
}
