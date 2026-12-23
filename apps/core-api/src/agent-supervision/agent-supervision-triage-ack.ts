import type { PrismaService } from '../prisma/prisma.service.js';
import type { SupervisionTriageCandidate } from './agent-supervision-triage-order.js';

/**
 * What a "seen" mark refers to. A loaner hint returns when the booking moves on
 * (not picked up → overdue, or a new due date); other hints stay seen.
 */
export function triageStateKey(item: SupervisionTriageCandidate): string {
  return item.kind === 'OVERDUE_LOANER'
    ? `${item.reason}:${item.due_at?.toISOString() ?? ''}`
    : '';
}

const ackKey = (kind: string, entityId: string, stateKey: string) =>
  JSON.stringify([kind, entityId, stateKey]);

export async function withoutSeenTriage(
  prisma: PrismaService,
  tenantId: string,
  items: SupervisionTriageCandidate[],
): Promise<SupervisionTriageCandidate[]> {
  if (items.length === 0) return items;
  const acks = await prisma.supervisionTriageAck.findMany({
    where: {
      tenant_id: tenantId,
      entity_id: { in: items.map((item) => item.entity_id) },
    },
    select: { kind: true, entity_id: true, state_key: true },
  });
  const seen = new Set(
    acks.map((ack) => ackKey(ack.kind, ack.entity_id, ack.state_key)),
  );
  return items.filter(
    (item) =>
      !seen.has(ackKey(item.kind, item.entity_id, triageStateKey(item))),
  );
}

export async function recordSeenTriage(
  prisma: PrismaService,
  tenantId: string,
  userId: string,
  item: SupervisionTriageCandidate,
): Promise<void> {
  await prisma.supervisionTriageAck.createMany({
    data: [
      {
        tenant_id: tenantId,
        kind: item.kind,
        entity_id: item.entity_id,
        state_key: triageStateKey(item),
        acknowledged_by_user_id: userId,
      },
    ],
    skipDuplicates: true,
  });
}
