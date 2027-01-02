import { NotFoundException } from '@nestjs/common';
import { AuditActorType, AuditLogAction, type Prisma } from '@prisma/client';
import {
  actorLabel,
  resolveAuditActors,
} from '../audit/audit-actor.resolver.js';
import type { WorkshopIntakeServices } from './workshop-intake-update.helpers.js';
import type {
  WorkshopOrderHistoryField,
  WorkshopOrderHistoryResponseDto,
} from './dto/workshop-order-history.dto.js';

const CHANGE_LIMIT = 200;

/**
 * AUT-4037: the only order columns the history shows. Anything else in the audit row (billing, payer, personal
 * data) never leaves the server, so the history can be open to everyone who may read the order.
 */
const HISTORY_COLUMNS: Record<string, WorkshopOrderHistoryField> = {
  status: 'status',
  scheduled_start_at: 'appointmentStart',
  scheduled_end_at: 'appointmentEnd',
  pickup_promised_at: 'pickupTime',
  mechanic_id: 'mechanic',
  service_advisor_id: 'serviceAdvisor',
  reported_issue: 'reportedIssue',
  vehicle_handed_over_at: 'handover',
  // AUT-4909: "work continues without a signed repair order". The audit row holds only when; the reason is read from
  // the order.
  repair_order_waived_at: 'repairOrderWaiver',
};

/** Fields that hold an employee id; the history shows the name. */
const EMPLOYEE_FIELDS: ReadonlySet<WorkshopOrderHistoryField> = new Set([
  'mechanic',
  'serviceAdvisor',
]);

const ROW_SELECT = {
  id: true,
  action: true,
  occurred_at: true,
  actor_user_id: true,
  actor_type: true,
  request_id: true,
  diff: true,
} satisfies Prisma.AuditLogSelect;

type HistoryRow = Prisma.AuditLogGetPayload<{ select: typeof ROW_SELECT }>;

type RawChange = {
  field: WorkshopOrderHistoryField;
  before: string | null;
  after: string | null;
};

function text(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null;
}

function rowChanges(diff: unknown): RawChange[] {
  const entries = (diff ?? {}) as Record<
    string,
    { before?: unknown; after?: unknown } | undefined
  >;
  return Object.entries(HISTORY_COLUMNS).flatMap(([column, field]) => {
    const entry = entries[column];
    return entry
      ? [{ field, before: text(entry.before), after: text(entry.after) }]
      : [];
  });
}

/** One request may log the same change twice (the write itself and a named audit entry): it is listed once. */
function changedEntries(rows: HistoryRow[]) {
  const seen = new Set<string>();
  return rows.flatMap((row) => {
    const changes = rowChanges(row.diff).filter((change) => {
      if (!row.request_id) return true;
      const key = JSON.stringify([row.request_id, change]);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    });
    return changes.length > 0 ? [{ row, changes }] : [];
  });
}

async function loadHistoryRows(
  prisma: WorkshopIntakeServices['prisma'],
  tenantId: string,
  orderId: string,
): Promise<HistoryRow[]> {
  const order = {
    tenant_id: tenantId,
    entity_type: 'WorkshopOrder',
    entity_id: orderId,
  };
  const [updates, created] = await Promise.all([
    prisma.auditLog.findMany({
      where: {
        ...order,
        action: AuditLogAction.UPDATE,
        OR: Object.keys(HISTORY_COLUMNS).map((column) => ({
          changed_fields: { array_contains: [column] },
        })),
      },
      orderBy: [{ occurred_at: 'desc' }, { id: 'desc' }],
      take: CHANGE_LIMIT,
      select: ROW_SELECT,
    }),
    prisma.auditLog.findMany({
      where: { ...order, action: AuditLogAction.CREATE },
      orderBy: { occurred_at: 'asc' },
      take: 1,
      select: ROW_SELECT,
    }),
  ]);
  return [...updates, ...created];
}

async function employeeNames(
  prisma: WorkshopIntakeServices['prisma'],
  tenantId: string,
  changes: RawChange[],
): Promise<Map<string, string>> {
  const ids = changes
    .filter((change) => EMPLOYEE_FIELDS.has(change.field))
    .flatMap((change) => [change.before, change.after])
    .filter((id): id is string => id !== null);
  if (ids.length === 0) return new Map();
  const employees = await prisma.employee.findMany({
    where: { tenant_id: tenantId, id: { in: [...new Set(ids)] } },
    select: { id: true, name: true },
  });
  return new Map(employees.map((employee) => [employee.id, employee.name]));
}

/** The reason is on the order alone: gone after an erasure, and gone for a waiver that a later one replaced. */
function waiverChange(
  change: RawChange,
  order: {
    repair_order_waived_at: Date | null;
    repair_order_waiver_reason: string | null;
  },
): RawChange {
  const current = change.after === order.repair_order_waived_at?.toISOString();
  return {
    field: change.field,
    before: null,
    after: current ? order.repair_order_waiver_reason : null,
  };
}

/** Who created the order and who changed what, when; newest first. Scoped to the tenant and the active site. */
export async function loadOrderHistory(
  services: Pick<
    WorkshopIntakeServices,
    'prisma' | 'tenantContext' | 'siteContext'
  >,
  orderId: string,
): Promise<WorkshopOrderHistoryResponseDto> {
  const { prisma } = services;
  const tenantId = await services.tenantContext.getTenantId();
  const siteId = await services.siteContext.getSiteId();
  const order = await prisma.workshopOrder.findFirst({
    where: { id: orderId, tenant_id: tenantId, site_id: siteId },
    select: {
      id: true,
      repair_order_waived_at: true,
      repair_order_waiver_reason: true,
    },
  });
  if (!order) {
    throw new NotFoundException(`Workshop order ${orderId} not found`);
  }
  const rows = await loadHistoryRows(prisma, tenantId, orderId);
  const creation = rows.filter((row) => row.action === AuditLogAction.CREATE);
  const entries = [
    ...changedEntries(
      rows.filter((row) => row.action === AuditLogAction.UPDATE),
    ),
    ...creation.map((row) => ({ row, changes: [] as RawChange[] })),
  ];
  const [actors, employees] = await Promise.all([
    resolveAuditActors(
      prisma,
      tenantId,
      entries.map(({ row }) => row.actor_user_id),
    ),
    employeeNames(
      prisma,
      tenantId,
      entries.flatMap(({ changes }) => changes),
    ),
  ]);
  // An empty name is a deleted employee; null stays "nobody".
  const shown = (change: RawChange, value: string | null) =>
    EMPLOYEE_FIELDS.has(change.field) && value
      ? (employees.get(value) ?? '')
      : value;
  return {
    data: entries.map(({ row, changes }) => ({
      id: row.id,
      occurredAt: row.occurred_at.toISOString(),
      kind: row.action === AuditLogAction.CREATE ? 'CREATED' : 'CHANGED',
      actorName: actorLabel(actors.get(row.actor_user_id ?? '')),
      bySystem: row.actor_type !== AuditActorType.USER,
      changes: changes.map((change) => {
        if (change.field === 'repairOrderWaiver') {
          return waiverChange(change, order);
        }
        return {
          field: change.field,
          before: shown(change, change.before),
          after: shown(change, change.after),
        };
      }),
    })),
  };
}
