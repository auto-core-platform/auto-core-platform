import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { toViennaDayString } from '../vehicle/pickerl/pickerl-date.util.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  recordSeenTriage,
  withoutSeenTriage,
} from './agent-supervision-triage-ack.js';
import { loadTriageSubjects } from './agent-supervision-triage-subject.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { LoanerVehiclesService } from '../loaner-vehicles/loaner-vehicles.service.js';
import { WorkshopEstimateDecisionTriageService } from '../workshop/workshop-estimate-decision-triage.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { AgentProposalReadService } from '../agent-proposal/agent-proposal-read.service.js';
import { assertSupervisorAccess } from '../agent-proposal/agent-proposal.authorization.js';
import {
  InvalidSupervisionTriageCursorError,
  paginateSupervisionTriageCandidates,
  sortSupervisionTriageCandidates,
  type SupervisionTriageCandidate,
} from './agent-supervision-triage-order.js';
import type {
  AgentSupervisionTriageItemDto,
  AgentSupervisionTriageListResponseDto,
  AgentSupervisionTriageSubjectDto,
  MarkSupervisionTriageSeenDto,
  AgentSupervisionTriageSummaryResponseDto,
  QueryAgentSupervisionTriageDto,
} from './dto/agent-supervision-triage.dto.js';

@Injectable()
export class AgentSupervisionTriageService {
  constructor(
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly proposalReads: AgentProposalReadService,
    private readonly loanerVehicles: LoanerVehiclesService,
    private readonly estimateDecisions: WorkshopEstimateDecisionTriageService,
    private readonly prisma: PrismaService,
  ) {}

  /** Hides a hint for the whole team; only hints the caller can see can be marked. */
  async markSeen(dto: MarkSupervisionTriageSeenDto): Promise<void> {
    assertSupervisorAccess(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    const items =
      siteIds.length === 0
        ? []
        : await this.loadAuthorizedTriageCandidates(tenantId, siteIds);
    const item = items.find(
      (candidate) =>
        candidate.kind === dto.kind && candidate.entity_id === dto.entity_id,
    );
    // Already seen or resolved items are no longer candidates: a repeat is a 404.
    if (!item) {
      throw new NotFoundException('Triage item not found.');
    }
    await recordSeenTriage(
      this.prisma,
      tenantId,
      this.tenantContext.getAuthenticatedUser()!.userId,
      item,
    );
  }

  async listTriage(
    query: QueryAgentSupervisionTriageDto,
  ): Promise<AgentSupervisionTriageListResponseDto> {
    assertSupervisorAccess(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await this.siteContext.listAuthorizedSiteIds();
    if (siteIds.length === 0) {
      return { data: [], next_cursor: null };
    }

    const limit = query.limit ?? 20;
    const merged = await this.loadAuthorizedTriageCandidates(tenantId, siteIds);
    const sorted = sortSupervisionTriageCandidates(merged);

    let page: SupervisionTriageCandidate[];
    let next_cursor: string | null;
    try {
      const paginated = paginateSupervisionTriageCandidates(
        sorted,
        limit,
        query.cursor,
      );
      page = paginated.page;
      next_cursor = paginated.next_cursor;
    } catch (error) {
      if (error instanceof InvalidSupervisionTriageCursorError) {
        throw new BadRequestException(error.message);
      }
      throw error;
    }

    const subjects = await loadTriageSubjects(
      this.prisma,
      tenantId,
      siteIds,
      await this.siteContext.resolveSiteId(),
      page,
    );

    return {
      data: page.map((item) =>
        toTriageItemDto(item, subjects.get(item.entity_id) ?? null),
      ),
      next_cursor,
    };
  }

  /**
   * Open inbox entries of the active site (tenant-wide ones included) for the menu
   * badge and the dashboard card. Without an authorized active site both counts are 0.
   */
  async getSummary(
    now: Date = new Date(),
  ): Promise<AgentSupervisionTriageSummaryResponseDto> {
    assertSupervisorAccess(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    const activeSiteId = await this.siteContext.resolveSiteId();
    const siteIds = (await this.siteContext.listAuthorizedSiteIds()).filter(
      (id) => id === activeSiteId,
    );
    if (siteIds.length === 0) {
      return { count: 0, expires_today_count: 0 };
    }

    const items = await this.loadAuthorizedTriageCandidates(tenantId, siteIds);
    const today = toViennaDayString(now);
    return {
      count: items.length,
      // Only proposals expire; an overdue loaner has a past due date but stays open.
      expires_today_count: items.filter(
        (item) =>
          item.kind === 'PENDING_APPROVAL' &&
          item.due_at !== null &&
          toViennaDayString(item.due_at) === today,
      ).length,
    };
  }

  private async loadAuthorizedTriageCandidates(
    tenantId: string,
    siteIds: string[],
  ): Promise<SupervisionTriageCandidate[]> {
    const [overdue, customerDecisions, customerWaiting, pendingApproval] =
      await Promise.all([
        this.loanerVehicles.listOverdueTriageCandidates(tenantId, siteIds),
        this.estimateDecisions.listCustomerDecisionTriageCandidates(
          tenantId,
          siteIds,
        ),
        this.proposalReads.listCustomerWaitingTriageCandidates(
          tenantId,
          siteIds,
        ),
        this.proposalReads.listPendingApprovalTriageCandidates(
          tenantId,
          siteIds,
        ),
      ]);

    return withoutSeenTriage(this.prisma, tenantId, [
      ...overdue,
      ...customerDecisions,
      ...customerWaiting,
      ...pendingApproval,
    ]);
  }
}

function toTriageItemDto(
  item: SupervisionTriageCandidate,
  subject: AgentSupervisionTriageSubjectDto | null,
): AgentSupervisionTriageItemDto {
  return {
    kind: item.kind,
    entity_id: item.entity_id,
    site_id: item.site_id,
    reason: item.reason,
    created_at: item.created_at.toISOString(),
    due_at: item.due_at ? item.due_at.toISOString() : null,
    record_link: item.record_link,
    allowed_action: item.allowed_action,
    subject,
  };
}
