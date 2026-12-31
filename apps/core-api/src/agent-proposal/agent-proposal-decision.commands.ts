import { Injectable } from '@nestjs/common';
import { AgentPolicyTier, AgentProposalStatus } from '@prisma/client';
import { enqueueFindingDecisionPush } from '../mechanic/mechanic-finding-decision.notification.js';
import { PushNotifierService } from '../push/push-notifier.service.js';
import { AgentActionLogService } from '../agent-action-log/agent-action-log.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { loadTenantUserContacts } from '../common/services/tenant-user-contact.util.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { PendingActionExecutorService } from '../pending-action-executor/pending-action-executor.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { AgentProposalPolicyEvaluator } from './agent-proposal-policy-evaluator.service.js';
import { AgentProposalReadService } from './agent-proposal-read.service.js';
import { assertRoleMayApprove } from './agent-proposal.authorization.js';
import {
  claimAndExecuteProposal,
  type ApproveProposalOptions,
} from './agent-proposal-decision-claim.js';
import {
  assertOwnDecision,
  proposalAlreadyDecided,
  proposalManualOnly,
} from './agent-proposal-decision-errors.js';
import { loadSupervisorDecisionContext } from './agent-proposal-decision-context.js';
import { resolveUnclaimedRejection } from './agent-proposal-decision-lifecycle.js';
import {
  assertRejectable,
  recordProposalRejection,
  resolveExecutorOrFail,
} from './agent-proposal-decision-mutations.js';
import { assertPolicyAllowsApproval } from './agent-proposal-decision-policy.js';
import {
  assertOrderSiteMatchesActiveSite,
  assertSiteMatchesSimulation,
} from './agent-proposal-decision-site.js';
import { completeProposalManually } from './agent-proposal-manual-completion.js';
import type {
  AgentProposalResponseDto,
  RejectAgentProposalDto,
} from './dto/agent-proposal.dto.js';

/** Human decisions on pending proposals: reject, approve (which executes the stored payload) and manual completion. */
@Injectable()
export class AgentProposalDecisionService {
  readonly prisma: PrismaService;
  readonly tenantContext: TenantContextService;
  readonly agentActionLog: AgentActionLogService;
  readonly siteContext: SiteContextService;
  readonly pendingActionExecutors: PendingActionExecutorService;
  readonly policyEvaluator: AgentProposalPolicyEvaluator;
  readonly reads: AgentProposalReadService;
  readonly pushNotifier: PushNotifierService;

  constructor(
    prisma: PrismaService,
    tenantContext: TenantContextService,
    agentActionLog: AgentActionLogService,
    siteContext: SiteContextService,
    pendingActionExecutors: PendingActionExecutorService,
    policyEvaluator: AgentProposalPolicyEvaluator,
    reads: AgentProposalReadService,
    pushNotifier: PushNotifierService,
  ) {
    this.prisma = prisma;
    this.tenantContext = tenantContext;
    this.agentActionLog = agentActionLog;
    this.siteContext = siteContext;
    this.pendingActionExecutors = pendingActionExecutors;
    this.policyEvaluator = policyEvaluator;
    this.reads = reads;
    this.pushNotifier = pushNotifier;
  }

  async rejectProposal(
    id: string,
    dto?: RejectAgentProposalDto,
  ): Promise<AgentProposalResponseDto> {
    const { tenantId, currentUser, proposal } =
      await loadSupervisorDecisionContext(
        this.prisma,
        this.tenantContext,
        id,
        this.reads.siteScope,
      );

    if (proposal.status === AgentProposalStatus.REJECTED) {
      assertOwnDecision(proposal, currentUser.id);
      return this.reads.toResponseWithDecider(tenantId, proposal);
    }
    assertRejectable(proposal);

    const now = new Date();
    const pushRowIds: string[] = [];
    const rejectedProposal = await recordProposalRejection({
      prisma: this.prisma,
      agentActionLog: this.agentActionLog,
      proposal,
      tenantId,
      deciderId: currentUser.id,
      dto,
      now,
      onDecided: async (tx) => {
        pushRowIds.push(
          ...(await enqueueFindingDecisionPush(
            tx,
            this.pushNotifier,
            proposal,
            'DECLINED',
          )),
        );
      },
    });
    if (rejectedProposal) {
      await this.pushNotifier.wakeUp(tenantId, pushRowIds);
      return this.reads.toResponseWithDecider(tenantId, rejectedProposal);
    }
    return resolveUnclaimedRejection(
      this.prisma,
      this.reads,
      proposal,
      tenantId,
      now,
      currentUser.id,
    );
  }

  async completeProposalManually(
    id: string,
  ): Promise<AgentProposalResponseDto> {
    const { role, tenantId, currentUser, proposal } =
      await loadSupervisorDecisionContext(
        this.prisma,
        this.tenantContext,
        id,
        this.reads.siteScope,
      );
    assertRoleMayApprove(role, proposal.action_type);
    const completed = await completeProposalManually({
      prisma: this.prisma,
      agentActionLog: this.agentActionLog,
      proposal,
      tenantId,
      userId: currentUser.id,
    });
    return this.reads.toResponseWithDecider(tenantId, completed);
  }

  async approveProposal(
    id: string,
    options?: ApproveProposalOptions,
  ): Promise<AgentProposalResponseDto> {
    const { role, tenantId, currentUser, proposal } =
      await loadSupervisorDecisionContext(
        this.prisma,
        this.tenantContext,
        id,
        this.reads.siteScope,
      );

    if (
      proposal.status === AgentProposalStatus.APPROVED ||
      proposal.status === AgentProposalStatus.EXECUTED
    ) {
      assertOwnDecision(proposal, currentUser.id);
      return this.reads.toResponseWithDecider(tenantId, proposal);
    }

    if (
      proposal.status === AgentProposalStatus.REJECTED ||
      proposal.status === AgentProposalStatus.FAILED
    ) {
      throw proposalAlreadyDecided(
        `Proposal is in status ${proposal.status} and cannot be approved`,
      );
    }

    assertRoleMayApprove(role, proposal.action_type);

    if (proposal.tier === AgentPolicyTier.HUMAN_ONLY) {
      throw proposalManualOnly(
        'HUMAN_ONLY proposals must be performed manually',
      );
    }

    const executor = await resolveExecutorOrFail(
      this.pendingActionExecutors,
      this.prisma,
      this.agentActionLog,
      proposal,
      tenantId,
      currentUser.id,
    );
    await assertPolicyAllowsApproval(this.policyEvaluator, proposal, executor);
    await assertSiteMatchesSimulation(this.siteContext, proposal);
    await assertOrderSiteMatchesActiveSite(
      this.prisma,
      this.siteContext,
      proposal,
      tenantId,
    );

    const deciderContacts = await loadTenantUserContacts(
      this.prisma,
      tenantId,
      [currentUser.id],
    );
    const pushRowIds: string[] = [];
    const approved = await claimAndExecuteProposal({
      prisma: this.prisma,
      agentActionLog: this.agentActionLog,
      reads: this.reads,
      proposal,
      tenantId,
      approverId: currentUser.id,
      executor,
      deciderContacts,
      createFindingTask: options?.createFindingTask,
      onDecided: async (tx) => {
        pushRowIds.push(
          ...(await enqueueFindingDecisionPush(
            tx,
            this.pushNotifier,
            proposal,
            'APPROVED',
          )),
        );
      },
    });
    await this.pushNotifier.wakeUp(tenantId, pushRowIds);
    return approved;
  }
}
