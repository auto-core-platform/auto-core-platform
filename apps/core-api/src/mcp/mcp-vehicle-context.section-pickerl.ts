import { attachPickerlDue } from '../vehicle/pickerl/attach-pickerl-due.js';
import type { VehicleContextSectionDeps } from './mcp-vehicle-context.section-context.js';

export async function loadPickerlDue(
  deps: VehicleContextSectionDeps,
  tenantId: string,
  vehicle: {
    id: string;
    first_registration_date: Date | null;
  },
  asOf: Date,
) {
  const latestInspection = await deps.prisma.vehicleInspectionRecord.findFirst({
    where: { tenant_id: tenantId, vehicle_id: vehicle.id },
    orderBy: [{ inspected_on: 'desc' }, { id: 'desc' }],
    select: {
      inspected_on: true,
      plaketten_valid_until_year: true,
      plaketten_valid_until_month: true,
    },
  });
  const pickerl_barriers = await deps.pickerlBarriers.loadBarrierFlags(
    tenantId,
    vehicle.id,
  );
  const { pickerl_due } = attachPickerlDue(
    {
      ...vehicle,
      inspection_records: latestInspection ? [latestInspection] : [],
      pickerl_barriers,
    },
    asOf,
  );
  return pickerl_due;
}
