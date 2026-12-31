import {
  ForbiddenException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditLogAction, Prisma } from '@prisma/client';
import { AuditService } from '../../../audit/audit.service.js';
import { TenantContextService } from '../../../common/services/tenant-context.service.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { requireActiveCurrentUser } from '../../../site/site.authorization.js';
import { endOfMonth, startOfMonth } from './not-exported-months.js';
import { loadExportedDocuments } from '../accounting-export-exported-documents.js';
import {
  assertValidExportDateRange,
  parseIsoDateOnly,
  resolveFiscalYearStartMonth,
} from '../accounting-export-period.js';
import { assertCompleteAccountingExportScope } from '../accounting-export-scope.js';
import type { NotExportedItem, NotExportedKind } from './not-exported-kinds.js';
import type { NotExportedScope } from './not-exported-scope.js';
import { loadBankCreditItems } from './not-exported-bank.loader.js';
import { loadBankCredits } from './not-exported-bank-credits.js';
import {
  buildControlSums,
  type ControlSum,
} from './not-exported-control-sums.js';
import {
  buildNotExportedRows,
  withoutExported,
  type ManualBookingMark,
  type NotExportedRow,
} from './not-exported-summary.js';
import { loadUnsupportedDocumentItems } from './not-exported-documents.loader.js';
import { loadSupplierPaymentItems } from './not-exported-payments.loader.js';
import { loadCustomerCreditItems } from './not-exported-customer-credit.loader.js';
import { loadStockItems } from './not-exported-stock.loader.js';
import { loadInternalWorkItems } from './not-exported-internal-work.loader.js';

const LOADERS = [
  loadStockItems,
  loadSupplierPaymentItems,
  loadCustomerCreditItems,
  loadInternalWorkItems,
  loadUnsupportedDocumentItems,
  loadBankCreditItems,
];

const ENTITY_TYPE = 'AccountingManualBooking';

export type MarkTarget = {
  legalEntityId: string;
  month: string;
  kind: NotExportedKind;
};

