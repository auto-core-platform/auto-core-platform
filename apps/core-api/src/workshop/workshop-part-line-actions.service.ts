import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { WorkshopLineItemType, WorkshopOrderStatus } from '@prisma/client';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { AtpService } from '../inventory/atp.service.js';
import { InventoryValuationService } from '../inventory/inventory-valuation.service.js';
import { LedgerService } from '../inventory/ledger.service.js';
import { issueStagedLineQuantity } from '../parts-requisition/parts-requisition-issue-staged.js';
import {
  lockRequisitionLine,
  lockRequisitionTask,
} from '../parts-requisition/parts-requisition-lifecycle.locking.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { reduceIssuedLineQuantity } from './workshop-part-issued-reduce.js';
import { undoIssuedLineQuantity } from './workshop-part-issue-undo.js';
import { returnStagedLineQuantity } from './workshop-part-return-staged.js';
import type { ReduceIssuedPartLineDto } from './dto/reduce-issued-part-line.dto.js';
import type { ReturnStagedPartLineDto } from './dto/return-staged-part-line.dto.js';
import { syncWorkshopEstimateOverrunAfterWrite } from './workshop-estimate-overrun-sync.js';
import { releaseEmptyOrderTote } from './workshop-order-tote.js';
import {
  writePartLineAudit,
  writePartReturnOrderAudit,
} from './workshop-part-line-audit.js';
import { loadOpenPartLine, orderCompleted } from './workshop-part-line-open.js';
import { cancelOpenPartRequest } from './workshop-part-request-cancel.js';
import { isOrderPickableNow } from './workshop-pick-window.js';
import { assertWorkshopTaskWriteRole } from './workshop-task-scope.js';

export const WORKSHOP_PART_NOT_STAGED = 'WORKSHOP_PART_NOT_STAGED';

/**
 * Back-office actions on a part line of a workshop order (AUT-2404, AUT-2506): issue (book the staged quantity out
 * of the job tote, like the assigned mechanic's "received") and cancel an open free-text request. Picking in
 * `/workshop/pick-list` only stages; the issue is what lifts the completion gate.
 */
