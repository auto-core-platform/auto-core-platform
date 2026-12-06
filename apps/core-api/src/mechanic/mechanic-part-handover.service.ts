import { Injectable, UnprocessableEntityException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { LedgerService } from '../inventory/ledger.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { executeConsumeReservation } from '../parts-requisition/parts-requisition-lifecycle.helpers.js';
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

  async receiveStagedPart(
    mechanicId: string,
    taskId: string,
    lineItemId: string,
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

      // Read before executeConsumeReservation takes its row locks: two concurrent taps end in a 409
      // ("exceeds staged") from the consume guard, never in a double booking.
      const staged = await tx.partsReservation.findMany({
        where: {
          tenant_id: tenantId,
          workshop_task_line_item_id: lineItemId,
          workshop_task_line_item: { workshop_task_id: taskId },
          quantity_staged: { gt: new Prisma.Decimal(0) },
        },
        select: { id: true, quantity_staged: true },
        orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
      });
      const [first] = staged;
      if (!first) {
        throw new UnprocessableEntityException(
          'No staged parts to receive for this line.',
        );
      }
      const total = staged.reduce(
        (sum, reservation) => sum.add(reservation.quantity_staged),
        new Prisma.Decimal(0),
      );
      await executeConsumeReservation(
        tx,
        tenantId,
        siteId,
        first.id,
        { quantity: total.toNumber() },
        this.ledger,
      );
    });
  }
}