@Injectable()
export class AccountingExportNotExportedService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
  ) {}

  /** Every month the period touches, whole: the marks are per month. */
  async getSummary(query: {
    legalEntityId: string;
    dateFrom: string;
    dateTo: string;
  }): Promise<NotExportedRow[]> {
    const { legalEntityId } = query;
    const { tenantId, userId, dateFrom, dateTo } =
      await this.wholeMonths(query);
    const [items, marks] = await Promise.all([
      this.loadItems(tenantId, userId, legalEntityId, dateFrom, dateTo),
      this.loadMarks(tenantId, legalEntityId, dateFrom, dateTo),
    ]);
    return buildNotExportedRows(items, marks);
  }

  /** Every item of every month the period touches, loaded once. */
  async getList(query: {
    legalEntityId: string;
    dateFrom: string;
    dateTo: string;
  }): Promise<NotExportedItem[]> {
    const { tenantId, userId, dateFrom, dateTo } =
      await this.wholeMonths(query);
    const items = await this.loadItems(
      tenantId,
      userId,
      query.legalEntityId,
      dateFrom,
      dateTo,
    );
    return items.sort((a, b) => a.date.localeCompare(b.date));
  }

  /** Per bank account and month: what the bank received against what is booked or listed. */
  async getControlSums(query: {
    legalEntityId: string;
    dateFrom: string;
    dateTo: string;
  }): Promise<ControlSum[]> {
    const { tenantId, userId, dateFrom, dateTo } =
      await this.wholeMonths(query);
    const scope = await this.scopeOf(
      tenantId,
      query.legalEntityId,
      dateFrom,
      dateTo,
    );
    const credits = await loadBankCredits(scope.scope);
    // The totals include every site's payments, so they need every one of those sites.
    await this.assertSites(
      tenantId,
      userId,
      scope.sites,
      credits.flatMap((credit) => credit.siteIds),
    );
    return buildControlSums(credits);
  }

  async getItems(target: MarkTarget): Promise<NotExportedItem[]> {
    const { tenantId, userId } = await this.authorize(target.legalEntityId);
    const first = parseIsoDateOnly(`${target.month}-01`);
    const items = await this.loadItems(
      tenantId,
      userId,
      target.legalEntityId,
      first,
      endOfMonth(first),
    );
    return items
      .filter((item) => item.kind === target.kind)
      .sort((a, b) => a.date.localeCompare(b.date));
  }

  /** The first mark stays: it names who decided and when. */
  async mark(target: MarkTarget): Promise<void> {
    const { tenantId, userId } = await this.authorize(target.legalEntityId);
    await this.assertMarkScope(tenantId, userId, target);
    try {
      await this.prisma.$transaction(async (tx) => {
        const mark = await tx.accountingManualBooking.create({
          data: {
            tenant_id: tenantId,
            legal_entity_id: target.legalEntityId,
            month: parseIsoDateOnly(`${target.month}-01`),
            kind: target.kind,
            marked_by_user_id: userId,
          },
        });
        await this.audit.recordTenantMutation(
          {
            entityType: ENTITY_TYPE,
            entityId: mark.id,
            action: AuditLogAction.CREATE,
            before: null,
            after: { month: target.month, kind: target.kind },
          },
          tx,
        );
      });
    } catch (error) {
      if (
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      ) {
        return;
      }
      throw error;
    }
  }

  async unmark(target: MarkTarget): Promise<void> {
    const { tenantId, userId } = await this.authorize(target.legalEntityId);
    await this.assertMarkScope(tenantId, userId, target);
    await this.prisma.$transaction(async (tx) => {
      const mark = await tx.accountingManualBooking.findFirst({
        where: {
          tenant_id: tenantId,
          legal_entity_id: target.legalEntityId,
          month: parseIsoDateOnly(`${target.month}-01`),
          kind: target.kind,
        },
        select: { id: true },
      });
      if (!mark) return;
      await tx.accountingManualBooking.deleteMany({
        where: { id: mark.id, tenant_id: tenantId },
      });
      await this.audit.recordTenantMutation(
        {
          entityType: ENTITY_TYPE,
          entityId: mark.id,
          action: AuditLogAction.DELETE,
          before: { month: target.month, kind: target.kind },
          after: null,
        },
        tx,
      );
    });
  }

  /**
   * Requires complete access to the contributing sites of `target.month`, or to all active sites
   * of `target.legalEntityId` when the month has no items yet (S24).
   */
  private async assertMarkScope(
    tenantId: string,
    userId: string,
    target: MarkTarget,
  ): Promise<void> {
    const first = parseIsoDateOnly(`${target.month}-01`);
    const items = await this.loadItems(
      tenantId,
      userId,
      target.legalEntityId,
      first,
      endOfMonth(first),
    );
    if (items.length === 0) {
      const activeSites = await this.prisma.site.findMany({
        where: {
          tenant_id: tenantId,
          legal_entity_id: target.legalEntityId,
          is_active: true,
        },
        select: { id: true, code: true, name: true, is_active: true },
      });
      await assertCompleteAccountingExportScope(
        this.prisma,
        tenantId,
        userId,
        activeSites.map((site) => ({
          id: site.id,
          code: site.code,
          name: site.name,
          isActive: site.is_active,
        })),
      );
    }
  }

  private async authorize(legalEntityId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const user = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const entity = await this.prisma.legalEntity.findFirst({
      where: { id: legalEntityId, tenant_id: tenantId },
      select: { id: true },
    });
    if (!entity) {
      throw new NotFoundException('Legal entity not found');
    }
    return { tenantId, userId: user.id };
  }

  private async assertRange(
    tenantId: string,
    query: { legalEntityId: string; dateFrom: string; dateTo: string },
  ): Promise<void> {
    const [profile, settings] = await Promise.all([
      this.prisma.legalEntityAccountingProfile.findFirst({
        where: { tenant_id: tenantId, legal_entity_id: query.legalEntityId },
        select: { fiscal_year_start_month: true },
      }),
      this.prisma.financeSettings.findFirst({
        where: { tenant_id: tenantId },
        select: { fiscal_year_start_month: true },
      }),
    ]);
    assertValidExportDateRange(
      query.dateFrom,
      query.dateTo,
      resolveFiscalYearStartMonth(
        profile?.fiscal_year_start_month,
        settings?.fiscal_year_start_month,
      ),
    );
  }

  private async wholeMonths(query: {
    legalEntityId: string;
    dateFrom: string;
    dateTo: string;
  }) {
    const user = await this.authorize(query.legalEntityId);
    await this.assertRange(user.tenantId, query);
    return {
      ...user,
      dateFrom: startOfMonth(parseIsoDateOnly(query.dateFrom)),
      dateTo: endOfMonth(parseIsoDateOnly(query.dateTo)),
    };
  }

  private async scopeOf(
    tenantId: string,
    legalEntityId: string,
    dateFrom: Date,
    dateTo: Date,
  ) {
    const sites = await this.prisma.site.findMany({
      where: { tenant_id: tenantId, legal_entity_id: legalEntityId },
      select: { id: true, code: true, name: true, is_active: true },
    });
    const scope: NotExportedScope = {
      prisma: this.prisma,
      tenantId,
      legalEntityId,
      siteIds: sites.map((site) => site.id),
      dateFrom,
      dateTo,
    };
    return { scope, sites };
  }

  /**
   * Same site rule as the export: a list that silently left out a site would claim "nothing missing".
   */
  private async loadItems(
    tenantId: string,
    userId: string,
    legalEntityId: string,
    dateFrom: Date,
    dateTo: Date,
  ): Promise<NotExportedItem[]> {
    const { scope, sites } = await this.scopeOf(
      tenantId,
      legalEntityId,
      dateFrom,
      dateTo,
    );
    const [loaded, exported] = await Promise.all([
      Promise.all(LOADERS.map((load) => load(scope))),
      loadExportedDocuments(
        this.prisma,
        tenantId,
        legalEntityId,
        dateFrom,
        dateTo,
      ),
    ]);
    // Kind in front; a down payment's key also ends with its receipt day.
    const exportedIds = new Set(
      [...exported.keys()].map((key) =>
        key.slice(key.indexOf(':') + 1).replace(/:\d{4}-\d{2}-\d{2}$/, ''),
      ),
    );
    const items = withoutExported(loaded.flat(), exportedIds);
    await this.assertSites(
      tenantId,
      userId,
      sites,
      items.map((item) => item.siteId),
    );
    return items;
  }

  private async assertSites(
    tenantId: string,
    userId: string,
    sites: { id: string; code: string; name: string; is_active: boolean }[],
    usedSiteIds: (string | null)[],
  ): Promise<void> {
    const used = new Set(usedSiteIds);
    const contributing = sites.filter((site) => used.has(site.id));
    if (contributing.length !== [...used].filter(Boolean).length) {
      throw new ForbiddenException({
        code: 'EXPORT_SCOPE_INCOMPLETE',
        message: 'Export scope is incomplete for the current user.',
      });
    }
    await assertCompleteAccountingExportScope(
      this.prisma,
      tenantId,
      userId,
      contributing.map((site) => ({
        id: site.id,
        code: site.code,
        name: site.name,
        isActive: site.is_active,
      })),
    );
  }

  private async loadMarks(
    tenantId: string,
    legalEntityId: string,
    dateFrom: Date,
    dateTo: Date,
  ): Promise<ManualBookingMark[]> {
    const marks = await this.prisma.accountingManualBooking.findMany({
      where: {
        tenant_id: tenantId,
        legal_entity_id: legalEntityId,
        month: { gte: dateFrom, lte: dateTo },
      },
      select: {
        month: true,
        kind: true,
        marked_at: true,
        marked_by: {
          select: { firstName: true, lastName: true, email: true },
        },
      },
    });
    return marks.map((mark) => ({
      month: mark.month.toISOString().slice(0, 7),
      kind: mark.kind as NotExportedKind,
      markedByName: userName(mark.marked_by),
      markedAt: mark.marked_at.toISOString(),
    }));
  }
}

function userName(
  user: {
    firstName: string | null;
    lastName: string | null;
    email: string;
  } | null,
): string | null {
  if (!user) return null;
  return (
    [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email
  );
}
