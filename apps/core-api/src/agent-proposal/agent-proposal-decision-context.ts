import {
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AgentProposal } from '@prisma/client';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PrismaService } from '../prisma/prisma.service.js';
import { requireActiveCurrentUser } from '../site/site.authorization.js';
import {
  isSiteScopedSupervisor,
  readSupervisorRole,
} from './agent-proposal.authorization.js';
import {
  expirePendingProposal,
  proposalIsExpired,
} from './agent-proposal-decision-lifecycle.js';
import { findProposalOrThrow } from './agent-proposal-decision-mutations.js';

/** Lets a site-scoped supervisor (SALES) decide only proposals it may see. */
export type SupervisorSiteScope = {
  isVisible(tenantId: string, proposal: AgentProposal): Promise<boolean>;
};

export type SupervisorDecisionContext = {
  role: string;
  tenantId: string;
  currentUser: { id: string };
  proposal: AgentProposal;
};

export async function loadSupervisorDecisionContext(
  prisma: PrismaService,
  tenantContext: TenantContextService,
  proposalId: string,
  siteScope?: SupervisorSiteScope,
): Promise<SupervisorDecisionContext> {
  const role = readSupervisorRole(tenantContext);
  const tenantId = await tenantContext.getTenantId();
  const currentUser = await requireActiveCurrentUser(
    prisma,
    tenantContext,
    tenantId,
  );
  const proposal = await findProposalOrThrow(prisma, proposalId, tenantId);
  if (
    isSiteScopedSupervisor(role) &&
    !(await siteScope?.isVisible(tenantId, proposal))
  ) {
    throw new NotFoundException('Proposal not found');
  }
  if (proposalIsExpired(proposal)) {
    await expirePendingProposal(prisma, proposal, tenantId);
    throw new UnprocessableEntityException('Proposal has expired');
  }
  return { role, tenantId, currentUser, proposal };
}
