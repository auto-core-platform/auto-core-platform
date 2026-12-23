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
  type IntakeValueField,
} from './workshop-intake-values.helpers.js';

const HISTORY_LIMIT = 50;

function valueText(value: unknown): string | null {
  return typeof value === 'string' || typeof value === 'number'
    ? String(value)
    : null;
}

function rowChanges(before: unknown, after: unknown) {
  const previous = (before ?? {}) as Record<string, unknown>;
  const next = (after ?? {}) as Record<string, unknown>;
  return (Object.keys(INTAKE_VALUE_COLUMNS) as IntakeValueField[])
    .filter((field) => INTAKE_VALUE_COLUMNS[field] in next)
    .map((field) => ({
      field,
      before: valueText(previous[INTAKE_VALUE_COLUMNS[field]]),
      after: valueText(next[INTAKE_VALUE_COLUMNS[field]]),
    }));
}

/** Who changed which intake value of the order, from what to what; newest first. */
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
  return {
    data: rows.map((row) => ({
      id: row.id,
      occurredAt: row.occurred_at.toISOString(),
      actorName: actorLabel(actors.get(row.actor_user_id ?? '')),
      changes: rowChanges(row.before, row.after),
    })),
  };
}
