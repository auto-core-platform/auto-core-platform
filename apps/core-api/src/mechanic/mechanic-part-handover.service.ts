import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { LedgerService } from '../inventory/ledger.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { issueStagedLineQuantity } from '../parts-requisition/parts-requisition-issue-staged.js';
import { cancelOpenPartRequest } from '../workshop/workshop-part-request-cancel.js';
import { MechanicSiteAccessService } from './mechanic-site-access.service.js';
import { assertTaskAccessibleAndNotDone } from './mechanic-task-access.js';
import {
  PART_NOT_STAGED,
  TASK_LINE_NOT_FOUND,
} from './mechanic-error-codes.js';

function notStagedError(): UnprocessableEntityException {
  return new UnprocessableEntityException({
    code: PART_NOT_STAGED,
    message: 'No staged parts to receive.',
  });
}

/**
 * AUT-2039: the mechanic confirms "parts received" for a staged part line. This books the staged
 * quantity out of the job tote (same consume path as the back-office endpoint), which lifts the
 * completion gate. The caller's task assignment is checked here; TECH has no back-office
 * `parts.reservation.consume` permission.
 */
@Injectable()
export class MechanicPartHandoverService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteAccess: MechanicSiteAccessService,
    private readonly ledger: LedgerService,
  ) {}

  /** Loads the task and checks that it is the mechanic's and still open. */
  private async withAccessibleTask(
    mechanicId: string,
    taskId: string,
    run: (
      tx: Prisma.TransactionClient,
      scope: { tenantId: string; siteId: string },
    ) => Promise<void>,
  ): Promise<void> {
    const tenantId = await this.tenantContext.getTenantId();
    await this.prisma.$transaction(async (tx) => {
      const task = await tx.workshopTask.findFirst({
        where: { id: taskId, tenant_id: tenantId },
        select: {
          id: true,
          status: true,
          mechanic_id: true,
          bay_id: true,
          workshop_order: {
            select: { mechanic_id: true, bay_id: true, site_id: true },
          },
        },
      });
      assertTaskAccessibleAndNotDone(
        task,
        taskId,
        mechanicId,
        await this.siteAccess.memberSiteIds(),
      );
      // The order's site, not the session's active site (AUT-2705, ADR-0022).
      await run(tx, { tenantId, siteId: task.workshop_order.site_id });
    });
  }

  async receiveStagedPart(
    mechanicId: string,
    taskId: string,
    lineItemId: string,
  ): Promise<void> {
    await this.withAccessibleTask(mechanicId, taskId, async (tx, scope) => {
      const line = await tx.workshopTaskLineItem.findFirst({
        where: {
          id: lineItemId,
          workshop_task_id: taskId,
          tenant_id: scope.tenantId,
        },
        select: { id: true },
      });
      if (!line) {
        throw new NotFoundException({
          code: TASK_LINE_NOT_FOUND,
          message: 'This part line does not belong to the task.',
        });
      }
      await issueStagedLineQuantity(tx, {
        ...scope,
        lineItemId,
        taskId,
        ledger: this.ledger,
        nothingStaged: notStagedError,
      });
    });
  }

  /**
   * AUT-2308: books every staged line of the task out of the job tote in one transaction ("Alle Teile erhalten").
   * Same consume path and the same task-assignment check as the per-line route; all or nothing.
   */
  async receiveAllStagedParts(
    mechanicId: string,
    taskId: string,
  ): Promise<void> {
    await this.withAccessibleTask(mechanicId, taskId, async (tx, scope) => {
      const staged = await tx.partsReservation.findMany({
        where: {
          tenant_id: scope.tenantId,
          workshop_task_line_item: { workshop_task_id: taskId },
          quantity_staged: { gt: 0 },
        },
        select: { workshop_task_line_item_id: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      const lineItemIds = [
        ...new Set(staged.map((row) => row.workshop_task_line_item_id)),
      ];
      if (lineItemIds.length === 0) {
        throw notStagedError();
      }
      for (const lineItemId of lineItemIds) {
        await issueStagedLineQuantity(tx, {
          ...scope,
          lineItemId,
          taskId,
          ledger: this.ledger,
          nothingStaged: notStagedError,
        });
      }
    });
  }

  /**
   * AUT-2506: the assigned mechanic cancels an open free-text part request of the task, so the task can be
   * completed without the parts desk fulfilling it.
   */
  async cancelPartRequest(
    mechanicId: string,
    taskId: string,
    lineItemId: string,
  ): Promise<void> {
    await this.withAccessibleTask(mechanicId, taskId, async (tx, scope) => {
      await cancelOpenPartRequest(tx, {
        ...scope,
        lineItemId,
        taskId,
        source: 'mechanic-part-request-cancel',
      });
    });
  }
}
