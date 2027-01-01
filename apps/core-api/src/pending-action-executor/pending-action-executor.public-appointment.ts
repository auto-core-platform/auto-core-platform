import { pickEmailHolder } from '../customer/customer-shared-email.js';
import { z } from 'zod';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import {
  applyCustomerCreateProposal,
  enrichCustomerCreateProposal,
} from '../customer/customer-propose.js';
import { normalizePlate } from '../vehicle/vehicle-plate.util.js';
import {
  applyVehicleCreateProposal,
  enrichVehicleCreateProposal,
} from '../vehicle/vehicle-propose.js';
import type { WorkshopBookingPackageService } from '../workshop/workshop-booking-package.service.js';
import type {
  PendingActionExecutor,
  PendingActionType,
} from './pending-action-executor.types.js';

const uuid = z.string().uuid();

/** Pipeline input and stored proposal payload of a public appointment request (ADR-0042 section 4). */
export const publicAppointmentInputSchema = z
  .object({
    site_id: uuid,
    bay_id: uuid,
    appointment_type_id: uuid.optional(),
    duration_minutes: z.number().int().positive(),
    scheduled_start_at: z.string().min(1),
    scheduled_end_at: z.string().min(1),
    customer: z
      .object({
        name: z.string().trim().min(1).max(200),
        email: z.string().trim().min(3).max(320),
        phone: z.string().trim().max(60).optional(),
      })
      .strict(),
    vehicle: z
      .object({
        plate: z.string().trim().min(1).max(32),
        make: z.string().trim().max(120).optional(),
        model: z.string().trim().max(120).optional(),
      })
      .strict(),
    reported_issue: z.string().max(500).optional(),
  })
  .strict();

export type PublicAppointmentInput = z.infer<
  typeof publicAppointmentInputSchema
>;

export type PublicAppointmentExecutorDeps = {
  prisma: PrismaService;
  tenantContext: Pick<TenantContextService, 'getTenantId'>;
  workshopBookingPackage: Pick<WorkshopBookingPackageService, 'applyPackage'>;
};

/** Only the plate's first two characters survive in logs (ADR-0042 section 4, personal data). */
export function truncatePlate(plate: string): string {
  return (normalizePlate(plate) ?? '').slice(0, 2);
}

/** What a log row or a proposal result may show: slot, type and truncated plate, never personal data. */
export function maskPublicAppointment(value: unknown): unknown {
  const parsed = publicAppointmentInputSchema.safeParse(value);
  if (!parsed.success) {
    return {};
  }
  const input = parsed.data;
  return {
    site_id: input.site_id,
    appointment_type_id: input.appointment_type_id,
    duration_minutes: input.duration_minutes,
    scheduled_start_at: input.scheduled_start_at,
    scheduled_end_at: input.scheduled_end_at,
    plate_prefix: truncatePlate(input.vehicle.plate),
  };
}

/** Raw request args as the action log sees them: the route body carries the same fields without bay or end. */
export function maskPublicAppointmentArgs(args: unknown): unknown {
  if (!args || typeof args !== 'object' || Array.isArray(args)) {
    return {};
  }
  const record = args as Record<string, unknown>;
  const vehicle = record.vehicle as { plate?: unknown } | undefined;
  return {
    site_id: record.site_id,
    appointment_type_id: record.appointment_type_id,
    duration_minutes: record.duration_minutes,
    scheduled_start_at: record.scheduled_start_at,
    scheduled_end_at: record.scheduled_end_at,
    plate_prefix:
      typeof vehicle?.plate === 'string' ? truncatePlate(vehicle.plate) : '',
  };
}

type Linked = { id: string; created: boolean };

function splitName(name: string): { first: string; last: string } {
  const [first = name, ...rest] = name.split(/\s+/);
  return { first, last: rest.join(' ') || '-' };
}

