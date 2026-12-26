import { ConflictException, Inject, Injectable } from '@nestjs/common';
import {
  PartCancelStatus,
  PartsReservationStatus,
  SalesPartCancelDecision,
  type Prisma,
} from '@prisma/client';
import { AtpService } from '../../inventory/atp.service.js';
import { PrismaService } from '../../prisma/prisma.service.js';
import {} from '../purchase-lock.helpers.js';
import type {
  OnOrderPartDto,
  PartCancellationDecisionDto,
  PartCancellationEntryDto,
  PartCancellationWishDto,
} from './dto/part-cancellation.dto.js';
import { PartCancellationContext } from './part-cancellation.context.js';
import {
  CANCELLATION_LINE_SELECT,
  loadLines,
  lockLine,
  loadListCandidates,
  type CancellationLineRow,
  type CancellationScope,
} from './part-cancellation.loader.js';
import { toEntry, toOnOrderPart } from './part-cancellation.mapper.js';
import { removeOpenQuantity } from './part-cancellation.quantity.js';
import { reassignToJob } from './part-cancellation.reassign.js';
import {
  recordSalesDecision,
  writeCancellation,
} from './part-cancellation.record.js';
import {
  cancellationState,
  OPEN_ORDER_STATUSES,
  openQuantity,
  wasSent,
} from './part-cancellation.rules.js';

export const NOT_OPEN = {
  code: 'PART_CANCELLATION_NOT_OPEN',
  message: 'There is nothing to decide for this line any more.',
} as const;

