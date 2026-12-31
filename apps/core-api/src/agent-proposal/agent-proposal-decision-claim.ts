import { Logger, NotFoundException } from '@nestjs/common';
import { rethrowAsConflict } from '../labor/labor-shared.helpers.js';
import { lockSingleTenantTableRow } from '../purchase/purchase-lock.helpers.js';
import {
  AgentProposalStatus,
  type AgentProposal,
  type Prisma,
} from '@prisma/client';
import type { AgentActionLogService } from '../agent-action-log/agent-action-log.service.js';
import { DryRunStorage } from '../dry-run/dry-run.storage.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { TenantUserContact } from '../common/services/tenant-user-contact.util.js';
import type { PendingActionExecutor } from '../pending-action-executor/pending-action-executor.service.js';
import { deleteCommandReplays } from '../workshop-command/workshop-command-session-cleanup.js';
import { StaleProposalTargetException } from '../pending-action-executor/pending-action-executor.util.js';
import {
  isTextOnlyMechanicFinding,
  readCreatedTaskId,
} from '../mechanic/mechanic-finding-payload.util.js';
import {
  findingTaskNotCreated,
  readHttpErrorCode,
} from './agent-proposal-decision-errors.js';
import { isPlainRecord } from './agent-proposal-payload.js';
import { sanitizeValidatorError } from './agent-proposal-submit-validation.js';
import { siteBoundExecutionContext } from './site-bound-pending-actions.js';
import { proposalUserAuditBase } from './agent-proposal-decision-audit.js';
import { toAgentProposalResponseDto } from './agent-proposal-response.mapper.js';
import type { AgentProposalResponseDto } from './dto/agent-proposal.dto.js';
import { resolveUnclaimedApproval } from './agent-proposal-decision-lifecycle.js';
import type { AgentProposalReadService } from './agent-proposal-read.service.js';

const claimLogger = new Logger('AgentProposalDecisionClaim');

export type ApproveProposalOptions = {
  /** AUT-4825: false keeps an accepted text-only finding from creating its own task. */
  createFindingTask?: boolean;
};

export type ClaimAndExecuteParams = ApproveProposalOptions & {
  prisma: PrismaService;
  agentActionLog: AgentActionLogService;
  reads: AgentProposalReadService;
  proposal: AgentProposal;
  tenantId: string;
  approverId: string;
  executor: PendingActionExecutor;
  deciderContacts: Map<string, TenantUserContact>;
  /** Runs inside the approval transaction, after the payload was executed. */
  onDecided?: (tx: Prisma.TransactionClient) => Promise<void>;
};

function shouldCreateFindingTask({
  createFindingTask,
  proposal,
}: ClaimAndExecuteParams): boolean {
  return (
    createFindingTask !== false &&
    isTextOnlyMechanicFinding(proposal.action_type, proposal.payload_json)
  );
}

function executionContextOf(proposal: AgentProposal, createsTask: boolean) {
  const context = siteBoundExecutionContext(
    proposal.action_type,
    proposal.preview_json,
  );
  return createsTask ? { ...context, create_finding_task: true } : context;
}

function executedData(proposal: AgentProposal, createdTaskId: string | null) {
  if (!createdTaskId) return { status: AgentProposalStatus.EXECUTED };
  const preview = isPlainRecord(proposal.preview_json)
    ? proposal.preview_json
    : {};
  return {
    status: AgentProposalStatus.EXECUTED,
    preview_json: { ...preview, created_task_id: createdTaskId },
  };
}

/** The rollback left the finding PENDING. A refusal with its own code already says why. */
function findingTaskFailure(proposalId: string, error: unknown): unknown {
  if (readHttpErrorCode(error)) return error;
  claimLogger.error(
    `No task created for finding ${proposalId}: ${
      error instanceof Error ? error.message : 'unknown error'
    }`,
    error instanceof Error ? error.stack : undefined,
  );
  return findingTaskNotCreated(error);
}

