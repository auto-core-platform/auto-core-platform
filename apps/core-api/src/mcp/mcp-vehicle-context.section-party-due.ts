import {
  loadMcpActiveParties,
  loadMcpOpenNotices,
  loadMcpOpenServiceDue,
} from './mcp-vehicle-party-context.js';
import { type McpVehicleContextSection } from './mcp-vehicle-context.mapper.js';
import { type VehicleContextSections } from './mcp-vehicle-context-fit.util.js';
import type { VehicleContextSectionDeps } from './mcp-vehicle-context.section-context.js';
import { loadPickerlDue } from './mcp-vehicle-context.section-pickerl.js';

/** Tenant-wide `parties`, `due_dates`, and `notices` sections; needs no active site. Read only. */
export async function loadPartyAndDueSections(
  deps: VehicleContextSectionDeps,
  wanted: McpVehicleContextSection[],
  tenantId: string,
  vehicle: {
    id: string;
    first_registration_date: Date | null;
    pickerl_annual: boolean;
    hu_au_applies: boolean;
    hu_au_due_date: Date | null;
  },
  asOf: Date,
): Promise<VehicleContextSections> {
  const sections: VehicleContextSections = {};
  if (wanted.includes('parties')) {
    sections.parties = {
      state: 'ok',
      data: {
        parties: await loadMcpActiveParties(
          deps.prisma,
          tenantId,
          vehicle.id,
          asOf,
        ),
      },
    };
  }
  if (wanted.includes('due_dates')) {
    const openServiceDue = await loadMcpOpenServiceDue(
      deps.prisma,
      tenantId,
      vehicle.id,
    );
    sections.due_dates = {
      state: 'ok',
      data: {
        pickerl_due: await loadPickerlDue(deps, tenantId, vehicle, asOf),
        open_service_due_total: openServiceDue.total,
        open_service_due: openServiceDue.rows,
      },
    };
  }
  if (wanted.includes('notices')) {
    const notices = await loadMcpOpenNotices(deps.prisma, tenantId, vehicle.id);
    sections.notices = {
      state: 'ok',
      data: { open_notices_total: notices.total, notices: notices.rows },
    };
  }
  return sections;
}