/** The list of the parts department and what it decides about a part whose job is gone (AUT-4593). */
@Injectable()
export class PartCancellationService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(PartCancellationContext)
    private readonly context: PartCancellationContext,
    @Inject(AtpService) private readonly atp: AtpService,
  ) {}

  /** With `purchaseOrderId` every open line of that order, so it can be cancelled from the order page. */
  async list(purchaseOrderId?: string): Promise<PartCancellationEntryDto[]> {
    const scope = await this.context.scope();
    const lines = await loadListCandidates(this.prisma, scope, purchaseOrderId);
    const wanted = purchaseOrderId
      ? (line: CancellationLineRow) =>
          cancellationState(line) !== null ||
          line.cancellation?.cost_amount != null ||
          (wasSent(line.purchase_order) && openQuantity(line).gt(0))
      : (line: CancellationLineRow) => cancellationState(line) !== null;
    return lines.filter(wanted).map(toEntry);
  }

  /** Parts on order for the lines of a job or customer order, shown before it is cancelled. */
  async onOrder(query: {
    workshopOrderId?: string;
    salesOrderId?: string;
  }): Promise<OnOrderPartDto[]> {
    const { tenantId, siteId } = await this.context.scope();
    const forJob = query.workshopOrderId
      ? {
          parts_reservation: {
            is: {
              detached_at: null,
              status: {
                in: [
                  PartsReservationStatus.OPEN,
                  PartsReservationStatus.ORDERED,
                  PartsReservationStatus.STAGED,
                ],
              },
              workshop_task_line_item: {
                workshop_task: { workshop_order_id: query.workshopOrderId },
              },
            },
          },
        }
      : null;
    const forCustomer = query.salesOrderId
      ? { sales_order_id: query.salesOrderId, sales_cancel_decision: null }
      : null;
    const source = forJob ?? forCustomer;
    if (!source) return [];
    const lines = await this.prisma.purchaseOrderItem.findMany({
      where: {
        tenant_id: tenantId,
        purchase_order: {
          site_id: siteId,
          status: { in: OPEN_ORDER_STATUSES },
        },
        ...source,
      },
      orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      select: CANCELLATION_LINE_SELECT,
    });
    return lines.flatMap((line) => {
      const lineId =
        line.parts_reservation?.workshop_task_line_item.id ??
        line.sales_order_item_id;
      return lineId && openQuantity(line).gt(0)
        ? [toOnOrderPart(line, lineId)]
        : [];
    });
  }

  /** The advisor's "please cancel" or "does not matter", given while the job or line is still there. */
  async recordWish(dto: PartCancellationWishDto): Promise<void> {
    const scope = await this.context.scope();
    await this.prisma.$transaction(async (tx) => {
      const lines = await loadLines(tx, scope, dto.purchaseOrderItemIds);
      for (const line of lines) {
        if (line.cancellation?.status) continue;
        await writeCancellation(tx, scope.tenantId, line, {
          wish: dto.wish,
          closed_at: null,
        });
      }
    });
  }

  async decide(
    itemId: string,
    dto: PartCancellationDecisionDto,
  ): Promise<void> {
    const scope = await this.context.scope();
    await this.prisma.$transaction(async (tx) => {
      const line = await this.lockOpenLine(tx, scope, itemId);
      switch (dto.decision) {
        case 'CANCEL':
          return this.cancelDraftLine(tx, scope, line);
        case 'KEEP_STOCK':
          return this.settle(tx, scope, line, {
            status: PartCancelStatus.KEEP_STOCK,
            sales: SalesPartCancelDecision.KEEP_STOCK,
          });
        case 'RETURN':
          // Stays in the list until the goods are on their way back.
          return this.settle(tx, scope, line, {
            status: PartCancelStatus.RETURN,
            sales: SalesPartCancelDecision.RETURN_TO_VENDOR,
            stays: true,
          });
        case 'REASSIGN':
          await reassignToJob(
            tx,
            this.atp,
            scope,
            line,
            dto.workshopTaskLineItemId ?? '',
          );
          return this.settle(tx, scope, line, {
            status: PartCancelStatus.REASSIGNED,
            sales: SalesPartCancelDecision.KEEP_STOCK,
          });
      }
    });
  }

  private async settle(
    tx: Prisma.TransactionClient,
    scope: CancellationScope,
    line: CancellationLineRow,
    outcome: {
      status: PartCancelStatus;
      sales: SalesPartCancelDecision;
      stays?: boolean;
    },
  ): Promise<void> {
    await writeCancellation(tx, scope.tenantId, line, {
      status: outcome.status,
      closed_at: outcome.stays ? null : new Date(),
    });
    await recordSalesDecision(tx, scope.tenantId, line, outcome.sales);
  }

  /** A draft that was never sent is changed without a message. */
  private async cancelDraftLine(
    tx: Prisma.TransactionClient,
    scope: CancellationScope,
    line: CancellationLineRow,
  ): Promise<void> {
    if (wasSent(line.purchase_order)) {
      throw new ConflictException({
        code: 'PART_CANCELLATION_REQUEST_REQUIRED',
        message: 'The order was sent: ask the supplier to cancel it.',
      });
    }
    await recordSalesDecision(
      tx,
      scope.tenantId,
      line,
      SalesPartCancelDecision.CANCEL_ORDER,
    );
    await removeOpenQuantity(tx, scope, line);
  }

  private async lockOpenLine(
    tx: Prisma.TransactionClient,
    scope: CancellationScope,
    itemId: string,
  ): Promise<CancellationLineRow> {
    const line = await lockLine(tx, scope, itemId);
    if (cancellationState(line) !== 'OPEN') {
      throw new ConflictException(NOT_OPEN);
    }
    return line;
  }

  /** Done with a refused, returned or overtaken entry. */
  async close(itemId: string): Promise<void> {
    const scope = await this.context.scope();
    const [line] = await loadLines(this.prisma, scope, [itemId]);
    const state = cancellationState(line);
    if (state !== 'REJECTED' && state !== 'RETURN' && state !== 'ARRIVED') {
      throw new ConflictException(NOT_OPEN);
    }
    await this.prisma.purchaseLineCancellation.updateMany({
      where: { tenant_id: scope.tenantId, purchase_order_item_id: itemId },
      data: { closed_at: new Date() },
    });
  }
}