export async function claimAndExecuteProposal(
  params: ClaimAndExecuteParams,
): Promise<AgentProposalResponseDto> {
  const {
    prisma,
    agentActionLog,
    reads,
    proposal,
    tenantId,
    approverId,
    executor,
    deciderContacts,
  } = params;
  const now = new Date();
  const createsTask = shouldCreateFindingTask(params);
  let claimed = false;
  try {
    const outcome = await prisma.$transaction(async (tx) => {
      await lockSingleTenantTableRow(
        tx,
        'agent_proposals',
        tenantId,
        proposal.id,
      );
      const updated = await tx.agentProposal.updateMany({
        where: {
          id: proposal.id,
          tenant_id: tenantId,
          status: AgentProposalStatus.PENDING,
          expires_at: { gt: now },
        },
        data: {
          status: AgentProposalStatus.APPROVED,
          decided_by: approverId,
          decided_at: now,
        },
      });
      if (updated.count === 0) return { claimed: false as const };
      claimed = true;

      const executionContext = executionContextOf(proposal, createsTask);

      const recorded = await agentActionLog.recordInTransaction(
        {
          ...proposalUserAuditBase({
            traceId: proposal.trace_id,
            proposal,
            onBehalfOfUserId: approverId,
          }),
          status: 'EXECUTED',
          inputSummary: {
            proposalId: proposal.id,
            payload: proposal.payload_json,
          },
          resultSummary: (result?: Record<string, unknown>) => ({
            approvedBy: approverId,
            executed: true,
            entityId: result?.entityId,
          }),
        },
        tx,
        () =>
          DryRunStorage.run({ isDryRun: false, tx }, () =>
            executor.execute(proposal.payload_json, executionContext),
          ),
      );

      await tx.agentProposal.updateMany({
        where: {
          id: proposal.id,
          tenant_id: tenantId,
          status: AgentProposalStatus.APPROVED,
        },
        data: executedData(
          proposal,
          createsTask ? readCreatedTaskId(recorded.workResult) : null,
        ),
      });
      await deleteCommandReplays(tx, tenantId, [proposal.command_id]);
      await params.onDecided?.(tx);
      const executedProposal = await tx.agentProposal.findFirst({
        where: { id: proposal.id, tenant_id: tenantId },
      });
      if (!executedProposal) {
        throw new NotFoundException('Proposal not found');
      }
      return { claimed: true as const, proposal: executedProposal };
    });

    if (outcome.claimed) {
      return toAgentProposalResponseDto(
        outcome.proposal,
        new Map(),
        deciderContacts,
      );
    }
    return await resolveUnclaimedApproval(
      prisma,
      reads,
      proposal,
      tenantId,
      now,
      approverId,
    );
  } catch (rawError) {
    const error = sanitizeValidatorError(rawError);
    if (claimed && createsTask) throw findingTaskFailure(proposal.id, error);
    if (claimed) {
      await markExecutionFailed({
        prisma,
        agentActionLog,
        proposal,
        tenantId,
        approverId,
        error,
      });
    }
    rethrowAsConflict(
      error,
      'Proposal execution conflict: this approval was already applied or collided with a concurrent change.',
    );
  }
}

export async function markExecutionFailed(params: {
  prisma: PrismaService;
  agentActionLog: AgentActionLogService;
  proposal: AgentProposal;
  tenantId: string;
  approverId: string;
  error: unknown;
}): Promise<void> {
  const { prisma, agentActionLog, proposal, tenantId, approverId, error } =
    params;
  const reason = error instanceof Error ? error.message : 'Execution failed';
  const stale = error instanceof StaleProposalTargetException;
  try {
    await prisma.$transaction(async (tx) => {
      const failed = await tx.agentProposal.updateMany({
        where: {
          id: proposal.id,
          tenant_id: tenantId,
          status: {
            in: [AgentProposalStatus.PENDING, AgentProposalStatus.APPROVED],
          },
        },
        data: stale
          ? {
              status: AgentProposalStatus.PENDING,
              reason,
              decided_by: null,
              decided_at: null,
            }
          : {
              status: AgentProposalStatus.FAILED,
              reason,
              // The rolled-back claim took the decider with it (AUT-2793).
              decided_by: approverId,
              decided_at: new Date(),
            },
      });
      if (failed.count === 0 || stale) return;
      await deleteCommandReplays(tx, tenantId, [proposal.command_id]);
      await agentActionLog.recordInTransaction(
        {
          ...proposalUserAuditBase({
            traceId: proposal.trace_id,
            proposal,
            onBehalfOfUserId: approverId,
          }),
          status: 'FAILED',
          inputSummary: { proposalId: proposal.id },
          resultSummary: {
            approvedBy: approverId,
            error: reason,
          },
        },
        tx,
      );
    });
  } catch (auditError) {
    claimLogger.warn(
      `Failed to persist execution failure for proposal ${proposal.id}: ${
        auditError instanceof Error ? auditError.message : 'unknown error'
      }`,
    );
  }
}
