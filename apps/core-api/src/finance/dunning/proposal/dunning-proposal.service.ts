import { Injectable, NotFoundException } from '@nestjs/common';
import { InvoiceStatus, Prisma } from '@prisma/client';
import { TenantContextService } from '../../../common/services/tenant-context.service.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import {
  computeInvoiceBalance,
  invoiceBalanceSelect,
} from '../../receivables/invoice-balance.js';
import { viennaToday } from '../../receivables/receivables-bucket.js';
import { loadCustomerLabels } from '../../receivables/receivables-items.js';
import {
  loadMemberSiteIds,
  loadMemberSiteScope,
} from '../../receivables/member-site-ids.js';
import {
  evaluateInvoices,
  groupNotices,
  type ProposalNotice,
} from './dunning-proposal.build.js';
import {
  loadDunningContext,
  loadCandidateRows,
  OPEN_CAPABLE,
} from './dunning-proposal.load.js';
import type {
  DunningDueSummaryDto,
  DunningProposalDto,
  DunningProposalQueryDto,
} from './dunning-proposal.dto.js';

const money = (value: Prisma.Decimal): string => value.toFixed(2);

@Injectable()
export class DunningProposalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  /**
   * Read-only: computes the proposal for one legal entity on the Vienna reference day, limited to the caller's sites
   * like the open items. Writes nothing.
   */
  async propose(
    query: DunningProposalQueryDto,
    now: Date = new Date(),
  ): Promise<DunningProposalDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const { siteIds, legalEntityIds } = await loadMemberSiteScope(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    if (!legalEntityIds.includes(query.legalEntityId)) {
      throw new NotFoundException();
    }
    const legalEntity = await this.prisma.legalEntity.findFirst({
      where: { tenant_id: tenantId, id: query.legalEntityId },
      select: { id: true, country_iso: true },
    });
    if (!legalEntity) throw new NotFoundException();

    const today = viennaToday(now);
    const ctx = await loadDunningContext(this.prisma, tenantId, today);
    const base = {
      referenceDay: today,
      legalEntityId: legalEntity.id,
    };
    const rows = await loadCandidateRows(this.prisma, {
      tenantId,
      legalEntityId: legalEntity.id,
      today,
      siteIds,
    });
    const { positions, missing } = evaluateInvoices(rows, {
      ...ctx,
      countryIso: legalEntity.country_iso,
    });
    const excludedInvoices = new Set(query.excludeInvoiceIds ?? []);
    const excludedCustomers = new Set(query.excludeCustomerIds ?? []);
    const notices = groupNotices(
      positions.filter(
        ({ customerId, position }) =>
          !excludedCustomers.has(customerId) &&
          !excludedInvoices.has(position.invoiceId),
      ),
      ctx.levels,
    );

    const customerIds = notices.map((notice) => notice.customerId);
    const [labels, credit] = await Promise.all([
      loadCustomerLabels(this.prisma, tenantId, customerIds),
      this.customersWithCredit(tenantId, siteIds, customerIds, legalEntity.id),
    ]);
    return {
      ...base,
      notices: this.sortNotices(notices, labels).map((notice) => ({
        customerId: notice.customerId,
        customerName: labels.get(notice.customerId)?.name ?? '',
        customerType: notice.customerType,
        level: notice.level,
        outstandingTotal: money(notice.outstandingTotal),
        feeTotal: money(notice.feeTotal),
        feeWithheldCount: notice.feeWithheldCount,
        hasCredit: credit.has(notice.customerId),
        positions: notice.positions.map((position) => ({
          invoiceId: position.invoiceId,
          invoiceNumber: position.invoiceNumber,
          invoiceDate: position.invoiceDay,
          dueDate: position.dueDay,
          daysOverdue: position.daysOverdue,
          level: position.level,
          outstanding: money(position.outstanding),
          fee: money(position.fee),
        })),
      })),
      paymentTermMissing: missing,
    };
  }

  /**
   * Dunning notices that are due today across all legal entities, limited to the caller's sites: the same rules as
   * the proposal, one notice per customer and legal entity. Read-only.
   */
  async due(now: Date = new Date()): Promise<DunningDueSummaryDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const siteIds = await loadMemberSiteIds(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const today = viennaToday(now);
    const ctx = await loadDunningContext(this.prisma, tenantId, today);
    const legalEntities = await this.prisma.legalEntity.findMany({
      where: { tenant_id: tenantId },
      select: { id: true, country_iso: true },
    });
    const notices: ProposalNotice[] = [];
    for (const { id, country_iso } of legalEntities) {
      const rows = await loadCandidateRows(this.prisma, {
        tenantId,
        legalEntityId: id,
        today,
        siteIds,
      });
      const { positions } = evaluateInvoices(rows, {
        ...ctx,
        countryIso: country_iso,
      });
      notices.push(...groupNotices(positions, ctx.levels));
    }
    return {
      noticeCount: notices.length,
      invoiceCount: notices.reduce(
        (sum, notice) => sum + notice.positions.length,
        0,
      ),
      outstandingTotal: money(
        notices.reduce(
          (sum, notice) => sum.plus(notice.outstandingTotal),
          new Prisma.Decimal(0),
        ),
      ),
    };
  }

  private sortNotices(
    notices: ProposalNotice[],
    labels: Map<string, { name: string }>,
  ): ProposalNotice[] {
    const name = (notice: ProposalNotice) =>
      labels.get(notice.customerId)?.name ?? '';
    return [...notices].sort(
      (a, b) =>
        b.level - a.level ||
        name(a).localeCompare(name(b)) ||
        a.customerId.localeCompare(b.customerId),
    );
  }

  /** Hint only: customers with an overpayment (negative signed balance); never offset. */
  private async customersWithCredit(
    tenantId: string,
    siteIds: readonly string[],
    customerIds: readonly string[],
    legalEntityId: string,
  ): Promise<Set<string>> {
    if (customerIds.length === 0) return new Set();
    const invoices = await this.prisma.invoice.findMany({
      where: {
        tenant_id: tenantId,
        legal_entity_id: legalEntityId,
        site_id: { in: [...siteIds] },
        customer_id: { in: [...customerIds] },
        status: { in: [...OPEN_CAPABLE, InvoiceStatus.PAID] },
      },
      select: { customer_id: true, ...invoiceBalanceSelect(tenantId) },
    });
    const credit = new Set<string>();
    for (const invoice of invoices) {
      if (computeInvoiceBalance(invoice).signedBalance.lt(0)) {
        credit.add(invoice.customer_id);
      }
    }
    return credit;
  }
}
