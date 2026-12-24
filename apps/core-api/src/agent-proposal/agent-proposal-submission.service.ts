import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { AgentPolicyTier, AgentProposalStatus, Prisma } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AgentActionLogService } from '../agent-action-log/agent-action-log.service.js';
import { DryRunService } from '../dry-run/dry-run.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PendingActionExecutorService } from '../pending-action-executor/pending-action-executor.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { assertTenantWideSupervisor } from './agent-proposal.authorization.js';
import { AgentProposalPolicyEvaluator } from './agent-proposal-policy-evaluator.service.js';
import { toAgentProposalResponseDto } from './agent-proposal-response.mapper.js';
import type {
  AgentProposalResponseDto,
  CreateAgentProposalDto,
  SubmitPendingAgentActionDto,
} from './dto/agent-proposal.dto.js';
import { fingerprintMcpWriteArgs } from '../mcp/mcp-write-command-idempotency.util.js';
import {
  persistPendingAgentProposal,
  type PersistPendingAgentProposalInput,
} from './agent-proposal-persistence.util.js';
import { AgentProposalSubmitPayloadNormalizer } from './agent-proposal-submit-payload-normalizer.service.js';
import { isHumanOnlyFloorAction } from '../agent-policy/agent-policy-floor.js';
import { AgentPolicyService } from '../agent-policy/agent-policy.service.js';
import {
  sanitizeValidatorError,
  unknownActionTypeException,
} from './agent-proposal-submit-validation.js';

/** Extra fields only server-side callers (e.g. the workshop command) may attach. */
export type SubmitPendingActionOptions = {
  /**
   * Persists `AgentProposal.command_id` for the workshop command idempotency
   * key. The REST submit route never sets this.
   */
  command_id?: string;
  /** Keeps the proposing agent when a proposal is submitted again (AUT-2799). */
  created_by_agent?: string;
  /**
   * A resubmission was already queued once, so it only has to pass the approval
   * rule (not HUMAN_ONLY), not be rated PROPOSE again (AUT-2799).
   */
  resubmission?: boolean;
  /** Extra keys merged into `preview_json` (e.g. `command_fingerprint`). */
  preview_json?: Record<string, unknown>;
};

