import { NotFoundException } from '@nestjs/common';
import {
  actorLabel,
  resolveAuditActors,
} from '../audit/audit-actor.resolver.js';
import type { WorkshopIntakeServices } from './workshop-intake-update.helpers.js';
import type { WorkshopOrderIntakeChangesResponseDto } from './dto/workshop-order-intake-changes.dto.js';
import {
  INTAKE_VALUE_COLUMNS,
  INTAKE_VALUES_AUDIT_ENTITY,
  INTAKE_VALUES_AUDIT_SOURCE,
} from './workshop-intake-values.helpers.js';

const HISTORY_LIMIT = 50;

function valueText(value: unknown): string | null {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : null;
}

/** Customer and vehicle are stored as ids; the history shows their names (AUT-4030). */
const PARTY_COLUMNS = {
  customer: 'customer_id',
  vehicle: 'vehicle_id',
} as const;

const HISTORY_COLUMNS = { ...PARTY_COLUMNS, ...INTAKE_VALUE_COLUMNS };

function columnsOf(value: unknown): Record<string, unknown> {
  return (value ?? {}) as Record<string, unknown>;
}

function rowChanges(
  before: unknown,
  after: unknown,
  names: ReadonlyMap<string, string>,
) {
  const previous = columnsOf(before);
  const next = columnsOf(after);
  const textOf = (value: unknown) => {
    const text = valueText(value);
    return text === null ? null : (names.get(text) ?? text);
  };
  return (Object.keys(HISTORY_COLUMNS) as (keyof typeof HISTORY_COLUMNS)[])
    .filter((field) => HISTORY_COLUMNS[field] in next)
    .map((field) => ({
      field,
      before: textOf(previous[HISTORY_COLUMNS[field]]),
      after: textOf(next[HISTORY_COLUMNS[field]]),
    }));
}

function idsOf(
  rows: { before: unknown; after: unknown }[],
  column: (typeof PARTY_COLUMNS)[keyof typeof PARTY_COLUMNS],
): string[] {
  const ids = rows
    .flatMap((row) => [row.before, row.after])
    .map((side) => valueText(columnsOf(side)[column]))
    .filter((id): id is string => id !== null);
  return [...new Set(ids)];
}

async function loadPartyNames(
  prisma: WorkshopIntakeServices['prisma'],
  tenantId: string,
  rows: { before: unknown; after: unknown }[],
): Promise<Map<string, string>> {
  const customerIds = idsOf(rows, 'customer_id');
  const vehicleIds = idsOf(rows, 'vehicle_id');
  const customers = customerIds.length
    ? await prisma.customer.findMany({
        where: { id: { in: customerIds }, tenant_id: tenantId },
        select: {
          id: true,
          first_name: true,
          last_name: true,
          company_name: true,
        },
      })
    : [];
  const vehicles = vehicleIds.length
    ? await prisma.vehicle.findMany({
        where: { id: { in: vehicleIds }, tenant_id: tenantId },
        select: { id: true, plate: true, make: true, model: true },
      })
    : [];
  return new Map([
    ...customers.map(
      (row) =>
        [
          row.id,
          row.company_name ||
            [row.first_name, row.last_name].filter(Boolean).join(' '),
        ] as const,
    ),
    ...vehicles.map(
      (row) =>
        [
          row.id,
          [row.plate, row.make, row.model].filter(Boolean).join(' '),
        ] as const,
    ),
  ]);
}

/** Who changed which intake value, customer or vehicle of the order, from what to what; newest first. */
export async function loadIntakeValueChanges(
  services: Pick<
    WorkshopIntakeServices,
    'prisma' | 'tenantContext' | 'siteContext'
  >,
  orderId: string,
): Promise<WorkshopOrderIntakeChangesResponseDto> {
  const { prisma } = services;
  const tenantId = await services.tenantContext.getTenantId();
  const siteId = await services.siteContext.getSiteId();
  const order = await prisma.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: { id: true },
  });
  if (!order) {
    throw new NotFoundException(`Workshop order ${orderId} not found`);
  }
  const rows = await prisma.auditLog.findMany({
    where: {
      tenant_id: tenantId,
      entity_type: INTAKE_VALUES_AUDIT_ENTITY,
      entity_id: orderId,
      source: INTAKE_VALUES_AUDIT_SOURCE,
    },
    orderBy: [{ occurred_at: 'desc' }, { id: 'desc' }],
    take: HISTORY_LIMIT,
    select: {
      id: true,
      occurred_at: true,
      actor_user_id: true,
      before: true,
      after: true,
    },
  });
  const actors = await resolveAuditActors(
    prisma,
    tenantId,
    rows.map((row) => row.actor_user_id),
  );
  const names = await loadPartyNames(prisma, tenantId, rows);
  return {
    data: rows.map((row) => ({
      id: row.id,
      occurredAt: row.occurred_at.toISOString(),
      actorName: actorLabel(actors.get(row.actor_user_id ?? '')),
      changes: rowChanges(row.before, row.after, names),
    })),
  };
}
