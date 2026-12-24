import {
  ConflictException,
  HttpException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { AgentPolicyTier, Prisma, type AgentProposal } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { requireActiveCurrentUser } from '../site/site.authorization.js';
import { SiteContextService } from '../site/site-context.service.js';
import { AgentProposalReadService } from './agent-proposal-read.service.js';
import { AgentProposalSubmissionService } from './agent-proposal-submission.service.js';
import {
  assertRoleMayApprove,
  isSiteScopedSupervisor,
  readSupervisorRole,
} from './agent-proposal.authorization.js';
import {
  expirePendingProposal,
  proposalIsExpired,
} from './agent-proposal-decision-lifecycle.js';
import { findProposalOrThrow } from './agent-proposal-decision-mutations.js';
import {
  assertOrderSiteMatchesActiveSite,
  assertSiteMatchesSimulation,
} from './agent-proposal-decision-site.js';
import {
  AGENT_PROPOSAL_REASON_CODES,
  agentProposalReasonCode,
} from './agent-proposal-reason-code.js';
import { resubmitCommandId } from './agent-proposal-successor.js';
import { sanitizeValidatorError } from './agent-proposal-submit-validation.js';
import type { AgentProposalResponseDto } from './dto/agent-proposal.dto.js';

const PUBLIC_APPOINTMENT_ACTION = 'workshop.public_appointment';

export const AGENT_PROPOSAL_NOT_EXPIRED = 'AGENT_PROPOSAL_NOT_EXPIRED';
export const AGENT_PROPOSAL_ALREADY_RESUBMITTED =
  'AGENT_PROPOSAL_ALREADY_RESUBMITTED';

/**
 * Puts an expired proposal in front of the supervisor again (AUT-2799). The old
 * one is never extended: a new proposal goes through the normal submission, so
 * the target is checked as it is now.
 */
@Injectable()
export class AgentProposalResubmitService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly reads: AgentProposalReadService,
    private readonly submissions: AgentProposalSubmissionService,
  ) {}

  async resubmitProposal(id: string): Promise<AgentProposalResponseDto> {
    const { tenantId, proposal } = await this.loadExpired(id);

    // One successor per expired proposal: the unique command id also closes the race.
    const commandId = resubmitCommandId(tenantId, proposal.id);
    const successor = await this.prisma.agentProposal.findFirst({
      where: { tenant_id: tenantId, command_id: commandId },
      select: { id: true },
    });
    if (successor) throw alreadyResubmitted();

    try {
      return await this.submissions.submitPendingAction(
        {
          action_type: proposal.action_type,
          payload_json: withoutPins(proposal.payload_json),
        },
        {
          command_id: commandId,
          resubmission: true,
          created_by_agent: proposal.created_by_agent ?? undefined,
          preview_json: {
            resubmitted_from: {
              id: proposal.id,
              created_at: proposal.createdAt.toISOString(),
            },
          },
        },
      );
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        throw alreadyResubmitted();
      }
      throw withReasonCode(sanitizeValidatorError(error));
    }
  }

  /** The expired proposal the caller may see and act on. */
  private async loadExpired(
    id: string,
  ): Promise<{ tenantId: string; proposal: AgentProposal }> {
    const role = readSupervisorRole(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    await requireActiveCurrentUser(this.prisma, this.tenantContext, tenantId);
    const proposal = await findProposalOrThrow(this.prisma, id, tenantId);
    if (
      isSiteScopedSupervisor(role) &&
      !(await this.reads.siteScope.isVisible(tenantId, proposal))
    ) {
      throw new NotFoundException('Proposal not found');
    }
    if (!proposalIsExpired(proposal)) {
      throw new ConflictException({
        code: AGENT_PROPOSAL_NOT_EXPIRED,
        message: 'Only expired proposals can be submitted again',
      });
    }
    await expirePendingProposal(this.prisma, proposal, tenantId);
    assertNotPublicRequest(proposal);
    assertRoleMayApprove(role, proposal.action_type);
    if (proposal.tier === AgentPolicyTier.HUMAN_ONLY) {
      throw new UnprocessableEntityException(
        'HUMAN_ONLY proposals must be performed manually',
      );
    }
    await assertSiteMatchesSimulation(this.siteContext, proposal);
    await assertOrderSiteMatchesActiveSite(
      this.prisma,
      this.siteContext,
      proposal,
      tenantId,
    );
    return { tenantId, proposal };
  }
}

/**
 * A public API request (ADR-0042) is not submitted again: the partner sees it as
 * expired and requests anew, and its slot, key and personal data rules belong
 * to that write path.
 */
function assertNotPublicRequest(proposal: AgentProposal): void {
  if (
    proposal.action_type === PUBLIC_APPOINTMENT_ACTION ||
    proposal.api_key_id
  ) {
    throw new UnprocessableEntityException({
      code: AGENT_PROPOSAL_REASON_CODES.ACTION_UNAVAILABLE,
      message: 'Public API requests cannot be submitted again',
    });
  }
}

/**
 * The simulation refuses with the same texts as an approval, often without a
 * code; attach the stable one so the client can name the reason.
 */
function withReasonCode(error: unknown): unknown {
  if (!(error instanceof HttpException)) return error;
  const code = agentProposalReasonCode(error.message);
  return code
    ? new HttpException({ code, message: error.message }, error.getStatus())
    : error;
}

function alreadyResubmitted(): ConflictException {
  return new ConflictException({
    code: AGENT_PROPOSAL_ALREADY_RESUBMITTED,
    message: 'This proposal was already submitted again',
  });
}

/** Drops the `pinned_*` state of the old check, so the submission pins the current one. */
function withoutPins(payload: Prisma.JsonValue): Record<string, unknown> {
  return Object.fromEntries(
    Object.entries((payload ?? {}) as Record<string, unknown>).filter(
      ([key]) => !key.startsWith('pinned_'),
    ),
  );
}
