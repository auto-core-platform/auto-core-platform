import {
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { AgentProposal } from '@prisma/client';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { SiteContextService } from '../site/site-context.service.js';
import {
  readExecutionSiteId,
  resolveWorkshopOrderId,
} from './agent-proposal-payload.js';
import { isSiteBoundPendingAction } from './site-bound-pending-actions.js';

/** Workshop-order creation only applies in the site where it was simulated. */
export async function assertSiteMatchesSimulation(
  siteContext: SiteContextService,
  proposal: AgentProposal,
): Promise<void> {
  if (!isSiteBoundPendingAction(proposal.action_type)) {
    return;
  }
  const intendedSiteId = readExecutionSiteId(proposal.preview_json);
  if (!intendedSiteId || (await siteContext.getSiteId()) !== intendedSiteId) {
    throw new UnprocessableEntityException(
      'Select the site where this action was simulated before applying it',
    );
  }
}

/**
 * Order-line proposals run in the active site. When the order belongs to
 * another site, reject before the status changes so the proposal stays
 * PENDING (AUT-2221). Orders of sites the caller may not operate on stay
 * invisible (404); unknown orders fall through to the executor.
 */
export async function assertOrderSiteMatchesActiveSite(
  prisma: PrismaService,
  siteContext: SiteContextService,
  proposal: AgentProposal,
  tenantId: string,
): Promise<void> {
  const orderId = resolveWorkshopOrderId(
    proposal.action_type,
    (proposal.payload_json ?? {}) as Record<string, unknown>,
  );
  if (!orderId) {
    return;
  }
  const activeSiteId = await siteContext.getSiteId();
  const [foreignOrder] = await prisma.workshopOrder.findMany({
    where: {
      id: orderId,
      tenant_id: tenantId,
      site_id: { not: activeSiteId },
    },
    select: { site_id: true, site: { select: { name: true } } },
    take: 1,
  });
  if (!foreignOrder?.site_id) {
    return;
  }
  const authorizedSiteIds = await siteContext.listAuthorizedSiteIds();
  if (!authorizedSiteIds.includes(foreignOrder.site_id)) {
    throw new NotFoundException(`Workshop order ${orderId} not found`);
  }
  throw new UnprocessableEntityException(
    `Proposal belongs to site ${foreignOrder.site?.name ?? foreignOrder.site_id}. Switch to that site to approve it`,
  );
}