async function findOrCreateCustomer(
  deps: PublicAppointmentExecutorDeps,
  tenantId: string,
  input: PublicAppointmentInput,
  commandKey: string,
): Promise<Linked> {
  const email = input.customer.email.toLowerCase();
  const holders = await deps.prisma.customer.findMany({
    where: {
      tenant_id: tenantId,
      email: { equals: email, mode: 'insensitive' },
    },
    select: { id: true, first_name: true, last_name: true, company_name: true },
  });
  // On a shared address without a unique name, a new customer is created rather than one picked (AUT-4311).
  const existing = pickEmailHolder(holders, input.customer.name);
  if (existing) {
    return { id: existing.id, created: false };
  }
  const { first, last } = splitName(input.customer.name);
  const context = { prisma: deps.prisma, tenantId };
  const proposal = await enrichCustomerCreateProposal(context, {
    customer_type: 'PRIVATE',
    first_name: first,
    last_name: last,
    email,
    ...(input.customer.phone ? { phone: input.customer.phone } : {}),
    idempotency_key: `public-appointment-customer-${commandKey}`,
  });
  const created = await applyCustomerCreateProposal(context, proposal);
  return { id: created.customer_id, created: true };
}

async function findOrCreateVehicle(
  deps: PublicAppointmentExecutorDeps,
  tenantId: string,
  customerId: string,
  input: PublicAppointmentInput,
  commandKey: string,
): Promise<Linked> {
  const existing = await deps.prisma.vehicle.findFirst({
    where: {
      tenant_id: tenantId,
      plate_normalized: normalizePlate(input.vehicle.plate),
      OR: [{ customer_id: customerId }, { customer_id: null }],
    },
    select: { id: true },
  });
  if (existing) {
    return { id: existing.id, created: false };
  }
  const context = { prisma: deps.prisma, tenantId };
  const proposal = await enrichVehicleCreateProposal(context, {
    owner_customer_id: customerId,
    plate: input.vehicle.plate,
    make: input.vehicle.make || 'Unknown',
    model: input.vehicle.model || 'Unknown',
    year: new Date().getUTCFullYear(),
    idempotency_key: `public-appointment-vehicle-${commandKey}`,
  });
  const created = await applyVehicleCreateProposal(context, proposal);
  return { id: created.vehicle_id, created: true };
}

/**
 * Apply of an approved public appointment: link or create customer and vehicle, then create the SCHEDULED
 * order through the booking package (`assertCanBook`: bay lock and `assertBayFree`). A taken slot is a 409
 * and nothing remains of the customer and vehicle created for it.
 */
export async function applyPublicAppointment(
  deps: PublicAppointmentExecutorDeps,
  rawInput: unknown,
  context?: Record<string, unknown>,
): Promise<{ id: string; entityId: string; workshop_order_id: string }> {
  const input = publicAppointmentInputSchema.parse(rawInput);
  const tenantId = await deps.tenantContext.getTenantId();
  const commandKey = `${input.site_id}-${input.scheduled_start_at}-${input.bay_id}`;
  const customer = await findOrCreateCustomer(
    deps,
    tenantId,
    input,
    commandKey,
  );
  const vehicle = await findOrCreateVehicle(
    deps,
    tenantId,
    customer.id,
    input,
    commandKey,
  );
  // The apply runs in the approval transaction: a taken bay throws here and the customer and vehicle created
  // above roll back with it. A manual delete would fail on the vehicle party FK and abort that transaction.
  const result = await deps.workshopBookingPackage.applyPackage(
    {
      customer_id: customer.id,
      vehicle_id: vehicle.id,
      bay_id: input.bay_id,
      scheduled_start_at: input.scheduled_start_at,
      scheduled_end_at: input.scheduled_end_at,
      reported_issue: input.reported_issue,
    },
    context,
    // A public request brings no address.
    false,
    // An online request starts without a service adviser.
    'none',
  );
  return result;
}

export function publicAppointmentExecutor(
  deps: PublicAppointmentExecutorDeps,
  actionType: PendingActionType,
): PendingActionExecutor {
  return {
    actionType,
    buildPolicyContext: () => Promise.resolve({}),
    buildExecutionContext: (input) =>
      Promise.resolve({
        site_id: publicAppointmentInputSchema.parse(input).site_id,
      }),
    preview: (input) =>
      Promise.resolve({ proposed: maskPublicAppointment(input) }),
    execute: (input, context) => applyPublicAppointment(deps, input, context),
    buildResultSummary: (result) => ({
      workshop_order_id: (result as { workshop_order_id: string })
        .workshop_order_id,
    }),
    buildLogMetadata: (result) => ({
      entityType: 'WorkshopOrder',
      entityId: (result as { workshop_order_id: string }).workshop_order_id,
      reversible: true,
    }),
    maskProposalPayload: maskPublicAppointment,
    maskLoggedArgs: maskPublicAppointmentArgs,
  };
}
