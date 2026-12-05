import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  proposeVehicleNoticeCreateInputSchema,
  type ProposeVehicleNoticeCreateInput,
} from './vehicle-notice-propose.schema.js';
import { VehicleNoticeService } from './vehicle-notice.service.js';

export type VehicleNoticeProposeDeps = {
  prisma: PrismaService;
  tenantContext: TenantContextService;
};

/** The notice a proposal would create; nothing is written. */
export type VehicleNoticeProposalPreview = {
  entity: 'VehicleNotice';
  op: 'create';
  vehicle_id: string;
  type: ProposeVehicleNoticeCreateInput['type'];
  title: string;
  body: string | null;
};

/** Side-effect-free preview: checks the vehicle belongs to the tenant and echoes the notice. */
export async function previewVehicleNoticeCreate(
  deps: VehicleNoticeProposeDeps,
  input: unknown,
): Promise<VehicleNoticeProposalPreview> {
  const parsed = proposeVehicleNoticeCreateInputSchema.parse(input);
  const tenantId = await deps.tenantContext.getTenantId();
  const vehicle = await deps.prisma.vehicle.findFirst({
    where: { id: parsed.vehicle_id, tenant_id: tenantId },
    select: { id: true },
  });
  if (!vehicle) {
    throw new NotFoundException(
      `Vehicle with ID ${parsed.vehicle_id} not found`,
    );
  }
  return {
    entity: 'VehicleNotice',
    op: 'create',
    vehicle_id: parsed.vehicle_id,
    type: parsed.type,
    title: parsed.title,
    body: parsed.body ?? null,
  };
}

/** Applies an approved proposal; the approving user is the actor and the role check applies to them. */
export async function applyVehicleNoticeCreate(
  deps: VehicleNoticeProposeDeps,
  input: unknown,
): Promise<{ id: string; vehicle_id: string }> {
  const parsed = proposeVehicleNoticeCreateInputSchema.parse(input);
  const service = new VehicleNoticeService(deps.prisma, deps.tenantContext);
  const created = await service.create(parsed.vehicle_id, {
    type: parsed.type,
    title: parsed.title,
    body: parsed.body,
  });
  return { id: created.id, vehicle_id: parsed.vehicle_id };
}
