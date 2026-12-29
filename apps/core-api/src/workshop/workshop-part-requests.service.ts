import {
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  WorkshopLineItemType,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { AtpService } from '../inventory/atp.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  AssignWorkshopPartRequestDto,
  WorkshopPartRequestDto,
} from './dto/workshop-part-request.dto.js';
import { assertLinesNotBilled } from './workshop-billed-line.guard.js';
import { syncWorkshopEstimateOverrunAfterWrite } from './workshop-estimate-overrun-sync.js';
import { reserveNewPartLines } from './workshop-line-reservation.helpers.js';
import { orderPartPriceColumns } from './workshop-line-pricing.js';
import { OPEN_FREE_PART_LINE_WHERE } from './workshop-free-part-lines.js';
import { writePartLineAudit } from './workshop-part-line-audit.js';
import { PICK_WRITE_ORDER_STATUSES } from './workshop-pick-window.js';
import { lockReservationRows } from './workshop-task.helpers.js';
import { assertWorkshopTaskWriteRole } from './workshop-task-scope.js';
import { lockRequisitionTask } from '../parts-requisition/parts-requisition-lifecycle.locking.js';
import { proposeCoreLines } from './workshop-core-lines.js';
import {
  ASSIGNMENT_COLUMNS,
  linkedLineIds,
  recordAssignment,
  undoPartRequestAssignment,
} from './workshop-part-request-undo.js';

const DAY_MS = 24 * 60 * 60 * 1000;
/** The warehouse list keeps cancelled requests visible for this long (AUT-2506). */
const CANCELLED_WINDOW_DAYS = 7;

function cancelled(status: WorkshopPartLineExecutionStatus | null): boolean {
  return status === WorkshopPartLineExecutionStatus.CANCELLED;
}

/** The vehicle decides which article fits, so the assign dialog names it (AUT-4110). */
function requestVehicle(
  vehicle: { make: string; model: string; plate: string | null } | null,
): { vehicleName: string; plate: string | null } {
  return {
    vehicleName: [vehicle?.make, vehicle?.model].filter(Boolean).join(' '),
    plate: vehicle?.plate ?? null,
  };
}

/** Who wrote an open free-text line: only mechanic requests carry an execution status. */
function requestSource(
  status: WorkshopPartLineExecutionStatus | null,
): WorkshopPartRequestDto['source'] {
  if (cancelled(status)) return null;
  return status === null ? 'SERVICE_ADVISOR' : 'MECHANIC';
}

/**
 * Parts without a catalog article: requests of mechanics (status REQUESTED, AUT-1483) and free-text lines of the
 * service advisor (AUT-4089). Parts staff link each to a catalog article, which makes the line pickable (AUT-2048).
 */
