import { randomUUID } from 'node:crypto';
import {
  CustomerCommunicationProcessingStatus,
  CustomerConsentSource,
  CustomerConsentStatus,
  type CustomerConsent,
  type Prisma,
} from '@prisma/client';
import { stampProofChainRetainUntil } from '../../customer-consent/customer-consent-retention.helpers.js';
import type { CustomerMergePair } from './customer-merge.types.js';

/** Temporary sequence range while a chain is renumbered (unique per chain and row). */
const SEQUENCE_PARKING = 1_000_000;

type ContactPointMap = ReadonlyMap<string, string>;

function chainKey(event: CustomerConsent): string {
  return `${event.controller_legal_entity_id}|${event.channel}|${event.purpose}`;
}

function latestOf(
  events: CustomerConsent[],
  customerId: string,
): CustomerConsent | undefined {
  return events
    .filter((event) => event.customer_id === customerId)
    .sort((a, b) => b.sequence - a.sequence)[0];
}

type ChainContext = {
  contactPoints: ContactPointMap;
  takenKeys: Set<string>;
};

/** A source event also changes its contact point, and its idempotency key where the target already used it. */
function sourceEventRewrite(
  event: CustomerConsent,
  sourceId: string,
  { contactPoints, takenKeys }: ChainContext,
): Prisma.CustomerConsentUncheckedUpdateManyInput {
  if (event.customer_id !== sourceId) return {};
  const data: Prisma.CustomerConsentUncheckedUpdateManyInput = {};
  const contactPoint = event.contact_point_id;
  if (contactPoint) {
    data.contact_point_id = contactPoints.get(contactPoint) ?? contactPoint;
  }
  const key = event.idempotency_key;
  if (key && takenKeys.has(`${event.controller_legal_entity_id}|${key}`)) {
    data.idempotency_key = `merge:${sourceId}:${key}`;
  }
  return data;
}

/** Appends a system revocation after `last`, unless the chain already ends with one. */
async function appendWithdrawal(
  tx: Prisma.TransactionClient,
  { tenantId, targetId, now }: CustomerMergePair,
  last: CustomerConsent,
  { sequence, contactPoints }: { sequence: number } & ChainContext,
): Promise<void> {
  if (last.status === CustomerConsentStatus.REVOKED) return;
  const contactPoint = last.contact_point_id;
  await tx.customerConsent.create({
    data: {
      id: randomUUID(),
      tenant_id: tenantId,
      controller_legal_entity_id: last.controller_legal_entity_id,
      customer_id: targetId,
      contact_point_id: contactPoint
        ? (contactPoints.get(contactPoint) ?? contactPoint)
        : null,
      channel: last.channel,
      purpose: last.purpose,
      status: CustomerConsentStatus.REVOKED,
      basis: last.basis,
      sequence,
      occurred_at: now,
      revoked_at: now,
      source: CustomerConsentSource.SYSTEM,
      supersedes_event_id: last.id,
    },
  });
}

async function stampWithdrawnChain(
  tx: Prisma.TransactionClient,
  { tenantId, targetId, now }: CustomerMergePair,
  last: CustomerConsent,
): Promise<void> {
  const controller = await tx.legalEntity.findFirst({
    where: { tenant_id: tenantId, id: last.controller_legal_entity_id },
    select: { country_iso: true },
  });
  await stampProofChainRetainUntil(tx, {
    tenantId,
    controllerLegalEntityId: last.controller_legal_entity_id,
    customerId: targetId,
    channel: last.channel,
    purposes: [last.purpose],
    cessationAt: now,
    countryIso: controller?.country_iso,
  });
}

/**
 * Moves one (controller, channel, purpose) chain onto the target in the order the events were recorded. When the
 * newest state of either record is a withdrawal, the merged chain ends withdrawn.
 */
async function mergeChain(
  tx: Prisma.TransactionClient,
  pair: CustomerMergePair,
  events: CustomerConsent[],
  context: ChainContext,
): Promise<void> {
  const { tenantId, sourceId, targetId } = pair;
  const withdrawn = [
    latestOf(events, sourceId),
    latestOf(events, targetId),
  ].some((event) => event?.status === CustomerConsentStatus.REVOKED);
  const ordered = [...events].sort(
    (a, b) =>
      a.recorded_at.getTime() - b.recorded_at.getTime() ||
      a.sequence - b.sequence,
  );

  for (const [index, event] of ordered.entries()) {
    await tx.customerConsent.updateMany({
      where: { tenant_id: tenantId, id: event.id },
      data: {
        customer_id: targetId,
        sequence: SEQUENCE_PARKING + index + 1,
        ...sourceEventRewrite(event, sourceId, context),
      },
    });
  }
  await tx.customerConsent.updateMany({
    where: { tenant_id: tenantId, id: { in: ordered.map((e) => e.id) } },
    data: { sequence: { decrement: SEQUENCE_PARKING } },
  });

  if (!withdrawn) return;
  const last = ordered[ordered.length - 1];
  await appendWithdrawal(tx, pair, last, {
    ...context,
    sequence: ordered.length + 1,
  });
  await stampWithdrawnChain(tx, pair, last);
}

