import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { AuditLogAction, WorkshopOrderStatus } from '@prisma/client';
import { AuditService } from '../audit/audit.service.js';
import { SiteContextService } from '../common/services/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type { SafetyDefectAnswerDto } from './dto/safety-defect.dto.js';
import type { WorkshopOrderHandoverDto } from './dto/workshop-order-handover.dto.js';
import {
  assertBackOfficeRole,
  resolveActorUserId,
  resolveEstimateScope,
} from './workshop-estimate-scope.js';
import { requireSafetyDefectAnswer } from './workshop-safety-defect.js';

export const VEHICLE_HANDOVER_AUDIT_SOURCE = 'workshop-order-vehicle-handover';

export const WORKSHOP_ORDER_HANDOVER_NOT_COMPLETED =
  'WORKSHOP_ORDER_HANDOVER_NOT_COMPLETED';

export const WORKSHOP_ORDER_HANDOVER_REVERT_INVOICED =
  'WORKSHOP_ORDER_HANDOVER_REVERT_INVOICED';

/** An issued invoice flips the order to INVOICED; the car is usually still in the yard then (AUT-3325). */
const HANDOVER_STATUSES: WorkshopOrderStatus[] = [
  WorkshopOrderStatus.COMPLETED,
  WorkshopOrderStatus.INVOICED,
];

function notCompleted() {
  return new ConflictException({
    code: WORKSHOP_ORDER_HANDOVER_NOT_COMPLETED,
    message:
      'The vehicle can only be handed over on a completed or invoiced order.',
  });
}

function toResult(order: {
  id: string;
  vehicle_handed_over_at: Date;
  vehicle_handed_over_by: string | null;
}): WorkshopOrderHandoverDto {
  return {
    orderId: order.id,
    vehicleHandedOverAt: order.vehicle_handed_over_at.toISOString(),
    vehicleHandedOverBy: order.vehicle_handed_over_by,
  };
}

/**
 * AUT-2650: the advisor records that the customer took the car. A date field on the order, no new status,
 * and never blocked by a missing or unpaid invoice.
 */
@Injectable()
export class WorkshopOrderHandoverService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    @Inject(SiteContextService)
    private readonly siteContext: SiteContextService,
    @Inject(AuditService) private readonly audit: AuditService,
  ) {}

  /** Idempotent: a repeated call returns the first handover and writes no second audit entry. */
  async handOver(
    orderId: string,
    safetyDefectAnswer?: SafetyDefectAnswerDto,
  ): Promise<WorkshopOrderHandoverDto> {
    assertBackOfficeRole(this.tenantContext, 'Recording the vehicle handover');
    const scope = await resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });
    const actorUserId = await resolveActorUserId({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      tenantId: scope.tenantId,
    });
    return this.prisma.$transaction(async (tx) => {
      const where = {
        id: orderId,
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
      };
      const order = await tx.workshopOrder.findFirst({
        where,
        select: {
          id: true,
          status: true,
          vehicle_handed_over_at: true,
          vehicle_handed_over_by: true,
        },
      });
      if (!order) throw new NotFoundException('Workshop order not found');
      if (!HANDOVER_STATUSES.includes(order.status)) throw notCompleted();
      if (order.vehicle_handed_over_at) {
        return toResult({
          id: order.id,
          vehicle_handed_over_at: order.vehicle_handed_over_at,
          vehicle_handed_over_by: order.vehicle_handed_over_by,
        });
      }
      // AUT-3197: rolls back with the transaction when the handover does not happen.
      await requireSafetyDefectAnswer(tx, {
        tenantId: scope.tenantId,
        orderId,
        answer: safetyDefectAnswer,
        actorUserId: () => Promise.resolve(actorUserId),
      });
      const handedOverAt = new Date();
      const claimed = await tx.workshopOrder.updateMany({
        where: {
          ...where,
          status: { in: HANDOVER_STATUSES },
          vehicle_handed_over_at: null,
        },
        data: {
          vehicle_handed_over_at: handedOverAt,
          vehicle_handed_over_by: actorUserId,
        },
      });
      if (claimed.count === 0) {
        // Lost a race with a parallel handover or status change: report the current state.
        const current = await tx.workshopOrder.findFirstOrThrow({
          where,
          select: {
            id: true,
            status: true,
            vehicle_handed_over_at: true,
            vehicle_handed_over_by: true,
          },
        });
        if (!current.vehicle_handed_over_at) throw notCompleted();
        return toResult({
          id: current.id,
          vehicle_handed_over_at: current.vehicle_handed_over_at,
          vehicle_handed_over_by: current.vehicle_handed_over_by,
        });
      }
      await this.audit.recordTenantMutation(
        {
          entityType: 'WorkshopOrder',
          entityId: orderId,
          action: AuditLogAction.UPDATE,
          actorUserId,
          source: VEHICLE_HANDOVER_AUDIT_SOURCE,
          before: { vehicle_handed_over_at: null },
          after: {
            vehicle_handed_over_at: handedOverAt.toISOString(),
            vehicle_handed_over_by: actorUserId,
          },
        },
        tx,
      );
      return toResult({
        id: orderId,
        vehicle_handed_over_at: handedOverAt,
        vehicle_handed_over_by: actorUserId,
      });
    });
  }

  /**
   * AUT-3750: takes a handover back (wrong car, or the car returned for rework). Idempotent without a handover.
   * An INVOICED order keeps it.
   */
  async revert(orderId: string): Promise<void> {
    assertBackOfficeRole(this.tenantContext, 'Reverting the vehicle handover');
    const scope = await resolveEstimateScope({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      siteContext: this.siteContext,
    });
    const actorUserId = await resolveActorUserId({
      prisma: this.prisma,
      tenantContext: this.tenantContext,
      tenantId: scope.tenantId,
    });
    await this.prisma.$transaction(async (tx) => {
      const where = {
        id: orderId,
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
      };
      const order = await tx.workshopOrder.findFirst({
        where,
        select: {
          status: true,
          vehicle_handed_over_at: true,
          vehicle_handed_over_by: true,
        },
      });
      if (!order) throw new NotFoundException('Workshop order not found');
      if (!order.vehicle_handed_over_at) return;
      const invoiced = new ConflictException({
        code: WORKSHOP_ORDER_HANDOVER_REVERT_INVOICED,
        message: 'The handover of an invoiced order cannot be undone.',
      });
      if (order.status === WorkshopOrderStatus.INVOICED) throw invoiced;
      const cleared = await tx.workshopOrder.updateMany({
        where: {
          ...where,
          status: { not: WorkshopOrderStatus.INVOICED },
          vehicle_handed_over_at: order.vehicle_handed_over_at,
        },
        data: { vehicle_handed_over_at: null, vehicle_handed_over_by: null },
      });
      if (cleared.count === 0) {
        // Lost a race: fine if a parallel call already cleared it, refused if the order got invoiced.
        const current = await tx.workshopOrder.findFirstOrThrow({
          where,
          select: { status: true },
        });
        if (current.status === WorkshopOrderStatus.INVOICED) throw invoiced;
        return;
      }
      await this.audit.recordTenantMutation(
        {
          entityType: 'WorkshopOrder',
          entityId: orderId,
          action: AuditLogAction.UPDATE,
          actorUserId,
          source: VEHICLE_HANDOVER_AUDIT_SOURCE,
          before: {
            vehicle_handed_over_at: order.vehicle_handed_over_at.toISOString(),
            vehicle_handed_over_by: order.vehicle_handed_over_by,
          },
          after: {
            vehicle_handed_over_at: null,
            vehicle_handed_over_by: null,
          },
        },
        tx,
      );
    });
  }
}