@Injectable()
export class WorkshopPartRequestsService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly atp: AtpService,
  ) {}

  async list(
    status: 'open' | 'cancelled' = 'open',
  ): Promise<{ data: WorkshopPartRequestDto[] }> {
    assertWorkshopTaskWriteRole(this.tenantContext, 'Listing part requests');
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const rows = await this.prisma.workshopTaskLineItem.findMany({
      where: {
        tenant_id: tenantId,
        ...(status === 'cancelled'
          ? {
              type: WorkshopLineItemType.PART,
              catalog_item_id: null,
              part_execution_status: WorkshopPartLineExecutionStatus.CANCELLED,
              updatedAt: {
                gte: new Date(Date.now() - CANCELLED_WINDOW_DAYS * DAY_MS),
              },
              workshop_task: { workshop_order: { site_id: siteId } },
            }
          : {
              ...OPEN_FREE_PART_LINE_WHERE,
              workshop_task: {
                workshop_order: {
                  site_id: siteId,
                  status: { in: PICK_WRITE_ORDER_STATUSES },
                },
              },
            }),
      },
      orderBy: { createdAt: 'asc' },
      take: 200,
      select: {
        id: true,
        item_no: true,
        description: true,
        quantity: true,
        createdAt: true,
        updatedAt: true,
        part_execution_status: true,
        workshop_task: {
          select: {
            id: true,
            title: true,
            mechanic: { select: { name: true } },
            workshop_order: {
              select: {
                id: true,
                order_number: true,
                vehicle: { select: { make: true, model: true, plate: true } },
                mechanic: { select: { name: true } },
              },
            },
          },
        },
      },
    });
    return {
      data: rows.map((row) => ({
        lineItemId: row.id,
        orderId: row.workshop_task.workshop_order.id,
        orderNumber: row.workshop_task.workshop_order.order_number,
        ...requestVehicle(row.workshop_task.workshop_order.vehicle),
        taskId: row.workshop_task.id,
        taskTitle: row.workshop_task.title,
        itemNo: row.item_no,
        description: row.description,
        qty: Number(row.quantity),
        mechanicName:
          row.workshop_task.mechanic?.name ??
          row.workshop_task.workshop_order.mechanic?.name ??
          null,
        requestedAt: row.createdAt.toISOString(),
        status: cancelled(row.part_execution_status)
          ? 'CANCELLED'
          : 'REQUESTED',
        cancelledAt: cancelled(row.part_execution_status)
          ? row.updatedAt.toISOString()
          : null,
        source: requestSource(row.part_execution_status),
      })),
    };
  }

  async assign(
    lineItemId: string,
    dto: AssignWorkshopPartRequestDto,
  ): Promise<{
    id: string;
    partExecutionStatus: WorkshopPartLineExecutionStatus;
  }> {
    assertWorkshopTaskWriteRole(this.tenantContext, 'Assigning part requests');
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();

    const orderId = await this.prisma.$transaction(async (tx) => {
      const line = await tx.workshopTaskLineItem.findFirst({
        where: {
          id: lineItemId,
          tenant_id: tenantId,
          type: WorkshopLineItemType.PART,
          workshop_task: { workshop_order: { site_id: siteId } },
        },
        select: {
          ...ASSIGNMENT_COLUMNS,
          id: true,
          workshop_task_id: true,
          catalog_item_id: true,
          workshop_task: {
            select: {
              workshop_order_id: true,
              workshop_order: { select: { status: true } },
            },
          },
        },
      });
      if (!line) {
        throw new NotFoundException(`Part request ${lineItemId} was not found`);
      }
      // Lock first: an invoice issued in between must not be missed (AUT-4050).
      await lockRequisitionTask(tx, tenantId, line.workshop_task_id);
      await assertLinesNotBilled(tx, tenantId, [line.id]);
      // Free-text lines of the service advisor have no execution status (null).
      if (
        (line.part_execution_status !== null &&
          line.part_execution_status !==
            WorkshopPartLineExecutionStatus.REQUESTED) ||
        line.catalog_item_id
      ) {
        throw new UnprocessableEntityException(
          'Only open part requests can be linked to a catalog article.',
        );
      }
      if (
        !PICK_WRITE_ORDER_STATUSES.includes(
          line.workshop_task.workshop_order.status,
        )
      ) {
        throw new UnprocessableEntityException(
          'The workshop order no longer takes parts.',
        );
      }
      const catalogItem = await tx.catalogItem.findFirst({
        where: { id: dto.catalogItemId, tenant_id: tenantId },
        select: { id: true, sku: true, name: true },
      });
      if (!catalogItem) {
        throw new NotFoundException(
          `Catalog item ${dto.catalogItemId} was not found`,
        );
      }

      const coreLineIdsBefore = await linkedLineIds(tx, tenantId, line.id);
      // Conditional on the open state so two parts clerks assigning at once cannot overwrite each other.
      const claimed = await tx.workshopTaskLineItem.updateMany({
        where: {
          id: line.id,
          tenant_id: tenantId,
          OR: [
            { part_execution_status: null },
            {
              part_execution_status: WorkshopPartLineExecutionStatus.REQUESTED,
            },
          ],
          catalog_item_id: null,
        },
        data: {
          catalog_item_id: catalogItem.id,
          item_no: catalogItem.sku,
          description: catalogItem.name,
          // The mechanic's words stay on the line (AUT-2309).
          requested_text: line.requested_text ?? line.description,
          ...(await orderPartPriceColumns(
            tx,
            {
              tenantId,
              siteId,
              orderId: line.workshop_task.workshop_order_id,
              taskId: line.workshop_task_id,
            },
            catalogItem.id,
          )),
          part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
          pick_excluded: false,
        },
      });
      if (claimed.count !== 1) {
        throw new UnprocessableEntityException(
          'Only open part requests can be linked to a catalog article.',
        );
      }
      const updated = await tx.workshopTaskLineItem.findFirstOrThrow({
        where: { id: line.id, tenant_id: tenantId },
        select: {
          id: true,
          type: true,
          catalog_item_id: true,
          quantity: true,
          part_execution_status: true,
        },
      });
      await proposeCoreLines(tx, { tenantId, lineIds: [line.id] });
      await recordAssignment(tx, {
        tenantId,
        lineItemId: line.id,
        catalogItemId: catalogItem.id,
        before: line,
        coreLineIdsBefore,
      });
      await tx.workshopTask.updateMany({
        where: { id: line.workshop_task_id, tenant_id: tenantId },
        data: { line_items_version: { increment: 1 } },
      });
      // The linked line holds an OPEN ON_HAND reservation when the site has the stock (AUT-2038).
      await reserveNewPartLines(
        tx,
        this.atp,
        lockReservationRows,
        tenantId,
        siteId,
        [updated],
      );
      return line.workshop_task.workshop_order_id;
    });

    await syncWorkshopEstimateOverrunAfterWrite(
      this.prisma,
      this.siteContext,
      tenantId,
      orderId,
    );
    return {
      id: lineItemId,
      partExecutionStatus: WorkshopPartLineExecutionStatus.PENDING_PICK,
    };
  }

  /** "Rückgängig" after linking an article (AUT-4110). */
  async undoAssign(lineItemId: string): Promise<{ id: string }> {
    assertWorkshopTaskWriteRole(this.tenantContext, 'Assigning part requests');
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();
    const orderId = await this.prisma.$transaction((tx) =>
      undoPartRequestAssignment(tx, this.atp, { tenantId, siteId, lineItemId }),
    );
    await syncWorkshopEstimateOverrunAfterWrite(
      this.prisma,
      this.siteContext,
      tenantId,
      orderId,
    );
    return { id: lineItemId };
  }

  /**
   * AUT-4089: takes a free-text line of the service advisor out of picking (external part or pure cost line), or
   * back in. Billing and the order lines stay as they are. Mechanic requests are cancelled instead (AUT-2506).
   */
  async setPickExclusion(
    lineItemId: string,
    excluded: boolean,
  ): Promise<{ id: string; pickExcluded: boolean }> {
    assertWorkshopTaskWriteRole(this.tenantContext, 'Excluding part lines');
    const tenantId = await this.tenantContext.getTenantId();
    const siteId = await this.siteContext.getSiteId();

    await this.prisma.$transaction(async (tx) => {
      const line = await tx.workshopTaskLineItem.findFirst({
        where: {
          id: lineItemId,
          tenant_id: tenantId,
          type: WorkshopLineItemType.PART,
          workshop_task: { workshop_order: { site_id: siteId } },
        },
        select: { id: true, description: true, workshop_task_id: true },
      });
      if (!line) {
        throw new NotFoundException(`Part request ${lineItemId} was not found`);
      }
      const claimed = await tx.workshopTaskLineItem.updateMany({
        where: {
          id: line.id,
          tenant_id: tenantId,
          catalog_item_id: null,
          part_execution_status: null,
        },
        data: { pick_excluded: excluded },
      });
      if (claimed.count !== 1) {
        throw new UnprocessableEntityException(
          'Only free-text part lines can be excluded from picking.',
        );
      }
      await tx.workshopTask.updateMany({
        where: { id: line.workshop_task_id, tenant_id: tenantId },
        data: { line_items_version: { increment: 1 } },
      });
      await writePartLineAudit(tx, {
        tenantId,
        lineId: line.id,
        label: line.description,
        source: 'workshop.part-request.exclusion',
        before: { pick_excluded: !excluded },
        after: { pick_excluded: excluded },
      });
    });
    return { id: lineItemId, pickExcluded: excluded };
  }
}
