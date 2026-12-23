import { LaborPauseReason } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SupervisionTriageCandidate } from './agent-supervision-triage-order.js';

/**
 * The latest customer wait of each waiting task: the id of the labor entry that
 * paused it for the customer. Unrelated task edits do not change it.
 */
async function loadWaitOccurrences(
  prisma: PrismaService,
  tenantId: string,
  items: readonly SupervisionTriageCandidate[],
): Promise<Map<string, string>> {
  const ids = items
    .filter((item) => item.kind === 'CUSTOMER_WAITING')
    .map((item) => item.entity_id);
  if (ids.length === 0) return new Map();
  const entries = await prisma.laborEntry.findMany({
    where: {
      tenant_id: tenantId,
      workshop_task_id: { in: ids },
      pause_reason: LaborPauseReason.WAITING_CUSTOMER,
    },
    orderBy: { ended_at: 'desc' },
    distinct: ['workshop_task_id'],
    select: { id: true, workshop_task_id: true },
  });
  return new Map(entries.map((entry) => [entry.workshop_task_id, entry.id]));
}

/**
 * What a "seen" mark refers to; a hint returns when this changes: a new customer
 * wait of a task, another decision reason, or a loaner that moves on (not picked
 * up → overdue, or a new due date). A sent estimate has no later occurrence.
 */
function triageStateKey(
  item: SupervisionTriageCandidate,
  waits: ReadonlyMap<string, string>,
): string {
  if (item.kind === 'OVERDUE_LOANER') {
    return `${item.reason}:${item.due_at?.toISOString() ?? ''}`;
  }
  if (item.kind === 'CUSTOMER_DECISION') return item.reason;
  return waits.get(item.entity_id) ?? '';
}

const ackKey = (kind: string, entityId: string, stateKey: string) =>
  JSON.stringify([kind, entityId, stateKey]);

export async function withoutSeenTriage(
  prisma: PrismaService,
  tenantId: string,
  items: SupervisionTriageCandidate[],
): Promise<SupervisionTriageCandidate[]> {
  if (items.length === 0) return items;
  const [acks, waits] = await Promise.all([
    prisma.supervisionTriageAck.findMany({
      where: {
        tenant_id: tenantId,
        entity_id: { in: items.map((item) => item.entity_id) },
      },
      select: { kind: true, entity_id: true, state_key: true },
    }),
    loadWaitOccurrences(prisma, tenantId, items),
  ]);
  const seen = new Set(
    acks.map((ack) => ackKey(ack.kind, ack.entity_id, ack.state_key)),
  );
  return items.filter(
    (item) =>
      !seen.has(ackKey(item.kind, item.entity_id, triageStateKey(item, waits))),
  );
}

export async function recordSeenTriage(
  prisma: PrismaService,
  tenantId: string,
  userId: string,
  item: SupervisionTriageCandidate,
): Promise<void> {
  const waits = await loadWaitOccurrences(prisma, tenantId, [item]);
  await prisma.supervisionTriageAck.createMany({
    data: [
      {
        tenant_id: tenantId,
        kind: item.kind,
        entity_id: item.entity_id,
        state_key: triageStateKey(item, waits),
        acknowledged_by_user_id: userId,
      },
    ],
    skipDuplicates: true,
  });
}
