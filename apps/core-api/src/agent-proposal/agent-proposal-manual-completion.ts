import {
  ConflictException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AgentPolicyTier,
  AgentProposalStatus,
  type AgentProposal,
} from '@prisma/client';
import type { AgentActionLogService } from '../agent-action-log/agent-action-log.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { deleteCommandReplays } from '../workshop-command/workshop-command-session-cleanup.js';
import { proposalUserAuditBase } from './agent-proposal-decision-audit.js';
import { findProposalOrThrow } from './agent-proposal-decision-mutations.js';

/** A HUMAN_ONLY proposal is never executed by the system, so EXECUTED means a person did it. */
function isCompletedManually(proposal: AgentProposal): boolean {
  return (
    proposal.tier === AgentPolicyTier.HUMAN_ONLY &&
    proposal.status === AgentProposalStatus.EXECUTED
  );
}

function assertCompletable(proposal: AgentProposal): void {
  if (proposal.tier !== AgentPolicyTier.HUMAN_ONLY) {
    throw new UnprocessableEntityException(
      'Only HUMAN_ONLY proposals can be marked as done manually',
    );
  }
  if (proposal.status !== AgentProposalStatus.PENDING) {
    throw new ConflictException(
      `Proposal is in status ${proposal.status} and cannot be marked as done`,
    );
  }
}

/**
 * Closes a pending HUMAN_ONLY proposal as done by the current user, with an
 * audit entry. Repeating it returns the stored completion unchanged.
 */
export async function completeProposalManually(params: {
  prisma: PrismaService;
  agentActionLog: AgentActionLogService;
  proposal: AgentProposal;
  tenantId: string;
  userId: string;
}): Promise<AgentProposal> {
  const { prisma, agentActionLog, proposal, tenantId, userId } = params;
  if (isCompletedManually(proposal)) return proposal;
  assertCompletable(proposal);

  const completed = await prisma.$transaction(async (tx) => {
    const now = new Date();
    const updated = await tx.agentProposal.updateMany({
      where: {
        id: proposal.id,
        tenant_id: tenantId,
        tier: AgentPolicyTier.HUMAN_ONLY,
        status: AgentProposalStatus.PENDING,
        expires_at: { gt: now },
      },
      data: {
        status: AgentProposalStatus.EXECUTED,
        decided_by: userId,
        decided_at: now,
      },
    });
    if (updated.count === 0) return null;

    await deleteCommandReplays(tx, tenantId, [proposal.command_id]);
    await agentActionLog.recordInTransaction(
      {
        ...proposalUserAuditBase({
          traceId: proposal.trace_id,
          proposal,
          onBehalfOfUserId: userId,
        }),
        tier: AgentPolicyTier.HUMAN_ONLY,
        status: 'EXECUTED',
        inputSummary: { proposalId: proposal.id, manual: true },
        resultSummary: { completedManuallyBy: userId },
      },
      tx,
    );
    return tx.agentProposal.findFirst({
      where: { id: proposal.id, tenant_id: tenantId },
    });
  });
  if (completed) return completed;

  // Someone else decided it between the read and the claim.
  const reloaded = await findProposalOrThrow(prisma, proposal.id, tenantId);
  if (isCompletedManually(reloaded)) return reloaded;
  assertCompletable(reloaded);
  throw new ConflictException('Proposal has expired');
}