async function mergeConsentEvents(
  tx: Prisma.TransactionClient,
  pair: CustomerMergePair,
  contactPoints: ContactPointMap,
): Promise<void> {
  const { tenantId, sourceId, targetId } = pair;
  const events = await tx.customerConsent.findMany({
    where: { tenant_id: tenantId, customer_id: { in: [sourceId, targetId] } },
  });
  const takenKeys = new Set(
    events
      .filter((event) => event.customer_id === targetId)
      .map((e) => `${e.controller_legal_entity_id}|${e.idempotency_key}`),
  );
  const chains = new Map<string, CustomerConsent[]>();
  for (const event of events) {
    chains.set(chainKey(event), [
      ...(chains.get(chainKey(event)) ?? []),
      event,
    ]);
  }
  for (const chain of chains.values()) {
    if (!chain.some((event) => event.customer_id === sourceId)) continue;
    await mergeChain(tx, pair, chain, { contactPoints, takenKeys });
  }
}

/** Channels whose address is the chosen master-data field. */
function channelsTakingSourceAddress(pair: CustomerMergePair): Set<string> {
  return new Set([
    ...(pair.fieldSources.email === 'source' ? ['EMAIL'] : []),
    ...(pair.fieldSources.phone === 'source' ? ['PHONE', 'SMS'] : []),
  ]);
}

/**
 * Moves the source's contact points. A point for an address the target already has is folded into the target's;
 * the returned map (old id → kept id) re-points the consent events, after which the folded rows are deleted.
 */
async function moveContactPoints(
  tx: Prisma.TransactionClient,
  pair: CustomerMergePair,
): Promise<Map<string, string>> {
  const { tenantId, sourceId, targetId } = pair;
  const points = await tx.customerContactPoint.findMany({
    where: { tenant_id: tenantId, customer_id: { in: [sourceId, targetId] } },
  });
  const targetPoints = points.filter((p) => p.customer_id === targetId);
  const sourceWins = channelsTakingSourceAddress(pair);
  const folded = new Map<string, string>();
  for (const point of points.filter((p) => p.customer_id === sourceId)) {
    const current =
      point.is_current &&
      (sourceWins.has(point.channel) ||
        !targetPoints.some((p) => p.channel === point.channel && p.is_current));
    if (current) {
      await tx.customerContactPoint.updateMany({
        where: {
          tenant_id: tenantId,
          customer_id: targetId,
          channel: point.channel,
        },
        data: { is_current: false },
      });
    }
    const match = targetPoints.find(
      (p) =>
        p.channel === point.channel &&
        p.address_fingerprint === point.address_fingerprint,
    );
    if (match) {
      folded.set(point.id, match.id);
      await tx.customerContactPoint.updateMany({
        where: { tenant_id: tenantId, id: match.id },
        data: {
          is_current:
            current || (match.is_current && !sourceWins.has(point.channel)),
          ...(match.transport_validity === 'UNKNOWN'
            ? { transport_validity: point.transport_validity }
            : {}),
        },
      });
    } else {
      await tx.customerContactPoint.updateMany({
        where: { tenant_id: tenantId, id: point.id },
        data: { customer_id: targetId, is_current: current },
      });
    }
  }
  return folded;
}

const PROCESSING_RANK: Record<CustomerCommunicationProcessingStatus, number> = {
  [CustomerCommunicationProcessingStatus.ACTIVE]: 0,
  [CustomerCommunicationProcessingStatus.RESTRICTED]: 1,
  [CustomerCommunicationProcessingStatus.ERASURE_PENDING]: 2,
  [CustomerCommunicationProcessingStatus.TOMBSTONED]: 3,
};

/** One state per controller: the more restrictive processing status wins. */
async function mergeCommunicationStates(
  tx: Prisma.TransactionClient,
  pair: CustomerMergePair,
): Promise<void> {
  const { tenantId, sourceId, targetId } = pair;
  const states = await tx.customerCommunicationState.findMany({
    where: { tenant_id: tenantId, customer_id: { in: [sourceId, targetId] } },
  });
  for (const state of states.filter((s) => s.customer_id === sourceId)) {
    const kept = states.find(
      (s) =>
        s.customer_id === targetId &&
        s.controller_legal_entity_id === state.controller_legal_entity_id,
    );
    if (!kept) {
      await tx.customerCommunicationState.updateMany({
        where: { tenant_id: tenantId, id: state.id },
        data: { customer_id: targetId },
      });
      continue;
    }
    await tx.customerCommunicationState.updateMany({
      where: { tenant_id: tenantId, id: kept.id },
      data: {
        processing_status:
          PROCESSING_RANK[state.processing_status] >
          PROCESSING_RANK[kept.processing_status]
            ? state.processing_status
            : kept.processing_status,
        preferred_service_channel:
          kept.preferred_service_channel ?? state.preferred_service_channel,
        revision: Math.max(kept.revision, state.revision) + 1,
      },
    });
    await tx.customerCommunicationState.deleteMany({
      where: { tenant_id: tenantId, id: state.id },
    });
  }
}

/** Consent ledger, contact points, communication state and unsubscribe links of the source. */
export async function mergeCustomerConsents(
  tx: Prisma.TransactionClient,
  pair: CustomerMergePair,
): Promise<void> {
  const { tenantId, sourceId, targetId } = pair;
  await mergeCommunicationStates(tx, pair);
  const folded = await moveContactPoints(tx, pair);
  await mergeConsentEvents(tx, pair, folded);
  await tx.customerContactPoint.deleteMany({
    where: { tenant_id: tenantId, id: { in: [...folded.keys()] } },
  });
  await tx.customerConsentUnsubscribeToken.updateMany({
    where: { tenant_id: tenantId, customer_id: sourceId },
    data: { customer_id: targetId },
  });
}
