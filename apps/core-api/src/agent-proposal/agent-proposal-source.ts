import type { AgentProposal, Prisma } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import {
  afterProposalPosition,
  compareProposalPositions,
  PROPOSAL_PAGE_ORDER,
  type ProposalPosition,
} from './agent-proposal-page.js';
import {
  buildProposalFilterWhere,
  isProposalOfOrders,
} from './agent-proposal-list-filter.js';
import type { QueryAgentProposalsDto } from './dto/agent-proposal.dto.js';

const SEARCH_BATCH = 1000;
const POSITION = { id: true, createdAt: true } as const;

/** The proposals matching a list request, readable newest first from any position. */
export interface ProposalSource {
  read(after: ProposalPosition | null, take: number): Promise<AgentProposal[]>;
  count(): Promise<number>;
}

/** Matches that one database filter can express. */
export function filterSource(
  prisma: PrismaService,
  where: Prisma.AgentProposalWhereInput,
): ProposalSource {
  return {
    read: (after, take) =>
      prisma.agentProposal.findMany({
        where: afterProposalPosition(where, after),
        orderBy: PROPOSAL_PAGE_ORDER,
        take,
      }),
    count: () => prisma.agentProposal.count({ where }),
  };
}

/**
 * Text and subject matches plus the proposals on matching orders. The order ids are compared
 * here: one JSON condition per order exceeds the query parameter limit for a
 * large order history, and a cap would silently drop older proposals.
 */
export async function orderSearchSource(
  prisma: PrismaService,
  tenantId: string,
  query: QueryAgentProposalsDto,
  orderIds: readonly string[],
  subjectMatches: readonly Prisma.AgentProposalWhereInput[],
): Promise<ProposalSource> {
  const matches = new Map<string, ProposalPosition>();
  const textMatches = await prisma.agentProposal.findMany({
    where: {
      tenant_id: tenantId,
      ...buildProposalFilterWhere(query, subjectMatches),
    },
    select: POSITION,
  });
  for (const row of textMatches) matches.set(row.id, row);

  const orders = new Set(orderIds);
  const unsearched: Prisma.AgentProposalWhereInput = {
    tenant_id: tenantId,
    ...buildProposalFilterWhere({ ...query, q: undefined }),
  };
  let after: ProposalPosition | null = null;
  do {
    const batch: Array<ProposalPosition & { payload_json: Prisma.JsonValue }> =
      await prisma.agentProposal.findMany({
        where: afterProposalPosition(unsearched, after),
        orderBy: PROPOSAL_PAGE_ORDER,
        take: SEARCH_BATCH,
        select: { ...POSITION, payload_json: true },
      });
    for (const { id, createdAt, payload_json } of batch) {
      if (isProposalOfOrders(payload_json, orders)) {
        matches.set(id, { id, createdAt });
      }
    }
    after = batch.length < SEARCH_BATCH ? null : batch[batch.length - 1];
  } while (after);

  const sorted = [...matches.values()].sort(compareProposalPositions);
  return {
    read: async (position, take) => {
      const start = position
        ? sorted.findIndex((row) => compareProposalPositions(position, row) < 0)
        : 0;
      if (start < 0) return [];
      const ids = sorted.slice(start, start + take).map((row) => row.id);
      return prisma.agentProposal.findMany({
        where: { tenant_id: tenantId, id: { in: ids } },
        orderBy: PROPOSAL_PAGE_ORDER,
        take,
      });
    },
    count: () => Promise.resolve(sorted.length),
  };
}
