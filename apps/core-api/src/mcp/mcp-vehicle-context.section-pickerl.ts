import { attachPickerlDue } from '../vehicle/pickerl/attach-pickerl-due.js';
import type { VehicleContextSectionDeps } from './mcp-vehicle-context.section-context.js';

/** Internal source hint: never part of the MCP contract. */
const MCP_HIDDEN_WARNING_CODES = new Set(['WKO_GUIDANCE_NOT_RIS_VERIFIED']);
/** Delivered as a stable code only; clients translate it, the server sends no prose. */
const MCP_CODE_ONLY_WARNING_CODES = new Set(['VEHICLE_CLASS_ASSUMED_M1']);

export function toMcpPickerlWarnings(
  warnings: ReadonlyArray<{ code: string; message: string }>,
): Array<{ code: string; message?: string }> {
  return warnings
    .filter((warning) => !MCP_HIDDEN_WARNING_CODES.has(warning.code))
    .map((warning) =>
      MCP_CODE_ONLY_WARNING_CODES.has(warning.code)
        ? { code: warning.code }
        : warning,
    );
}

export async function loadPickerlDue(
  deps: VehicleContextSectionDeps,
  tenantId: string,
  vehicle: {
    id: string;
    first_registration_date: Date | null;
    pickerl_annual: boolean;
    hu_au_applies: boolean;
    hu_au_due_date: Date | null;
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
  return {
    ...pickerl_due,
    warnings: toMcpPickerlWarnings(pickerl_due.warnings),
  };
}
