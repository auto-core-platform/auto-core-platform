import { AgentProposalStatus, type AgentProposal } from '@prisma/client';
import { createHash } from 'node:crypto';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { AgentProposalSuccessorDto } from './dto/agent-proposal.dto.js';

/** Deterministic UUID of the successor of one expired proposal (AUT-2799). */
export function resubmitCommandId(
  tenantId: string,
  proposalId: string,
): string {
  const hex = createHash('sha256')
    .update(`agent-proposal-resubmit:${tenantId}:${proposalId}`)
    .digest('hex');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-5${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** The successors of the expired proposals among `proposals`, keyed by the expired id; one query for all. */
export async function loadSuccessors(
  prisma: PrismaService,
  tenantId: string,
  proposals: ReadonlyArray<Pick<AgentProposal, 'id' | 'status'>>,
): Promise<Map<string, AgentProposalSuccessorDto>> {
  const expiredByCommandId = new Map(
    proposals
      .filter((proposal) => proposal.status === AgentProposalStatus.EXPIRED)
      .map((proposal) => [
        resubmitCommandId(tenantId, proposal.id),
        proposal.id,
      ]),
  );
  if (expiredByCommandId.size === 0) return new Map();
  const successors = await prisma.agentProposal.findMany({
    where: {
      tenant_id: tenantId,
      command_id: { in: [...expiredByCommandId.keys()] },
    },
    select: { id: true, command_id: true, status: true, createdAt: true },
  });
  return new Map(
    successors.map((successor) => [
      expiredByCommandId.get(successor.command_id!)!,
      {
        id: successor.id,
        status: successor.status,
        created_at: successor.createdAt.toISOString(),
      },
    ]),
  );
}
