import { Injectable, NotFoundException } from '@nestjs/common';
import {
  AgentProposalStatus,
  WorkshopTaskStatus,
  WorkshopEstimateStatus,
  type AgentProposal,
} from '@prisma/client';
import { loadTenantUserContacts } from '../common/services/tenant-user-contact.util.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { isSiteBoundPendingAction } from './site-bound-pending-actions.js';
import {
  approvalBlockedCode,
  isSiteScopedSupervisor,
  readSupervisorRole,
} from './agent-proposal.authorization.js';
import { resolveCurrentUser } from '../site/site.authorization.js';
import {
  isProposalInScope,
  loadProposalScope,
} from './agent-proposal-site-scope.js';
import { expirePendingProposal } from './agent-proposal-decision-lifecycle.js';
import {
  isWorkshopOrderLineAction,
  readExecutionSiteId,
  resolveWorkshopOrderId,
} from './agent-proposal-payload.js';
import {
  buildCustomerWaitingTriageCandidates,
  type CustomerWaitingTriageRecord,
} from '../workshop/workshop-order-communications.js';
import type { SupervisionTriageCandidate } from '../agent-supervision/agent-supervision-triage-order.js';
import {
  buildOrderSearchWhere,
  buildProposalFilterWhere,
} from './agent-proposal-list-filter.js';
import {
  decodeProposalCursor,
  toProposalPage,
  type ProposalPosition,
} from './agent-proposal-page.js';
import {
  filterSource,
  orderSearchSource,
  type ProposalSource,
} from './agent-proposal-source.js';
import { findSubjectSearchWhere } from './agent-proposal-subject-search.js';
import { loadSuccessors } from './agent-proposal-successor.js';
import { toAgentProposalResponseDto } from './agent-proposal-response.mapper.js';
import { loadSubjectContexts } from './agent-proposal-subject-context.js';
import { toWorkshopOrderSummary } from './agent-proposal-order-summary.js';
import {
  loadOrderImpacts,
  ORDER_IMPACT_SELECT,
} from './agent-proposal-order-impact.js';
import type {
  AgentProposalListResponseDto,
  AgentProposalResponseDto,
  AgentProposalSubjectContextDto,
  AgentProposalWorkshopOrderSummaryDto,
  QueryAgentProposalsDto,
} from './dto/agent-proposal.dto.js';

/**
 * Site of a pending proposal for triage: the order's site, else the preview site.
 * `null` = tenant-wide action without any site binding; `undefined` = not resolvable.
 */
function resolveTriageSiteId(
  actionType: string,
  orderId: string | null,
  orderSiteById: ReadonlyMap<string, string>,
  preview: unknown,
): string | null | undefined {
  if (orderId) {
    return orderSiteById.get(orderId);
  }
  const previewSiteId = readExecutionSiteId(preview);
  if (previewSiteId) {
    return previewSiteId;
  }
  return isSiteBoundPendingAction(actionType) ||
    isWorkshopOrderLineAction(actionType)
    ? undefined
    : null;
}

/** Distinct workshop order ids referenced by the given proposals. */
function collectOrderIds(
  proposals: ReadonlyArray<Pick<AgentProposal, 'action_type' | 'payload_json'>>,
): string[] {
  const orderIds = new Set<string>();
  for (const proposal of proposals) {
    const orderId = resolveWorkshopOrderId(
      proposal.action_type,
      (proposal.payload_json ?? {}) as Record<string, unknown>,
    );
    if (orderId !== null) {
      orderIds.add(orderId);
    }
  }
  return [...orderIds];
}

const SCOPED_FETCH_FACTOR = 4;
const SCOPED_MAX_ROUNDS = 25;
const SCOPED_COUNT_BATCH = 500;

