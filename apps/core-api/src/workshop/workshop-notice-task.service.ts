import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  AuditLogAction,
  VehicleNoticeStatus,
  VehicleNoticeType,
  type VehicleNotice,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { writeNoticeAudit } from '../vehicle/vehicle-notice-audit.js';
import { noticeTaskTitle } from '../vehicle/vehicle-notice-task-title.js';
import { assertWorkshopTaskWriteRole } from './workshop-task-scope.js';
import { WorkshopTaskService } from './workshop-task.service.js';

export const WORKSHOP_NOTICE_TASK_ERROR_CODES = {
  NOT_ACTION_NOTICE: 'WORKSHOP_NOTICE_TASK_NOT_ACTION_NOTICE',
  NOTICE_NOT_OPEN: 'WORKSHOP_NOTICE_TASK_NOTICE_NOT_OPEN',
  VEHICLE_MISMATCH: 'WORKSHOP_NOTICE_TASK_VEHICLE_MISMATCH',
  ALREADY_PLANNED: 'WORKSHOP_NOTICE_TASK_ALREADY_PLANNED',
} as const;

const ACTION_TYPES: VehicleNoticeType[] = [
  VehicleNoticeType.CAMPAIGN,
  VehicleNoticeType.RECALL,
];

/** Adds the quick-action campaign task of an open campaign or recall notice to a workshop order. */
@Injectable()
export class WorkshopNoticeTaskService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    private readonly tasks: WorkshopTaskService,
  ) {}

  async addTask(orderId: string, noticeId: string) {
    assertWorkshopTaskWriteRole(this.tenantContext, 'Adding a campaign task');
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const notice = await this.loadPlannableNotice(
      tenantId,
      siteId,
      orderId,
      noticeId,
    );
    await this.planNotice(tenantId, notice, orderId);
    try {
      return await this.tasks.createTask(
        orderId,
        { title: noticeTaskTitle(notice) },
        { fromRecall: true },
      );
    } catch (error) {
      await this.unplanNotice(tenantId, notice, orderId);
      throw error;
    }
  }

  /** Links the notice to the order first, so a lost race never leaves a task without its notice. */
  private planNotice(tenantId: string, notice: VehicleNotice, orderId: string) {
    return this.changePlannedOrder(tenantId, notice, null, orderId);
  }

  private async unplanNotice(
    tenantId: string,
    notice: VehicleNotice,
    orderId: string,
  ) {
    await this.changePlannedOrder(tenantId, notice, orderId, null).catch(
      () => undefined,
    );
  }

  /** Moves the planned order of an open notice from one value to another and audits it. */
  private async changePlannedOrder(
    tenantId: string,
    notice: VehicleNotice,
    from: string | null,
    to: string | null,
  ) {
    await this.prisma.$transaction(async (tx) => {
      const { count } = await tx.vehicleNotice.updateMany({
        where: {
          id: notice.id,
          tenant_id: tenantId,
          status: VehicleNoticeStatus.OPEN,
          resolved_workshop_order_id: from,
        },
        data: { resolved_workshop_order_id: to },
      });
      if (count === 0) {
        throw new ConflictException({
          code: WORKSHOP_NOTICE_TASK_ERROR_CODES.ALREADY_PLANNED,
          message: 'The notice was resolved or planned in the meantime.',
        });
      }
      await writeNoticeAudit(tx, {
        tenantId,
        noticeId: notice.id,
        action: AuditLogAction.UPDATE,
        before: { ...notice, resolved_workshop_order_id: from },
        after: { ...notice, resolved_workshop_order_id: to },
      });
    });
  }

  private async loadPlannableNotice(
    tenantId: string,
    siteId: string,
    orderId: string,
    noticeId: string,
  ) {
    const [order, notice] = await Promise.all([
      this.prisma.workshopOrder.findFirst({
        where: { id: orderId, tenant_id: tenantId, site_id: siteId },
        select: { vehicle_id: true },
      }),
      this.prisma.vehicleNotice.findFirst({
        where: { id: noticeId, tenant_id: tenantId },
      }),
    ]);
    if (!order) {
      throw new NotFoundException(`Workshop order ${orderId} not found`);
    }
    if (!notice) {
      throw new NotFoundException(`Vehicle notice ${noticeId} not found`);
    }
    if (!ACTION_TYPES.includes(notice.type)) {
      throw new UnprocessableEntityException({
        code: WORKSHOP_NOTICE_TASK_ERROR_CODES.NOT_ACTION_NOTICE,
        message: 'Only campaign and recall notices can become a task.',
      });
    }
    if (notice.status !== VehicleNoticeStatus.OPEN) {
      throw new ConflictException({
        code: WORKSHOP_NOTICE_TASK_ERROR_CODES.NOTICE_NOT_OPEN,
        message: 'The notice is already resolved.',
      });
    }
    if (notice.vehicle_id !== order.vehicle_id) {
      throw new UnprocessableEntityException({
        code: WORKSHOP_NOTICE_TASK_ERROR_CODES.VEHICLE_MISMATCH,
        message: 'The notice belongs to another vehicle.',
      });
    }
    if (notice.resolved_workshop_order_id) {
      throw new ConflictException({
        code: WORKSHOP_NOTICE_TASK_ERROR_CODES.ALREADY_PLANNED,
        message: 'A campaign task is already planned for this notice.',
      });
    }
    return notice;
  }
}
