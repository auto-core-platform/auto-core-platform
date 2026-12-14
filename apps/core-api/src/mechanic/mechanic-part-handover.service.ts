import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { LedgerService } from '../inventory/ledger.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { issueStagedLineQuantity } from '../parts-requisition/parts-requisition-issue-staged.js';
import { cancelOpenPartRequest } from '../workshop/workshop-part-request-cancel.js';
import { assertTaskAccessibleAndNotDone } from './mechanic-task-access.js';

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
    private readonly siteContext: SiteContextService,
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
    const siteId = await this.siteContext.getSiteId();

    await this.prisma.$transaction(async (tx) => {
      const task = await tx.workshopTask.findFirst({
        where: { id: taskId, tenant_id: tenantId },
        select: {
          id: true,
          status: true,
          mechanic_id: true,
          bay_id: true,
          workshop_order: { select: { mechanic_id: true, bay_id: true } },
        },
      });
      assertTaskAccessibleAndNotDone(task, taskId, mechanicId);
      await run(tx, { tenantId, siteId });
    });
  }

  async receiveStagedPart(
    mechanicId: string,
    taskId: string,
    lineItemId: string,
  ): Promise<void> {
    await this.withAccessibleTask(mechanicId, taskId, async (tx, scope) => {
      await issueStagedLineQuantity(tx, {
        ...scope,
        lineItemId,
        taskId,
        ledger: this.ledger,
        nothingStaged: () =>
          new UnprocessableEntityException(
            'No staged parts to receive for this line.',
          ),
      });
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