/** Read paths for proposals: list and detail, with lazy expiry and display context. */
@Injectable()
export class AgentProposalReadService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  /** Visibility check for decisions by a site-scoped supervisor (SALES). */
  readonly siteScope = {
    isVisible: async (
      tenantId: string,
      proposal: AgentProposal,
    ): Promise<boolean> =>
      (await this.filterToScope(tenantId, [proposal])).length > 0,
  };

  async listProposals(
    query: QueryAgentProposalsDto,
  ): Promise<AgentProposalListResponseDto> {
    const role = readSupervisorRole(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();

    const now = new Date();
    await this.prisma.agentProposal.updateMany({
      where: {
        tenant_id: tenantId,
        status: AgentProposalStatus.PENDING,
        expires_at: { lt: now },
      },
      data: {
        status: AgentProposalStatus.EXPIRED,
      },
    });

    const after = decodeProposalCursor(query.cursor);
    const limit = query.ids?.length
      ? Math.min(query.ids.length, query.limit ?? query.ids.length)
      : (query.limit ?? 50);
    const scoped = isSiteScopedSupervisor(role);
    const source = await this.proposalSource(tenantId, query);
    const { page: proposals, next_cursor } = await this.readPage(
      tenantId,
      source,
      after,
      limit,
      scoped,
    );
    // Only the first page counts: later pages belong to the same total.
    const total = query.cursor
      ? null
      : await this.countMatches(tenantId, source, scoped);

    const { summaries: workshopOrderSummaries, duplicates } =
      await this.loadWorkshopOrderContext(tenantId, proposals);
    const deciders = await loadTenantUserContacts(
      this.prisma,
      tenantId,
      proposals.map((proposal) => proposal.decided_by),
    );
    const subjectContexts = await loadSubjectContexts(
      this.prisma,
      tenantId,
      await this.siteContext.listAuthorizedSiteIds(),
      proposals,
    );
    const successors = await loadSuccessors(this.prisma, tenantId, proposals);
    return {
      data: proposals.map((proposal) => ({
        ...toAgentProposalResponseDto(
          proposal,
          workshopOrderSummaries,
          deciders,
          subjectContexts,
        ),
        approval_blocked_code: approvalBlockedCode(role, proposal.action_type),
        resubmitted_as: successors.get(proposal.id) ?? null,
        duplicates_order_line: duplicates.has(proposal.id),
      })),
      total,
      next_cursor,
    };
  }

  private async proposalSource(
    tenantId: string,
    query: QueryAgentProposalsDto,
  ): Promise<ProposalSource> {
    const [orderIds, subjectMatches] = query.q
      ? await Promise.all([
          this.findOrderIdsMatching(tenantId, query.q),
          findSubjectSearchWhere(
            this.prisma,
            tenantId,
            query.q,
            buildProposalFilterWhere({ ...query, q: undefined }),
          ),
        ])
      : [[], []];
    return orderIds.length > 0
      ? orderSearchSource(
          this.prisma,
          tenantId,
          query,
          orderIds,
          subjectMatches,
        )
      : filterSource(this.prisma, {
          tenant_id: tenantId,
          ...buildProposalFilterWhere(query, subjectMatches),
        });
  }

  private async readPage(
    tenantId: string,
    source: ProposalSource,
    after: ProposalPosition | null,
    limit: number,
    scoped: boolean,
  ): Promise<ReturnType<typeof toProposalPage>> {
    if (scoped) {
      // One row more than the page tells whether older rows exist.
      const { visible, resumeAfter } = await this.scanInScope(
        tenantId,
        source,
        after,
        Math.max(limit * SCOPED_FETCH_FACTOR, 100),
        limit + 1,
      );
      return toProposalPage(visible, limit, resumeAfter);
    }
    return toProposalPage(await source.read(after, limit + 1), limit);
  }

  /** All matches the caller may see; `null` when the bounded scan cannot tell. */
  private async countMatches(
    tenantId: string,
    source: ProposalSource,
    scoped: boolean,
  ): Promise<number | null> {
    if (!scoped) {
      return source.count();
    }
    const { visible, resumeAfter } = await this.scanInScope(
      tenantId,
      source,
      null,
      SCOPED_COUNT_BATCH,
      Number.POSITIVE_INFINITY,
    );
    return resumeAfter ? null : visible.length;
  }

  /**
   * Newest-first proposals a site-scoped supervisor may see. Reads batches
   * (keyset by position) until `wanted` rows are in scope, so rows of foreign
   * sites never hide older in-scope ones. Bounded by SCOPED_MAX_ROUNDS;
   * `resumeAfter` is set when the bound stopped the scan early.
   */
  private async scanInScope(
    tenantId: string,
    source: ProposalSource,
    after: ProposalPosition | null,
    batchSize: number,
    wanted: number,
  ): Promise<{ visible: AgentProposal[]; resumeAfter: AgentProposal | null }> {
    const visible: AgentProposal[] = [];
    let last: AgentProposal | undefined;
    for (let round = 0; round < SCOPED_MAX_ROUNDS; round += 1) {
      const batch = await source.read(last ?? after, batchSize);
      visible.push(...(await this.filterToScope(tenantId, batch)));
      if (visible.length >= wanted || batch.length < batchSize) {
        return { visible, resumeAfter: null };
      }
      last = batch[batch.length - 1];
    }
    return { visible, resumeAfter: last ?? null };
  }

  /** Keeps what a site-scoped supervisor (SALES) may see: own sites and own submissions. */
  async filterToScope(
    tenantId: string,
    proposals: AgentProposal[],
  ): Promise<AgentProposal[]> {
    const authUser = this.tenantContext.getAuthenticatedUser();
    const currentUser = await resolveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const scope = await loadProposalScope(this.prisma, {
      tenantId,
      siteIds: await this.siteContext.listAuthorizedSiteIds(),
      userIds: [authUser?.userId, currentUser?.id].filter(
        (id): id is string => typeof id === 'string',
      ),
      proposals,
    });
    return proposals.filter((proposal) => isProposalInScope(proposal, scope));
  }

  /** Orders in the caller's sites whose number, customer or plate match the search. */
  private async findOrderIdsMatching(
    tenantId: string,
    q: string,
  ): Promise<string[]> {
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    if (siteIds.length === 0) {
      return [];
    }
    const orders = await this.prisma.workshopOrder.findMany({
      where: {
        tenant_id: tenantId,
        site_id: { in: siteIds },
        OR: buildOrderSearchWhere(q),
      },
      select: { id: true },
    });
    return orders.map((order) => order.id);
  }

  async getProposalById(id: string): Promise<AgentProposalResponseDto> {
    const role = readSupervisorRole(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();

    const proposal = await this.prisma.agentProposal.findFirst({
      where: { id, tenant_id: tenantId },
    });
    if (
      !proposal ||
      (isSiteScopedSupervisor(role) &&
        (await this.filterToScope(tenantId, [proposal])).length === 0)
    ) {
      throw new NotFoundException('Proposal not found');
    }

    if (
      proposal.status === AgentProposalStatus.PENDING &&
      proposal.expires_at < new Date()
    ) {
      await expirePendingProposal(this.prisma, proposal, tenantId);
      proposal.status = AgentProposalStatus.EXPIRED;
    }

    const { summaries: workshopOrderSummaries, duplicates } =
      await this.loadWorkshopOrderContext(tenantId, [proposal]);
    const successors = await loadSuccessors(this.prisma, tenantId, [proposal]);
    return {
      resubmitted_as: successors.get(proposal.id) ?? null,
      ...(await this.toResponseWithDecider(
        tenantId,
        proposal,
        workshopOrderSummaries,
      )),
      approval_blocked_code: approvalBlockedCode(role, proposal.action_type),
      duplicates_order_line: duplicates.has(proposal.id),
    };
  }

  /**
   * Single-proposal response that also resolves the decider's name and email.
   * Lists batch that lookup in one query instead of calling this per row.
   */
  async toResponseWithDecider(
    tenantId: string,
    proposal: AgentProposal,
    workshopOrderSummaries: Map<
      string,
      AgentProposalWorkshopOrderSummaryDto
    > = new Map(),
  ): Promise<AgentProposalResponseDto> {
    const deciders = await loadTenantUserContacts(this.prisma, tenantId, [
      proposal.decided_by,
    ]);
    const subjectContexts: Map<string, AgentProposalSubjectContextDto> =
      await loadSubjectContexts(
        this.prisma,
        tenantId,
        await this.siteContext.listAuthorizedSiteIds(),
        [proposal],
      );
    return toAgentProposalResponseDto(
      proposal,
      workshopOrderSummaries,
      deciders,
      subjectContexts,
    );
  }

  /**
   * Read-only display context for workshop order proposals. Orders are
   * site-owned, so only orders in sites the caller may operate on are loaded.
   * Anything else resolves to null and the card shows plain fallbacks.
   */
  private async loadWorkshopOrderContext(
    tenantId: string,
    proposals: AgentProposal[],
  ): Promise<{
    summaries: Map<string, AgentProposalWorkshopOrderSummaryDto>;
    duplicates: Set<string>;
  }> {
    const summaries = new Map<string, AgentProposalWorkshopOrderSummaryDto>();
    const orderIds = collectOrderIds(proposals);
    if (orderIds.length === 0) {
      return { summaries, duplicates: new Set() };
    }

    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    if (siteIds.length === 0) {
      return { summaries, duplicates: new Set() };
    }

    const activeSiteId = await this.siteContext.resolveSiteId();
    const orders = await this.prisma.workshopOrder.findMany({
      where: {
        tenant_id: tenantId,
        site_id: { in: siteIds },
        id: { in: orderIds },
      },
      select: {
        id: true,
        order_number: true,
        customer_id: true,
        vehicle_id: true,
        site_id: true,
        status: true,
        purpose: true,
        site: { select: { name: true } },
        customer: {
          select: {
            type: true,
            company_name: true,
            first_name: true,
            last_name: true,
          },
        },
        vehicle: {
          select: { plate: true, year: true, make: true, model: true },
        },
        ...ORDER_IMPACT_SELECT,
      },
    });

    const impacts = await loadOrderImpacts(
      this.prisma,
      tenantId,
      orders,
      proposals,
    );
    for (const order of orders) {
      const impact = impacts.estimates.get(order.id);
      summaries.set(order.id, {
        ...toWorkshopOrderSummary(order, activeSiteId),
        ...(impact ? { estimate_impact: impact } : {}),
      });
    }
    return { summaries, duplicates: impacts.duplicates };
  }

  /**
   * Pending agent proposals the supervisor may act on, scoped to authorized sites.
   */
  async listPendingApprovalTriageCandidates(
    tenantId: string,
    siteIds: readonly string[],
  ): Promise<SupervisionTriageCandidate[]> {
    if (siteIds.length === 0) {
      return [];
    }

    const now = new Date();
    await this.prisma.agentProposal.updateMany({
      where: {
        tenant_id: tenantId,
        status: AgentProposalStatus.PENDING,
        expires_at: { lt: now },
      },
      data: { status: AgentProposalStatus.EXPIRED },
    });

    const proposals = await this.prisma.agentProposal.findMany({
      where: {
        tenant_id: tenantId,
        status: AgentProposalStatus.PENDING,
        expires_at: { gte: now },
      },
      select: {
        id: true,
        action_type: true,
        payload_json: true,
        preview_json: true,
        createdAt: true,
        expires_at: true,
      },
    });

    const orderIds = collectOrderIds(proposals);

    const orderSiteById = new Map<string, string>();
    if (orderIds.length > 0) {
      const orders = await this.prisma.workshopOrder.findMany({
        where: {
          tenant_id: tenantId,
          site_id: { in: [...siteIds] },
          id: { in: orderIds },
        },
        select: { id: true, site_id: true },
      });
      for (const order of orders) {
        if (order.site_id) {
          orderSiteById.set(order.id, order.site_id);
        }
      }
    }

    const authorizedSites = new Set(siteIds);
    const items: SupervisionTriageCandidate[] = [];

    for (const proposal of proposals) {
      const payload = (proposal.payload_json ?? {}) as Record<string, unknown>;
      const orderId = resolveWorkshopOrderId(proposal.action_type, payload);
      const siteId = resolveTriageSiteId(
        proposal.action_type,
        orderId,
        orderSiteById,
        proposal.preview_json,
      );
      if (siteId === undefined || (siteId && !authorizedSites.has(siteId))) {
        continue;
      }
      items.push({
        kind: 'PENDING_APPROVAL',
        entity_id: proposal.id,
        site_id: siteId,
        reason: 'AGENT_PROPOSAL_PENDING',
        created_at: proposal.createdAt,
        due_at: proposal.expires_at,
        record_link: '/agent/supervision',
        allowed_action: 'APPROVE_REJECT',
      });
    }

    return items;
  }

  /**
   * Workshop tasks waiting on the customer and sent estimates awaiting a KVA answer.
   */
  async listCustomerWaitingTriageCandidates(
    tenantId: string,
    siteIds: readonly string[],
  ): Promise<SupervisionTriageCandidate[]> {
    if (siteIds.length === 0) {
      return [];
    }

    const [waitingTasks, sentEstimates] = await Promise.all([
      this.prisma.workshopTask.findMany({
        where: {
          tenant_id: tenantId,
          status: WorkshopTaskStatus.WAITING_CUSTOMER,
          workshop_order: { site_id: { in: [...siteIds] } },
        },
        select: {
          id: true,
          createdAt: true,
          workshop_order_id: true,
          workshop_order: { select: { site_id: true } },
        },
      }),
      this.prisma.workshopEstimateVersion.findMany({
        where: {
          tenant_id: tenantId,
          status: WorkshopEstimateStatus.SENT,
          estimate: {
            workshop_order: { site_id: { in: [...siteIds] } },
          },
        },
        select: {
          id: true,
          sent_at: true,
          createdAt: true,
          estimate: {
            select: {
              workshop_order_id: true,
              workshop_order: { select: { site_id: true } },
            },
          },
        },
      }),
    ]);

    const records: CustomerWaitingTriageRecord[] = [
      ...waitingTasks.flatMap((task) => {
        const siteId = task.workshop_order.site_id;
        if (!siteId) {
          return [];
        }
        return [
          {
            entity_id: task.id,
            site_id: siteId,
            workshop_order_id: task.workshop_order_id,
            source: 'WORKSHOP_TASK_WAITING_CUSTOMER' as const,
            created_at: task.createdAt,
            due_at: null,
          },
        ];
      }),
      ...sentEstimates.flatMap((version) => {
        const siteId = version.estimate.workshop_order.site_id;
        if (!siteId) {
          return [];
        }
        return [
          {
            entity_id: version.id,
            site_id: siteId,
            workshop_order_id: version.estimate.workshop_order_id,
            source: 'ESTIMATE_AWAITING_CUSTOMER_RESPONSE' as const,
            created_at: version.sent_at ?? version.createdAt,
            due_at: null,
          },
        ];
      }),
    ];

    return buildCustomerWaitingTriageCandidates(records);
  }
}
