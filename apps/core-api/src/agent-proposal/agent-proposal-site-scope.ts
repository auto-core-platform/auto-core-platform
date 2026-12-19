import type { AgentProposal } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  isWorkshopOrderLineAction,
  readExecutionSiteId,
  resolveWorkshopOrderId,
} from './agent-proposal-payload.js';
import { isSiteBoundPendingAction } from './site-bound-pending-actions.js';

/** Who a site-scoped supervisor (SALES) may see: own sites and own submissions. */
export type ProposalScope = {
  siteIds: ReadonlySet<string>;
  /** Order id -> site id for the orders the proposals reference. */
  orderSites: ReadonlyMap<string, string>;
  /** Trace ids of proposals the caller submitted. */
  ownTraceIds: ReadonlySet<string>;
};

/**
 * Pure check: a proposal is visible via its own submission, its simulation or
 * order site, or when it has no site binding at all (tenant-wide customer and
 * vehicle changes, which SALES may also do itself). Site-bound actions whose
 * site is not one of the caller's sites stay hidden.
 */
export function isProposalInScope(
  proposal: Pick<
    AgentProposal,
    'trace_id' | 'action_type' | 'payload_json' | 'preview_json' | 'site_id'
  >,
  scope: ProposalScope,
): boolean {
  if (scope.ownTraceIds.has(proposal.trace_id)) {
    return true;
  }
  const orderId = resolveWorkshopOrderId(
    proposal.action_type,
    (proposal.payload_json ?? {}) as Record<string, unknown>,
  );
  const siteId = orderId
    ? scope.orderSites.get(orderId)
    : (readExecutionSiteId(proposal.preview_json) ??
      proposal.site_id ??
      undefined);
  if (siteId) {
    return scope.siteIds.has(siteId);
  }
  return (
    !orderId &&
    !isSiteBoundPendingAction(proposal.action_type) &&
    !isWorkshopOrderLineAction(proposal.action_type)
  );
}

/** Builds the scope of the caller for the given proposals (tenant-scoped queries only). */
export async function loadProposalScope(
  prisma: PrismaService,
  input: {
    tenantId: string;
    siteIds: readonly string[];
    userIds: readonly string[];
    proposals: ReadonlyArray<
      Pick<AgentProposal, 'trace_id' | 'action_type' | 'payload_json'>
    >;
  },
): Promise<ProposalScope> {
  const orderIds = new Set<string>();
  for (const proposal of input.proposals) {
    const orderId = resolveWorkshopOrderId(
      proposal.action_type,
      (proposal.payload_json ?? {}) as Record<string, unknown>,
    );
    if (orderId) orderIds.add(orderId);
  }
  const [orders, ownLogs] = await Promise.all([
    orderIds.size > 0 && input.siteIds.length > 0
      ? prisma.workshopOrder.findMany({
          where: {
            tenant_id: input.tenantId,
            id: { in: [...orderIds] },
            site_id: { in: [...input.siteIds] },
          },
          select: { id: true, site_id: true },
        })
      : Promise.resolve([]),
    input.proposals.length > 0 && input.userIds.length > 0
      ? prisma.agentActionLog.findMany({
          where: {
            tenant_id: input.tenantId,
            on_behalf_of_user_id: { in: [...input.userIds] },
            trace_id: { in: input.proposals.map((p) => p.trace_id) },
          },
          select: { trace_id: true },
        })
      : Promise.resolve([]),
  ]);
  return {
    siteIds: new Set(input.siteIds),
    orderSites: new Map(
      orders.flatMap((o) => (o.site_id ? [[o.id, o.site_id] as const] : [])),
    ),
    ownTraceIds: new Set(ownLogs.map((log) => log.trace_id)),
  };
}
