import { agentProposalReasonCode } from './agent-proposal-reason-code.js';
import { HttpException, Injectable, Logger } from '@nestjs/common';
import type { AgentPolicyTier } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { assertSupervisorAccess } from './agent-proposal.authorization.js';
import { AgentProposalDecisionService } from './agent-proposal-decision.service.js';
import {
  resolveLineItemFinancials,
  type LineItemFinancials,
} from './agent-proposal-financials.js';
import { AgentProposalReadService } from './agent-proposal-read.service.js';
import { AgentProposalSubmissionService } from './agent-proposal-submission.service.js';
import type { SubmitPendingActionOptions } from './agent-proposal-submission.service.js';
import type {
  BatchApplyAgentProposalsDto,
  BatchApplyAgentProposalsResponseDto,
  AgentProposalListResponseDto,
  AgentProposalResponseDto,
  CreateAgentProposalDto,
  QueryAgentProposalsDto,
  RejectAgentProposalDto,
  SubmitPendingAgentActionDto,
} from './dto/agent-proposal.dto.js';

export { resolveLineItemFinancials };
export type { LineItemFinancials };

/**
 * Public entry point for agent proposals. Each method delegates to the
 * collaborator that owns the responsibility (reads, decisions, submissions).
 */
@Injectable()
export class AgentProposalService {
  private readonly logger = new Logger(AgentProposalService.name);

  constructor(
    private readonly tenantContext: TenantContextService,
    private readonly reads: AgentProposalReadService,
    private readonly decisions: AgentProposalDecisionService,
    private readonly submissions: AgentProposalSubmissionService,
  ) {}

  async listProposals(
    query: QueryAgentProposalsDto,
  ): Promise<AgentProposalListResponseDto> {
    return this.reads.listProposals(query);
  }

  async getProposalById(id: string): Promise<AgentProposalResponseDto> {
    return this.reads.getProposalById(id);
  }

  async rejectProposal(
    id: string,
    dto?: RejectAgentProposalDto,
  ): Promise<AgentProposalResponseDto> {
    return this.decisions.rejectProposal(id, dto);
  }

  async completeProposalManually(
    id: string,
  ): Promise<AgentProposalResponseDto> {
    return this.decisions.completeProposalManually(id);
  }

  async approveProposal(id: string): Promise<AgentProposalResponseDto> {
    return this.decisions.approveProposal(id);
  }

  /**
   * Applies each unique proposal sequentially (no pool exhaustion, no
   * intra-batch collisions); one failure does not stop the others. Duplicate
   * ids reuse the result of their first execution.
   */
  async batchApplyProposals(
    dto: BatchApplyAgentProposalsDto,
  ): Promise<BatchApplyAgentProposalsResponseDto> {
    assertSupervisorAccess(this.tenantContext);
    const outcomes = new Map<
      string,
      BatchApplyAgentProposalsResponseDto['results'][number]
    >();
    for (const id of new Set(dto.ids)) {
      outcomes.set(id, await this.applyOne(id));
    }
    return { results: dto.ids.map((id) => outcomes.get(id)!) };
  }

  private async applyOne(
    id: string,
  ): Promise<BatchApplyAgentProposalsResponseDto['results'][number]> {
    try {
      const proposal = await this.approveProposal(id);
      return { id, status: 'applied', proposal };
    } catch (error) {
      this.logger.warn(
        `Batch apply failed for proposal ${id}: ${
          error instanceof Error ? error.message : String(error)
        }`,
      );
      const message =
        error instanceof HttpException ? error.message : 'Apply failed';
      const errorCode =
        agentProposalReasonCode(message) ?? readHttpErrorCode(error);
      return {
        id,
        status: 'failed',
        error: message,
        ...(errorCode ? { error_code: errorCode } : {}),
      };
    }
  }

  async createProposal(
    dto: CreateAgentProposalDto,
  ): Promise<AgentProposalResponseDto> {
    return this.submissions.createProposal(dto);
  }

  async persistPendingAction(input: {
    action_type: string;
    payload_json: unknown;
    preview_json: unknown;
    tier: AgentPolicyTier;
    trace_id: string;
    created_by_agent?: string;
    command_id?: string;
  }): Promise<AgentProposalResponseDto> {
    return this.submissions.persistPendingAction(input);
  }

  async submitPendingAction(
    dto: SubmitPendingAgentActionDto,
    options?: SubmitPendingActionOptions,
  ): Promise<AgentProposalResponseDto> {
    return options
      ? this.submissions.submitPendingAction(dto, options)
      : this.submissions.submitPendingAction(dto);
  }

  resolveLineItemFinancials(
    record: Record<string, unknown>,
  ): LineItemFinancials {
    return resolveLineItemFinancials(record);
  }
}

function readHttpErrorCode(error: unknown): string | undefined {
  if (!(error instanceof HttpException)) return undefined;
  const body = error.getResponse();
  return typeof body === 'object' &&
    body !== null &&
    'code' in body &&
    typeof body.code === 'string'
    ? body.code
    : undefined;
}