@Injectable()
export class WorkshopPartLineActionsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly ledger: LedgerService,
    private readonly atp: AtpService,
    private readonly valuation: InventoryValuationService,
  ) {}

  async issue(orderId: string, taskId: string, lineItemId: string) {
    assertWorkshopTaskWriteRole(this.tenantContext, 'Issuing parts');
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();

    await this.prisma.$transaction(async (tx) => {
      const line = await tx.workshopTaskLineItem.findFirst({
        where: {
          id: lineItemId,
          tenant_id: tenantId,
          type: WorkshopLineItemType.PART,
          workshop_task_id: taskId,
          workshop_task: {
            workshop_order_id: orderId,
            workshop_order: { site_id: siteId },
          },
        },
        select: { id: true, description: true, part_execution_status: true },
      });
      if (!line) {
        throw new NotFoundException(`Part line ${lineItemId} was not found`);
      }
      const total = await issueStagedLineQuantity(tx, {
        tenantId,
        siteId,
        lineItemId: line.id,
        ledger: this.ledger,
        nothingStaged: () =>
          new UnprocessableEntityException({
            code: WORKSHOP_PART_NOT_STAGED,
            message: 'No staged parts to issue for this line.',
          }),
      });
      await writePartLineAudit(tx, {
        tenantId,
        lineId: line.id,
        label: line.description,
        source: 'workshop-part-issue',
        before: {
          part_execution_status: line.part_execution_status,
          quantity_staged: total.toNumber(),
        },
        after: { part_execution_status: 'CONSUMED' },
      });
    });
  }

  /** Takes back the latest issue (Rückgängig, AUT-2708). The audit row carries ids and numbers only. */
  async undoIssue(
    orderId: string,
    taskId: string,
    lineItemId: string,
    returnLocationId?: string,
  ) {
    assertWorkshopTaskWriteRole(this.tenantContext, 'Undoing a part issue');
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();

    await this.prisma.$transaction(async (tx) => {
      // Lock before reading: the order must not be finished or invoiced in between.
      await lockRequisitionTask(tx, tenantId, taskId);
      const line = await loadOpenPartLine(
        tx,
        { tenantId, siteId, orderId, taskId, lineItemId },
        orderCompleted('WORKSHOP_PART_UNDO_ORDER_COMPLETED'),
      );
      const undone = await undoIssuedLineQuantity(tx, {
        tenantId,
        siteId,
        lineItemId: line.id,
        taskId,
        orderId,
        ledger: this.ledger,
        valuation: this.valuation,
        returnLocationId,
      });
      const quantity = undone.total.toNumber();
      await writePartLineAudit(tx, {
        tenantId,
        lineId: line.id,
        label: line.id,
        source: 'workshop-part-issue-undo',
        before: { part_execution_status: line.part_execution_status },
        after: {
          part_execution_status: undone.lineStatus,
          ...(undone.returnedTo
            ? { returned: quantity, return_location_id: undone.returnedTo }
            : { quantity_staged: quantity }),
        },
      });
    });
  }

  async returnStaged(
    orderId: string,
    taskId: string,
    lineItemId: string,
    dto: ReturnStagedPartLineDto,
  ) {
    assertWorkshopTaskWriteRole(this.tenantContext, 'Returning staged parts');
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();

    return this.prisma.$transaction(async (tx) => {
      // Lock before reading: a concurrent return must not see the old line quantity (task, then line).
      await lockRequisitionTask(tx, tenantId, taskId);
      await lockRequisitionLine(tx, tenantId, lineItemId);
      const line = await loadOpenPartLine(
        tx,
        { tenantId, siteId, orderId, taskId, lineItemId },
        orderCompleted('WORKSHOP_PART_RETURN_ORDER_COMPLETED'),
      );
      const order = line.workshop_task.workshop_order;
      const isPlanned = order.status === WorkshopOrderStatus.SCHEDULED;
      const appointmentMoved =
        isPlanned && !(await isOrderPickableNow(tx, tenantId, siteId, order));

      const result = await returnStagedLineQuantity(tx, {
        keepDemand: appointmentMoved ? { atp: this.atp } : undefined,
        tenantId,
        siteId,
        taskId,
        lineItemId: line.id,
        catalogItemId: line.catalog_item_id,
        stagingLocationId: order.staging_location_id,
        lineQuantity: line.quantity,
        lineStatus: line.part_execution_status,
        returnLocationId: dto.returnLocationId,
        quantity: dto.quantity,
        stillNeeded: dto.stillNeeded,
        ledger: this.ledger,
      });
      await releaseEmptyOrderTote(tx, tenantId, orderId);

      await writePartLineAudit(tx, {
        tenantId,
        lineId: line.id,
        label: line.description,
        source: 'workshop-part-return-staged',
        before: {
          part_execution_status: line.part_execution_status,
          quantity: line.quantity.toNumber(),
        },
        after: {
          quantity: result.lineQuantity.toNumber(),
          still_needed: dto.stillNeeded,
          returned: result.returned.toNumber(),
          remaining_staged: result.remainingStaged.toNumber(),
          return_location_id: dto.returnLocationId,
        },
      });

      await writePartReturnOrderAudit(tx, {
        tenantId,
        orderId,
        lineId: line.id,
        source: 'workshop-part-return-staged',
        quantityBefore: line.quantity.toNumber(),
        quantityAfter: result.lineQuantity.toNumber(),
        returned: result.returned.toNumber(),
        stillNeeded: dto.stillNeeded,
      });

      return {
        id: line.id,
        returned: result.returned.toNumber(),
        remainingStaged: result.remainingStaged.toNumber(),
      };
    });
  }

  /** Lowers a line below its issued quantity and returns the difference to a bin (AUT-4827). */
  async reduceIssued(
    orderId: string,
    taskId: string,
    lineItemId: string,
    dto: ReduceIssuedPartLineDto,
  ) {
    assertWorkshopTaskWriteRole(this.tenantContext, 'Returning issued parts');
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const result = await this.prisma.$transaction((tx) =>
      reduceIssuedLineQuantity(tx, {
        tenantId,
        siteId,
        orderId,
        taskId,
        lineItemId,
        dto,
        ledger: this.ledger,
        valuation: this.valuation,
        atp: this.atp,
      }),
    );
    await syncWorkshopEstimateOverrunAfterWrite(
      this.prisma,
      this.siteContext,
      tenantId,
      orderId,
    );
    return result;
  }

  async cancelRequest(lineItemId: string): Promise<void> {
    assertWorkshopTaskWriteRole(this.tenantContext, 'Cancelling part requests');
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    await this.prisma.$transaction((tx) =>
      cancelOpenPartRequest(tx, {
        tenantId,
        siteId,
        lineItemId,
        source: 'workshop-part-request-cancel',
      }),
    );
  }
}
