import { NotFoundException } from '@nestjs/common';
import { AgentProposalStatus, type AgentProposal } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import { deleteCommandReplays } from '../workshop-command/workshop-command-session-cleanup.js';
import type { AgentProposalReadService } from './agent-proposal-read.service.js';
import {
  assertOwnDecision,
  proposalAlreadyDecided,
  proposalExpired,
} from './agent-proposal-decision-errors.js';

export function proposalIsExpired(
  proposal: AgentProposal,
  now: Date = new Date(),
): boolean {
  return (
    proposal.status === AgentProposalStatus.EXPIRED ||
    (proposal.status === AgentProposalStatus.PENDING &&
      proposal.expires_at < now)
  );
}

export function proposalIsExpiredAfterClaim(
  proposal: AgentProposal,
  now: Date,
): boolean {
  return (
    proposal.status === AgentProposalStatus.PENDING &&
    proposal.expires_at <= now
  );
}

export function proposalIsExpiredOnReload(
  proposal: AgentProposal,
  now: Date,
): boolean {
  return (
    proposal.status === AgentProposalStatus.EXPIRED ||
    (proposal.status === AgentProposalStatus.PENDING &&
      proposal.expires_at <= now)
  );
}

/**
 * Claims a lapsed proposal as EXPIRED. Expiry decides the command, so the
 * replay row behind it — surname, plate, VIN tokens — goes with it.
 */
export async function expirePendingProposal(
  prisma: PrismaService,
  proposal: AgentProposal,
  tenantId: string,
): Promise<void> {
  if (proposal.status !== AgentProposalStatus.PENDING) return;
  await prisma.agentProposal.updateMany({
    where: {
      id: proposal.id,
      tenant_id: tenantId,
      status: AgentProposalStatus.PENDING,
    },
    data: { status: AgentProposalStatus.EXPIRED },
  });
  await deleteCommandReplays(prisma, tenantId, [proposal.command_id]);
}

/** The row another request left behind after a lost claim; a lapsed one is closed and refused. */
async function reloadUnclaimed(
  prisma: PrismaService,
  proposal: AgentProposal,
  tenantId: string,
  isExpired: (reloaded: AgentProposal) => boolean,
): Promise<AgentProposal> {
  const reloaded = await prisma.agentProposal.findFirst({
    where: { id: proposal.id, tenant_id: tenantId },
  });
  if (!reloaded) throw new NotFoundException('Proposal not found');
  if (isExpired(reloaded)) {
    await expirePendingProposal(prisma, reloaded, tenantId);
    throw proposalExpired();
  }
  return reloaded;
}

export async function resolveUnclaimedRejection(
  prisma: PrismaService,
  reads: AgentProposalReadService,
  proposal: AgentProposal,
  tenantId: string,
  now: Date,
  deciderId: string,
) {
  const reloaded = await reloadUnclaimed(prisma, proposal, tenantId, (row) =>
    proposalIsExpiredOnReload(row, now),
  );
  if (reloaded.status === AgentProposalStatus.REJECTED) {
    assertOwnDecision(reloaded, deciderId);
    return reads.toResponseWithDecider(tenantId, reloaded);
  }
  throw proposalAlreadyDecided(
    `Proposal state conflict: current status is ${reloaded.status}`,
  );
}

export async function resolveUnclaimedApproval(
  prisma: PrismaService,
  reads: AgentProposalReadService,
  proposal: AgentProposal,
  tenantId: string,
  now: Date,
  deciderId: string,
) {
  const reloaded = await reloadUnclaimed(prisma, proposal, tenantId, (row) =>
    proposalIsExpiredAfterClaim(row, now),
  );
  if (
    reloaded.status === AgentProposalStatus.APPROVED ||
    reloaded.status === AgentProposalStatus.EXECUTED
  ) {
    assertOwnDecision(reloaded, deciderId);
    return reads.toResponseWithDecider(tenantId, reloaded);
  }
  throw proposalAlreadyDecided(
    `Proposal state conflict: current status is ${reloaded.status}`,
  );
}