/** Creates pending proposals: direct creation, persisted pending actions, and simulated submissions. */
@Injectable()
export class AgentProposalSubmissionService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly agentActionLog: AgentActionLogService,
    private readonly siteContext: SiteContextService,
    private readonly dryRun: DryRunService,
    private readonly pendingActionExecutors: PendingActionExecutorService,
    private readonly policyEvaluator: AgentProposalPolicyEvaluator,
    private readonly submitPayloadNormalizer: AgentProposalSubmitPayloadNormalizer,
    private readonly agentPolicy: AgentPolicyService,
  ) {}

  private async normalizeSubmitPayload(
    actionType: string,
    payload: unknown,
  ): Promise<unknown> {
    return this.submitPayloadNormalizer.normalize(actionType, payload);
  }

  async createProposal(
    dto: CreateAgentProposalDto,
  ): Promise<AgentProposalResponseDto> {
    assertTenantWideSupervisor(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const traceId = dto.trace_id ?? randomUUID();
    const { tier, payload } = await this.validateCreateInput(dto);

    const created = await this.prisma.agentProposal.create({
      data: {
        tenant_id: tenantId,
        trace_id: traceId,
        action_type: dto.action_type,
        payload_json: payload as Prisma.InputJsonValue,
        preview_json: dto.preview_json
          ? (dto.preview_json as Prisma.InputJsonValue)
          : Prisma.JsonNull,
        tier,
        status: AgentProposalStatus.PENDING,
      },
    });

    return toAgentProposalResponseDto(created);
  }

  /**
   * Only executable actions can be approved: an unknown type is rejected, a known type
   * without an executor is recorded as manual-only (HUMAN_ONLY), and an executable
   * type must pass its own payload validation (simulated in a rolled-back transaction).
   */
  private async validateCreateInput(
    dto: CreateAgentProposalDto,
  ): Promise<{ tier: AgentPolicyTier; payload: unknown }> {
    const requestedTier = dto.tier ?? AgentPolicyTier.PROPOSE;
    const executor = this.tryResolveExecutor(dto.action_type);
    if (!executor) {
      const known =
        isHumanOnlyFloorAction(dto.action_type) ||
        (await this.agentPolicy.getEffectiveRule(dto.action_type)) !== null;
      if (!known) throw unknownActionTypeException(dto.action_type);
      return { tier: AgentPolicyTier.HUMAN_ONLY, payload: dto.payload_json };
    }
    if (requestedTier === AgentPolicyTier.HUMAN_ONLY) {
      return { tier: requestedTier, payload: dto.payload_json };
    }
    try {
      const payload = await this.normalizeSubmitPayload(
        dto.action_type,
        dto.payload_json,
      );
      await this.simulatePendingAction(executor, payload);
      return { tier: requestedTier, payload };
    } catch (error) {
      throw sanitizeValidatorError(error);
    }
  }

  private tryResolveExecutor(
    actionType: string,
  ): ReturnType<PendingActionExecutorService['resolve']> | null {
    try {
      return this.pendingActionExecutors.resolve(actionType);
    } catch {
      return null;
    }
  }

  async persistPendingAction(
    input: PersistPendingAgentProposalInput,
  ): Promise<AgentProposalResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    return persistPendingAgentProposal(this.prisma, tenantId, input);
  }

  async submitPendingAction(
    dto: SubmitPendingAgentActionDto,
    options?: SubmitPendingActionOptions,
  ): Promise<AgentProposalResponseDto> {
    const actionType = dto.action_type;
    const payload = await this.normalizeSubmitPayload(
      actionType,
      dto.payload_json,
    );
    const executor = this.pendingActionExecutors.resolve(actionType);
    const evaluation = await this.policyEvaluator.evaluate(
      actionType,
      payload,
      executor,
    );
    this.assertProposeTier(evaluation, options?.resubmission);

    const { intendedSiteId, simulation } = await this.simulatePendingAction(
      executor,
      payload,
    );
    const traceId = randomUUID();
    await this.agentActionLog.record({
      traceId,
      actorType: 'USER',
      onBehalfOfUserId: this.tenantContext.getAuthenticatedUser()?.userId,
      actionType,
      tier: AgentPolicyTier.PROPOSE,
      status: 'PROPOSED',
      // Personal data never reaches the action log unmasked (ADR-0042 section 4).
      inputSummary: {
        payload: executor.maskProposalPayload?.(payload) ?? payload,
      },
      resultSummary: { would_change: simulation.wouldChange },
    });

    return this.persistPendingAction({
      action_type: actionType,
      payload_json: payload,
      preview_json: buildPreviewJson({
        simulation,
        intendedSiteId,
        mcpIdempotency: mcpIdempotencyPreview(
          dto,
          options,
          actionType,
          payload,
        ),
        extra: options?.preview_json,
      }),
      tier: AgentPolicyTier.PROPOSE,
      trace_id: traceId,
      command_id: options?.command_id,
      created_by_agent: options?.created_by_agent,
    });
  }

  private assertProposeTier(
    evaluation: { tier: AgentPolicyTier },
    resubmission = false,
  ): void {
    const allowed = resubmission
      ? evaluation.tier !== AgentPolicyTier.HUMAN_ONLY
      : evaluation.tier === AgentPolicyTier.PROPOSE;
    if (!allowed) {
      throw new UnprocessableEntityException(
        'Only actions currently evaluated as PROPOSE can be submitted for approval',
      );
    }
  }

  private async simulatePendingAction(
    executor: ReturnType<PendingActionExecutorService['resolve']>,
    payload: unknown,
  ): Promise<{
    intendedSiteId: string | undefined;
    simulation: Awaited<
      ReturnType<DryRunService['executeInRollbackTransaction']>
    >;
  }> {
    const executionContext = await executor.buildExecutionContext?.(payload);
    const intendedSiteId = siteIdOf(executionContext);
    const simulation = await this.dryRun.executeInRollbackTransaction(() =>
      executor.execute(payload, executionContext),
    );
    if (
      intendedSiteId &&
      (await this.siteContext.getSiteId()) !== intendedSiteId
    ) {
      throw new UnprocessableEntityException(
        'The active site changed while the pending action was simulated',
      );
    }
    return { intendedSiteId, simulation };
  }
}

function siteIdOf(
  context: { site_id?: unknown } | undefined,
): string | undefined {
  return typeof context?.site_id === 'string' ? context.site_id : undefined;
}

function mcpIdempotencyPreview(
  dto: SubmitPendingAgentActionDto,
  options: SubmitPendingActionOptions | undefined,
  actionType: string,
  payload: unknown,
): Record<string, unknown> {
  if (!dto.command_id || options?.command_id) return {};
  return {
    mcp_command_idempotency: {
      command_id: dto.command_id,
      args_fingerprint: fingerprintMcpWriteArgs(actionType, payload),
    },
  };
}

function buildPreviewJson(input: {
  simulation: Awaited<
    ReturnType<DryRunService['executeInRollbackTransaction']>
  >;
  intendedSiteId: string | undefined;
  mcpIdempotency: Record<string, unknown>;
  extra: Record<string, unknown> | undefined;
}): Record<string, unknown> {
  return {
    result: input.simulation.result,
    would_change: input.simulation.wouldChange,
    // Nothing is committed until the pending action is applied, so the whole preview is provisional.
    provisional: true,
    ...(input.intendedSiteId
      ? { execution_context: { site_id: input.intendedSiteId } }
      : {}),
    ...input.mcpIdempotency,
    ...(input.extra ?? {}),
  };
}
