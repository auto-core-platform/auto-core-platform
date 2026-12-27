import { Inject, Injectable, Logger } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { NotificationOutboxService } from '../notifications/notification-outbox.service.js';
import { PushNotifierService } from '../push/push-notifier.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  calendarYearInTimeZone,
  resolvePrefixYear,
} from '../sales/helpers/invoice-number.helpers.js';
import type { CallerAccess } from './stock-transfer-access.types.js';
import {
  buildStockTransferNotification,
  type StockTransferNotice,
} from './stock-transfer.notification.js';
import {
  serializeStockTransfer,
  SerializedStockTransfer,
  StockTransferWithSitesAndLines,
} from './stock-transfer-serializer.js';

const PUSHED_NOTICES: ReadonlySet<StockTransferNotice['kind']> = new Set([
  'CANCELLED',
  'DISCREPANCY',
  'RECEIVED',
]);

@Injectable()
export class StockTransferCommitService {
  private readonly logger = new Logger(StockTransferCommitService.name);

  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    private readonly realtimeService: DashboardRealtimeService,
    private readonly notificationOutbox: NotificationOutboxService,
    private readonly pushNotifier: PushNotifierService,
  ) {}

  async generateTransferNumber(tx: Prisma.TransactionClient) {
    const tenantId = await this.tenantContext.getTenantId();
    const currentYear = calendarYearInTimeZone(new Date());
    const prefix = 'TR-{YYYY}-';

    await tx.financeSettings.upsert({
      where: { tenant_id: tenantId },
      update: {},
      create: {
        tenant_id: tenantId,
        fiscal_year_start_month: 1,
        lock_date: null,
        next_invoice_number: 1,
        invoice_prefix: 'RE-{YYYY}-',
        next_sales_order_number: 1001,
        sales_order_prefix: 'SO-{YYYY}-',
        next_workshop_order_number: 1,
        workshop_order_prefix: 'WO-{YYYY}-',
        stock_transfer_prefix: prefix,
      },
    });

    const settings = await tx.financeSettings.update({
      where: { tenant_id: tenantId },
      data: {
        next_stock_transfer_number: { increment: 1 },
      },
      select: { next_stock_transfer_number: true, stock_transfer_prefix: true },
    });

    const paddedSequence = String(
      settings.next_stock_transfer_number - 1,
    ).padStart(4, '0');
    return `${resolvePrefixYear(settings.stock_transfer_prefix, currentYear)}${paddedSequence}`;
  }

  async resolveRecipients(
    tenantId: string,
    fromSiteId: string,
    toSiteId: string,
  ) {
    const memberships = await this.prisma.siteMembership.findMany({
      where: {
        tenant_id: tenantId,
        is_active: true,
        site_id: { in: [fromSiteId, toSiteId] },
        site: { is_active: true },
        tenantMember: { is_active: true },
      },
      select: {
        site_id: true,
        user: { select: { id: true, firebaseUid: true } },
      },
    });

    const byFirebaseUid = new Map<
      string,
      { firebaseUid: string; userId: string; includeSourceBin: boolean }
    >();
    for (const membership of memberships) {
      const siteId = membership.site_id;
      if (!siteId) {
        continue;
      }
      const firebaseUid = membership.user.firebaseUid;
      if (!firebaseUid) {
        continue;
      }
      const existing = byFirebaseUid.get(firebaseUid);
      const includeSourceBin = siteId === fromSiteId;
      if (existing) {
        existing.includeSourceBin =
          existing.includeSourceBin || includeSourceBin;
      } else {
        byFirebaseUid.set(firebaseUid, {
          firebaseUid,
          userId: membership.user.id,
          includeSourceBin,
        });
      }
    }
    return [...byFirebaseUid.values()];
  }

  /**
   * `notice` is read after the mutation, so a step can decide from what it loaded whether anyone is told.
   */
  async commitTransfer(
    access: CallerAccess,
    action: 'CREATED' | 'UPDATED',
    mutation: (
      tx: Prisma.TransactionClient,
    ) => Promise<StockTransferWithSitesAndLines>,
    notice?: () => StockTransferNotice | undefined,
  ): Promise<SerializedStockTransfer> {
    const { transfer, told, pushRowIds } = await this.prisma.$transaction(
      async (tx) => {
        const changed = await mutation(tx);
        const step = notice?.();
        // Same transaction as the state change: no step without its notice (AUT-1682).
        const sent = step
          ? await this.enqueueNotices(tx, access.tenantId, step, changed)
          : undefined;
        return {
          transfer: changed,
          // The live notice names the site it is for, which is not always a site of the transfer.
          told: step && sent ? { ...step, siteId: sent.siteId } : undefined,
          pushRowIds: sent?.pushRowIds ?? [],
        };
      },
    );
    if (pushRowIds.length > 0) {
      await this.pushNotifier.wakeUp(access.tenantId, pushRowIds);
    }
    await this.announce(access.tenantId, action, transfer, told);
    return serializeStockTransfer(transfer, {
      includeSourceBin: access.accessBySite.has(transfer.from_site_id),
      viewerUserId: access.userId,
    });
  }

  /** The in-app record of a step and, for the AUT-3555 steps, the push rows of its recipients. */
  private async enqueueNotices(
    tx: Prisma.TransactionClient,
    tenantId: string,
    notice: StockTransferNotice,
    transfer: StockTransferWithSitesAndLines,
  ): Promise<{ siteId: string; pushRowIds: string[] }> {
    const order =
      notice.kind === 'RECEIVED' && transfer.workshop_order_id
        ? // The advisors may work at a site the receiver has no access to.
          // site-scope-exempt: only the order the transfer already references.
          await tx.workshopOrder.findFirst({
            where: { tenant_id: tenantId, id: transfer.workshop_order_id },
            select: { id: true, site_id: true },
          })
        : null;
    const input = buildStockTransferNotification(
      tenantId,
      notice,
      transfer,
      order?.site_id ?? undefined,
    );
    await this.notificationOutbox.enqueueInTx(tx, input);
    const siteId = input.recipientKey.slice('site:'.length);
    if (!PUSHED_NOTICES.has(notice.kind)) return { siteId, pushRowIds: [] };
    const pushRowIds = await this.pushNotifier.enqueueInTx(tx, {
      tenantId,
      siteId,
      // The push of an order names it and opens it; without a site the order is not reachable.
      workshopOrderId: order?.site_id ? order.id : undefined,
      eventType: input.eventType,
      occurrenceId: input.occurrenceId,
      sourceEntityType: 'StockTransfer',
      sourceEntityId: transfer.id,
      payload: {
        transferId: transfer.id,
        transferNumber: transfer.transfer_number,
        siteId,
      },
    });
    return { siteId, pushRowIds };
  }

  /** Realtime after a commit; a failure never undoes the step. */
  async announce(
    tenantId: string,
    action: 'CREATED' | 'UPDATED',
    transfer: StockTransferWithSitesAndLines,
    notice?: StockTransferNotice & { siteId: string },
  ): Promise<void> {
    try {
      await this.emitTransferUpdated(tenantId, action, transfer, notice);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(
        `Failed to notify stock transfer ${transfer.id} in tenant ${tenantId} after commit: ${message}`,
      );
    }
  }

  async emitTransferUpdated(
    tenantId: string,
    action: 'CREATED' | 'UPDATED',
    transfer: StockTransferWithSitesAndLines,
    notice?: StockTransferNotice & { siteId: string },
  ): Promise<void> {
    const recipients = await this.resolveRecipients(
      tenantId,
      transfer.from_site_id,
      transfer.to_site_id,
    );
    await this.realtimeService.emitStockTransferUpdated(tenantId, {
      action,
      fromSiteId: transfer.from_site_id,
      toSiteId: transfer.to_site_id,
      transfer: {
        ...serializeStockTransfer(transfer, { includeSourceBin: true }),
        // Tells the web app what this update reports, which the status alone does not (AUT-3555).
        ...(notice ? { notice } : {}),
      },
      recipients,
    });
  }
}
