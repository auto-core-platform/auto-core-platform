import {
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, StockTransferStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TRANSFER_INCLUDE } from './stock-transfer-include.js';
import { attachLineBins, attachWorkshopOrders } from './stock-transfer-bins.js';
import {
  serializeStockTransfer,
  SerializedStockTransfer,
  StockTransferWithSitesAndLines,
} from './stock-transfer-serializer.js';
import { attachLineAvailability } from './stock-transfer-availability.js';
import { unreceivedQty } from './stock-transfer-outstanding.js';
import { StockTransferAccessService } from './stock-transfer-access.service.js';

@Injectable()
export class StockTransferQueryService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    private readonly accessService: StockTransferAccessService,
  ) {}

  async list(workshopOrderId?: string): Promise<SerializedStockTransfer[]> {
    const access = await this.accessService.loadCallerAccess();
    const siteIds = [...access.accessBySite.keys()];
    if (siteIds.length === 0) {
      return [];
    }

    const transfers = await this.prisma.stockTransfer.findMany({
      where: {
        tenant_id: access.tenantId,
        ...(workshopOrderId ? { workshop_order_id: workshopOrderId } : {}),
        OR: [
          { from_site_id: { in: siteIds } },
          { to_site_id: { in: siteIds } },
        ],
      },
      include: TRANSFER_INCLUDE,
      orderBy: { createdAt: 'desc' },
    });

    await attachLineBins(this.prisma, access.tenantId, transfers);
    await attachWorkshopOrders(this.prisma, access.tenantId, transfers);
    return transfers.map((transfer) =>
      serializeStockTransfer(transfer, {
        includeSourceBin: access.accessBySite.has(transfer.from_site_id),
        viewerUserId: access.userId,
      }),
    );
  }

  /**
   * Steps waiting for the caller at one site (AUT-1682; receive steps are filtered in memory): approve/reject (OWNER/ADMIN)
   * and ship and accept a return at the source site, receive at the destination site. 403 without a membership on the site.
   */
  async countOpenSteps(siteId: string): Promise<{ count: number }> {
    const access = await this.accessService.loadCallerAccess();
    if (!access.accessBySite.has(siteId)) {
      throw new ForbiddenException(
        'Counting open transfer steps requires an active membership on the site.',
      );
    }
    const sourceStatuses: StockTransferStatus[] = access.isAdmin
      ? [StockTransferStatus.REQUESTED, StockTransferStatus.APPROVED]
      : [StockTransferStatus.APPROVED];
    const [sourceSteps, inbound] = await Promise.all([
      this.prisma.stockTransfer.count({
        where: {
          tenant_id: access.tenantId,
          OR: [
            { from_site_id: siteId, status: { in: sourceStatuses } },
            // AUT-3543/AUT-3542: an announced return or a "not arrived" clarification waits for the source site.
            {
              from_site_id: siteId,
              status: StockTransferStatus.SHIPPED,
              lines: {
                some: {
                  OR: [
                    { returning_qty: { gt: 0 } },
                    { missing_qty: { gt: 0 } },
                  ],
                },
              },
            },
          ],
        },
      }),
      // A shipped transfer is a step for the destination only while something is left to receive.
      this.prisma.stockTransfer.findMany({
        where: {
          tenant_id: access.tenantId,
          to_site_id: siteId,
          status: StockTransferStatus.SHIPPED,
        },
        select: {
          lines: {
            select: {
              shipped_qty: true,
              received_qty: true,
              returned_qty: true,
              returning_qty: true,
              missing_qty: true,
              lost_qty: true,
            },
          },
        },
      }),
    ]);
    const receiveSteps = inbound.filter((transfer) =>
      transfer.lines.some((line) => unreceivedQty(line).gt(0)),
    ).length;
    return { count: sourceSteps + receiveSteps };
  }

  async detail(id: string): Promise<SerializedStockTransfer> {
    const access = await this.accessService.loadCallerAccess();
    const transfer = await this.prisma.stockTransfer.findFirst({
      where: {
        id,
        tenant_id: access.tenantId,
        OR: [
          { from_site_id: { in: [...access.accessBySite.keys()] } },
          { to_site_id: { in: [...access.accessBySite.keys()] } },
        ],
      },
      include: TRANSFER_INCLUDE,
    });

    const includeSourceBin =
      !!transfer && access.accessBySite.has(transfer.from_site_id);
    const hasAnyAccess =
      !!transfer &&
      (access.accessBySite.has(transfer.from_site_id) ||
        access.accessBySite.has(transfer.to_site_id));
    if (!transfer || !hasAnyAccess) {
      throw new NotFoundException('Stock transfer not found');
    }
    await attachLineBins(this.prisma, access.tenantId, [transfer]);
    await attachWorkshopOrders(this.prisma, access.tenantId, [transfer]);
    const serialized = serializeStockTransfer(transfer, {
      includeSourceBin,
      viewerUserId: access.userId,
    });
    await attachLineAvailability(
      this.prisma,
      access.tenantId,
      serialized,
      includeSourceBin,
    );
    return serialized;
  }

  /** Response reads resolve line bins in one extra query (AUT-909). */
  async loadTransferWithLineBins(
    tx: Prisma.TransactionClient,
    tenantId: string,
    id: string,
    siteIds: string[],
  ): Promise<StockTransferWithSitesAndLines> {
    const transfer = await this.loadTransfer(tx, tenantId, id, siteIds);
    await attachLineBins(tx, tenantId, [transfer]);
    await attachWorkshopOrders(tx, tenantId, [transfer]);
    return transfer;
  }

  loadTransfer(
    tx: Prisma.TransactionClient,
    tenantId: string,
    id: string,
    siteIds: string[],
  ): Promise<StockTransferWithSitesAndLines> {
    return tx.stockTransfer.findFirst({
      where: {
        id,
        tenant_id: tenantId,
        OR: [
          { from_site_id: { in: siteIds } },
          { to_site_id: { in: siteIds } },
        ],
      },
      include: TRANSFER_INCLUDE,
    }) as unknown as Promise<StockTransferWithSitesAndLines>;
  }
}
