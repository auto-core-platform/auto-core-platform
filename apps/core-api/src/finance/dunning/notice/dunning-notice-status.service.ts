import {
  ConflictException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import {
  AuditLogAction,
  DunningSendChannel,
  Prisma,
  type DunningNotice,
} from '@prisma/client';
import { AuditService } from '../../../audit/audit.service.js';
import { TenantContextService } from '../../../common/services/tenant-context.service.js';
import { PrismaService } from '../../../prisma/prisma.service.js';
import { lockFinanceSettings } from '../../fiscal-lock.helpers.js';
import { loadMemberSiteScope } from '../../receivables/member-site-ids.js';
import type {
  DunningNoticeHistoryQueryDto,
  DunningNoticeRecordDto,
} from './dunning-notice-status.dto.js';
import { noticeStatus, toNoticeRecordDto } from './dunning-notice.mapper.js';

/** Audit source of the status changes; both need the approval permission. */
export const DUNNING_SEND_SOURCE = 'finance.dunning.notice.send';
export const DUNNING_CANCEL_SOURCE = 'finance.dunning.notice.cancel';

const HISTORY_LIMIT = 200;
/** As the approval, which may hold the same lock for that long. */
const LOCK_WAIT_OPTIONS = { maxWait: 10_000, timeout: 30_000 };

type Scope = { tx: Prisma.TransactionClient; tenantId: string };

@Injectable()
export class DunningNoticeStatusService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly audit: AuditService,
  ) {}

  async history(
    query: DunningNoticeHistoryQueryDto,
  ): Promise<DunningNoticeRecordDto[]> {
    const tenantId = await this.tenantContext.getTenantId();
    const memberScope = await loadMemberSiteScope(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    const rows = await this.prisma.dunningNotice.findMany({
      where: {
        tenant_id: tenantId,
        legal_entity_id: { in: memberScope.legalEntityIds },
        customer_id: query.customerId,
        positions: {
          every: {
            invoice: { site_id: { in: memberScope.siteIds } },
          },
          ...(query.invoiceId
            ? {
                some: { tenant_id: tenantId, invoice_id: query.invoiceId },
              }
            : {}),
        },
      },
      orderBy: [{ createdAt: 'desc' }, { notice_number: 'desc' }],
      take: HISTORY_LIMIT,
    });
    return rows.map(toNoticeRecordDto);
  }

  /** APPROVED -> SENT: from now on the invoices stand at the level of this notice. */
  markSent(
    id: string,
    channel: DunningSendChannel,
  ): Promise<DunningNoticeRecordDto> {
    return this.change(id, async (scope, notice) => {
      if (notice.sent_at) {
        throw new ConflictException({
          code: 'DUNNING_NOTICE_ALREADY_SENT',
          message: 'This dunning notice is already marked as sent.',
        });
      }
      const sent = await scope.tx.dunningNotice.update({
        where: { id: notice.id },
        data: {
          sent_at: new Date(),
          sent_channel: channel,
          sent_by_user_id: this.userId(),
        },
      });
      await this.raiseLevels(scope, notice.id);
      await this.record(scope, DUNNING_SEND_SOURCE, notice, sent, { channel });
      return sent;
    });
  }

  /** The record stays; a sent notice gives its level back to the earlier ones. */
  cancel(id: string, reason: string): Promise<DunningNoticeRecordDto> {
    return this.change(id, (scope, notice) =>
      this.cancelOne(scope, notice, reason),
    );
  }

  /**
   * Takes back a whole approval in one transaction: all of its notices or none. One that went out meanwhile
   * refuses it; already cancelled ones are left alone, so a repeated call succeeds.
   */
  async undoApproval(
    approvalId: string,
    reason: string,
  ): Promise<DunningNoticeRecordDto[]> {
    const tenantId = await this.tenantContext.getTenantId();
    const memberScope = await loadMemberSiteScope(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    return this.prisma.$transaction(async (tx) => {
      await lockFinanceSettings(tx, tenantId);
      const approval = await tx.dunningApproval.findFirst({
        where: { tenant_id: tenantId, id: approvalId },
        include: {
          notices: {
            orderBy: { notice_number: 'asc' },
            include: {
              positions: {
                select: { invoice: { select: { site_id: true } } },
              },
            },
          },
        },
      });
      if (!approval) throw new NotFoundException();
      const unauthorized = approval.notices.some(
        (notice) =>
          !memberScope.legalEntityIds.includes(notice.legal_entity_id) ||
          notice.positions.some(
            (position) =>
              !memberScope.siteIds.includes(position.invoice.site_id ?? ''),
          ),
      );
      if (unauthorized) throw new NotFoundException();
      const open = approval.notices.filter((notice) => !notice.cancelled_at);
      if (open.some((notice) => notice.sent_at)) {
        throw new ConflictException({
          code: 'DUNNING_NOTICE_ALREADY_SENT',
          message: 'A dunning notice of this approval is marked as sent.',
        });
      }
      const cancelled: DunningNoticeRecordDto[] = [];
      for (const notice of open) {
        const row = await this.cancelOne({ tx, tenantId }, notice, reason);
        cancelled.push(toNoticeRecordDto(row));
      }
      return cancelled;
    }, LOCK_WAIT_OPTIONS);
  }

  private async cancelOne(
    scope: Scope,
    notice: DunningNotice,
    reason: string,
  ): Promise<DunningNotice> {
    await this.assertNoLaterNotice(scope, notice.id);
    const cancelled = await scope.tx.dunningNotice.update({
      where: { id: notice.id },
      data: {
        cancelled_at: new Date(),
        cancel_reason: reason,
        cancelled_by_user_id: this.userId(),
      },
    });
    if (notice.sent_at) await this.lowerLevels(scope, notice.id);
    await this.record(scope, DUNNING_CANCEL_SOURCE, notice, cancelled, {
      reason,
    });
    return cancelled;
  }

  private async change(
    id: string,
    apply: (scope: Scope, notice: DunningNotice) => Promise<DunningNotice>,
  ): Promise<DunningNoticeRecordDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const memberScope = await loadMemberSiteScope(
      this.prisma,
      this.tenantContext,
      tenantId,
    );
    return this.prisma.$transaction(async (tx) => {
      // Same lock as the approval: levels cannot change under a running run.
      await lockFinanceSettings(tx, tenantId);
      const notice = await tx.dunningNotice.findFirst({
        where: {
          tenant_id: tenantId,
          id,
          legal_entity_id: { in: memberScope.legalEntityIds },
          positions: {
            every: { invoice: { site_id: { in: memberScope.siteIds } } },
          },
        },
      });
      if (!notice) throw new NotFoundException();
      if (notice.cancelled_at) {
        throw new ConflictException({
          code: 'DUNNING_NOTICE_CANCELLED',
          message: 'This dunning notice is cancelled.',
        });
      }
      return toNoticeRecordDto(await apply({ tx, tenantId }, notice));
    }, LOCK_WAIT_OPTIONS);
  }

  private positions({ tx, tenantId }: Scope, noticeId: string) {
    return tx.dunningNoticePosition.findMany({
      where: { tenant_id: tenantId, notice_id: noticeId },
      orderBy: { invoice_id: 'asc' },
      select: { invoice_id: true, level: true },
    });
  }

  /** A later level rests on this one: cancel it first, or a level would be skipped. */
  private async assertNoLaterNotice(scope: Scope, noticeId: string) {
    const { tx, tenantId } = scope;
    for (const { invoice_id, level } of await this.positions(scope, noticeId)) {
      // The level-0 reminder is optional, so nothing rests on it.
      if (level < 1) continue;
      const later = await tx.dunningNoticePosition.findFirst({
        where: {
          tenant_id: tenantId,
          invoice_id,
          level: { gt: level },
          notice: { cancelled_at: null },
        },
        select: { id: true },
      });
      if (later) {
        throw new ConflictException({
          code: 'DUNNING_NOTICE_HAS_LATER',
          message: 'Cancel the later dunning notice first.',
        });
      }
    }
  }

  /** Writes `InvoiceDunningState` only; the invoice row stays untouched. */
  private async raiseLevels(scope: Scope, noticeId: string) {
    const { tx, tenantId } = scope;
    for (const { invoice_id, level } of await this.positions(scope, noticeId)) {
      const where = { tenant_id: tenantId, invoice_id };
      const state = await tx.invoiceDunningState.findFirst({ where });
      const current_level = Math.max(state?.current_level ?? 0, level);
      await tx.invoiceDunningState.upsert({
        where: { tenant_id_invoice_id: where },
        create: { ...where, current_level },
        update: { current_level },
      });
    }
  }

  private async lowerLevels(scope: Scope, noticeId: string) {
    const { tx, tenantId } = scope;
    for (const { invoice_id } of await this.positions(scope, noticeId)) {
      const earlier = await tx.dunningNoticePosition.findMany({
        where: {
          tenant_id: tenantId,
          invoice_id,
          notice: { sent_at: { not: null }, cancelled_at: null },
        },
        select: { level: true },
      });
      await tx.invoiceDunningState.updateMany({
        where: { tenant_id: tenantId, invoice_id },
        data: {
          current_level: Math.max(0, ...earlier.map((entry) => entry.level)),
        },
      });
    }
  }

  private record(
    { tx }: Scope,
    source: string,
    before: DunningNotice,
    after: DunningNotice,
    detail: { channel: DunningSendChannel } | { reason: string },
  ) {
    return this.audit.recordTenantMutation(
      {
        entityType: 'DunningNotice',
        entityId: before.id,
        action: AuditLogAction.UPDATE,
        source,
        before: { status: noticeStatus(before), level: before.level },
        after: {
          status: noticeStatus(after),
          level: after.level,
          noticeNumber: after.notice_number,
          customerId: after.customer_id,
          ...detail,
        },
      },
      tx,
    );
  }

  private userId(): string | undefined {
    return this.tenantContext.getAuthenticatedUser()?.userId;
  }
}
