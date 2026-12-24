import { Inject, Injectable, NotFoundException } from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { StockTransferAccessService } from './stock-transfer-access.service.js';
import {
  buildStockTransferHistory,
  type HistoryAuditRow,
  type HistoryLedgerRow,
  type HistoryReturnRow,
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

    const [audit, ledger, returns] = await Promise.all([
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
          actor_user_id: true,
          before: true,
          after: true,
        },
      }) as Promise<HistoryAuditRow[]>,
      this.prisma.inventoryTransaction.findMany({
        where: {
          tenant_id: access.tenantId,
          stock_transfer_id: id,
          site_id: { in: [transfer.from_site_id, transfer.to_site_id] },
          type: { in: ['TRANSFER_IN', 'TRANSFER_OUT', 'ADJUSTMENT'] },
        },
        orderBy: [{ createdAt: 'asc' }, { seq: 'asc' }],
        select: {
          id: true,
          createdAt: true,
          type: true,
          site_id: true,
          quantity: true,
          created_by_user_id: true,
          note: true,
          item: { select: { sku: true, name: true } },
          location: { select: { type: true, code: true } },
        },
      }) as Promise<HistoryLedgerRow[]>,
      this.prisma.stockTransferCommand.findMany({
        where: {
          tenant_id: access.tenantId,
          transfer_id: id,
          action: 'RETURN',
        },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
        select: {
          id: true,
          createdAt: true,
          actor_user_id: true,
          history_lines: true,
        },
      }) as Promise<HistoryReturnRow[]>,
    ]);

    const userIds = new Set(
      [
        transfer.requested_by_user_id,
        transfer.approved_by_user_id,
        transfer.shipped_by_user_id,
        transfer.received_by_user_id,
        ...ledger.map((row) => row.created_by_user_id),
        ...returns.map((row) => row.actor_user_id),
      ].filter((value): value is string => Boolean(value)),
    );
    // Audit rows store the sign-in uid as actor_user_id; the transfer and ledger columns hold user ids.
    const auditUids = new Set(
      audit
        .map((row) => row.actor_user_id)
        .filter((value): value is string => Boolean(value)),
    );
    const members = await this.prisma.tenantMember.findMany({
      where: {
        tenant_id: access.tenantId,
        OR: [
          { user_id: { in: [...userIds] } },
          { user: { firebaseUid: { in: [...auditUids] } } },
        ],
      },
      select: {
        user: {
          select: {
            id: true,
            firebaseUid: true,
            firstName: true,
            lastName: true,
            employees: {
              where: { tenant_id: access.tenantId },
              select: { tenant_id: true, name: true },
            },
          },
        },
      },
    });
    const users = members.map((member) => member.user);

    return buildStockTransferHistory({
      tenantId: access.tenantId,
      includeSourceBin: access.accessBySite.has(transfer.from_site_id),
      transfer,
      audit,
      ledger,
      returns,
      usersById: new Map([
        ...users.map((user): [string, HistoryUser] => [user.id, user]),
        ...users.flatMap((user): [string, HistoryUser][] =>
          user.firebaseUid ? [[user.firebaseUid, user]] : [],
        ),
      ]),
    });
  }
}
