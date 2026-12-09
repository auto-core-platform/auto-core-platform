import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { StockTransferAccessService } from './stock-transfer-access.service.js';
import {
  buildStockTransferHistory,
  type HistoryAuditRow,
  type HistoryLedgerRow,
  type HistoryUser,
  type StockTransferHistoryEvent,
} from './stock-transfer-history.mapper.js';

@Injectable()
export class StockTransferHistoryService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    private readonly accessService: StockTransferAccessService,
  ) {}

  async history(id: string): Promise<StockTransferHistoryEvent[]> {
    const access = await this.accessService.loadCallerAccess();
    const siteIds = [...access.accessBySite.keys()];
    const transfer = await this.prisma.stockTransfer.findFirst({
      where: {
        id,
        tenant_id: access.tenantId,
        OR: [
          { from_site_id: { in: siteIds } },
          { to_site_id: { in: siteIds } },
        ],
      },
    });
    if (!transfer) {
      throw new NotFoundException('Stock transfer not found');
    }

    const [audit, ledger] = await Promise.all([
      this.prisma.auditLog.findMany({
        where: {
          tenant_id: access.tenantId,
          entity_type: 'StockTransfer',
          entity_id: id,
          action: 'UPDATE',
        },
        orderBy: [{ occurred_at: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          occurred_at: true,
          actor_email: true,
          before: true,
          after: true,
        },
      }) as Promise<HistoryAuditRow[]>,
      this.prisma.inventoryTransaction.findMany({
        where: {
          tenant_id: access.tenantId,
          stock_transfer_id: id,
          site_id: { in: [transfer.from_site_id, transfer.to_site_id] },
          type: { in: ['TRANSFER_IN', 'TRANSFER_OUT'] },
        },
        orderBy: [{ createdAt: 'asc' }, { seq: 'asc' }],
        select: {
          id: true,
          createdAt: true,
          type: true,
          site_id: true,
          quantity: true,
          created_by_user_id: true,
          item: { select: { sku: true, name: true } },
          location: { select: { type: true } },
        },
      }) as Promise<HistoryLedgerRow[]>,
    ]);

    const userIds = new Set(
      [
        transfer.requested_by_user_id,
        transfer.approved_by_user_id,
        transfer.shipped_by_user_id,
        transfer.received_by_user_id,
        ...ledger.map((row) => row.created_by_user_id),
      ].filter((value): value is string => Boolean(value)),
    );
    const emails = new Set(
      audit
        .map((row) => row.actor_email?.toLowerCase())
        .filter((value): value is string => Boolean(value)),
    );
    const members = await this.prisma.tenantMember.findMany({
      where: {
        tenant_id: access.tenantId,
        user: {
          OR: [
            { id: { in: [...userIds] } },
            { email: { in: [...emails], mode: 'insensitive' } },
          ],
        },
      },
      select: {
        user: {
          select: { id: true, email: true, firstName: true, lastName: true },
        },
      },
    });
    const users: HistoryUser[] = members.map((member) => member.user);

    return buildStockTransferHistory({
      transfer,
      audit,
      ledger,
      usersById: new Map(users.map((user) => [user.id, user])),
      usersByEmail: new Map(
        users.map((user) => [user.email.toLowerCase(), user]),
      ),
    });
  }
}
