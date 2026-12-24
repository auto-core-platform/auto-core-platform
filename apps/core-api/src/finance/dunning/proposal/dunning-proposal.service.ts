import { Injectable, NotFoundException } from '@nestjs/common';
import { InvoiceStatus, Prisma } from '@prisma/client';
import { TenantContextService } from '../../../common/services/tenant-context.service.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import {
  computeInvoiceBalance,
  invoiceBalanceSelect,
} from '../../receivables/invoice-balance.js';
import { DEFAULT_DUNNING_LEVELS } from '../dunning.constants.js';
import { viennaToday } from '../../receivables/receivables-bucket.js';
import {
  loadCustomerLabels,
  viennaMidnightUtc,
} from '../../receivables/receivables-items.js';
import { loadMemberSiteIds } from '../../receivables/member-site-ids.js';
import {
  evaluateInvoices,
  groupNotices,
  type ProposalContext,
  type ProposalInvoiceRow,
  type ProposalNotice,
} from './dunning-proposal.build.js';
import type { ProposalLevelConfig } from './dunning-proposal.rules.js';
import type {
  DunningDueSummaryDto,
  DunningProposalDto,
  DunningProposalQueryDto,
} from './dunning-proposal.dto.js';

const money = (value: Prisma.Decimal): string => value.toFixed(2);

function defaultLevelConfigs(): ProposalLevelConfig[] {
  return DEFAULT_DUNNING_LEVELS.map((entry) => ({
    level: entry.level,
    days_after_due: entry.days_after_due,
    min_amount: new Prisma.Decimal(0),
    fee_amount_private: null,
    postage_amount_private: null,
    consumer_fee_agb_confirmed: false,
  }));
}

const OPEN_CAPABLE = [InvoiceStatus.ISSUED, InvoiceStatus.FINALIZED];

@Injectable()
export class DunningProposalService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
  ) {}

  /** Read-only: computes the proposal for one legal entity on the Vienna reference day. Writes nothing. */
  async propose(
    query: DunningProposalQueryDto,
    now: Date = new Date(),
  ): Promise<DunningProposalDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const legalEntity = await this.prisma.legalEntity.findFirst({
      where: { tenant_id: tenantId, id: query.legalEntityId },
      select: { id: true },
    });
    if (!legalEntity) throw new NotFoundException();

    const today = viennaToday(now);
    const ctx = await this.loadContext(tenantId, today);
    const base = {
      referenceDay: today,
      legalEntityId: legalEntity.id,
    };
    const rows = await this.loadCandidateRows(tenantId, legalEntity.id, today);
    const { positions, missing } = evaluateInvoices(rows, ctx);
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
      this.customersWithCredit(tenantId, customerIds),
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
    const ctx = await this.loadContext(tenantId, today);
    const legalEntities = await this.prisma.legalEntity.findMany({
      where: { tenant_id: tenantId },
      select: { id: true },
    });
    const notices: ProposalNotice[] = [];
    for (const { id } of legalEntities) {
      const rows = await this.loadCandidateRows(tenantId, id, today, siteIds);
      const { positions } = evaluateInvoices(rows, ctx);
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

  private async loadContext(
    tenantId: string,
    today: string,
  ): Promise<ProposalContext> {
    const [settings, levels] = await Promise.all([
      this.prisma.financeSettings.findFirst({
        where: { tenant_id: tenantId },
        select: { dunning_b2b_flat_fee_enabled: true },
      }),
      this.prisma.dunningLevel.findMany({
        where: { tenant_id: tenantId },
        orderBy: { level: 'asc' },
      }),
    ]);
    return {
      today,
      // No saved levels yet: the defaults the settings screen would seed (nothing is written here).
      levels: levels.length > 0 ? levels : defaultLevelConfigs(),
      flatFeeEnabled: settings?.dunning_b2b_flat_fee_enabled ?? true,
    };
  }

  /** Open-capable invoices of the legal entity due before the reference day; bank follow-ups are filtered in the query. */
  private loadCandidateRows(
    tenantId: string,
    legalEntityId: string,
    today: string,
    siteIds?: readonly string[],
  ): Promise<ProposalInvoiceRow[]> {
    return this.prisma.invoice.findMany({
      where: {
        tenant_id: tenantId,
        legal_entity_id: legalEntityId,
        ...(siteIds ? { site_id: { in: [...siteIds] } } : {}),
        status: { in: OPEN_CAPABLE },
        due_date: { lt: viennaMidnightUtc(today) },
        payments: {
          none: {
            tenant_id: tenantId,
            bank_transaction: { has_open_remainder: true },
          },
        },
      },
      select: {
        id: true,
        invoice_number: true,
        customer_id: true,
        date_day: true,
        due_date: true,
        currency: true,
        customer: {
          select: {
            type: true,
            dunning_block: { select: { block_until: true } },
          },
        },
        dunning_state: {
          select: {
            current_level: true,
            blocked: true,
            block_until: true,
          },
        },
        ...invoiceBalanceSelect(tenantId),
      },
      orderBy: { id: 'asc' },
    });
  }

  /** Hint only: customers with an overpayment (negative signed balance); never offset. */
  private async customersWithCredit(
    tenantId: string,
    customerIds: readonly string[],
  ): Promise<Set<string>> {
    if (customerIds.length === 0) return new Set();
    const invoices = await this.prisma.invoice.findMany({
      where: {
        tenant_id: tenantId,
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
