import {
  ConflictException,
  Injectable,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { DashboardRealtimeService } from '../dashboard-realtime/dashboard-realtime.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import {
  calendarDateInTimeZone,
  resolveSiteTimeZone,
} from '../sales/helpers/invoice-number.helpers.js';
import { SiteContextService } from '../site/site-context.service.js';
import { requireActiveCurrentUser } from '../site/site.authorization.js';
import type {
  TyreOutboundAssignmentStateDto,
  TyreOutboundPickableListDto,
} from './dto/tyre-outbound-assignment.dto.js';
import {
  loadOutboundAssignmentState,
  loadPickableOutboundAssignments,
} from './tyre-outbound-assignment.read.js';
import { OUTBOUND_PICKABLE_ORDER_STATUSES } from './tyre-outbound-assignment.rules.js';
import {
  assertTyreStorageRead,
  assertTyreStorageWrite,
} from './tyre-storage-access.js';
import { TyreStorageClock } from './tyre-storage.clock.js';

/**
 * AUT-2440: the service adviser names the stored set a booked wheel-change or pickup order takes out. The intent is
 * its own record (not a TyreSetEvent, not the prepared tick) so that cancelling or moving the order changes what the
 * picking list source returns on the next read without any event bookkeeping.
 */
@Injectable()
export class TyreOutboundAssignmentService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly clock: TyreStorageClock,
    private readonly realtime: DashboardRealtimeService,
  ) {}

  async getForOrder(
    workshopOrderId: string,
  ): Promise<TyreOutboundAssignmentStateDto> {
    assertTyreStorageRead(this.tenantContext);
    const scope = await this.scope();
    await this.requireOrder(scope, workshopOrderId);
    return loadOutboundAssignmentState(this.prisma, scope, workshopOrderId);
  }

  async listPickable(date?: string): Promise<TyreOutboundPickableListDto> {
    assertTyreStorageRead(this.tenantContext);
    const scope = await this.scope();
    const timeZone = await resolveSiteTimeZone(
      this.prisma,
      scope.tenantId,
      scope.siteId,
    );
    const day = date ?? calendarDateInTimeZone(this.clock.now(), timeZone);
    return {
      date: day,
      items: await loadPickableOutboundAssignments(this.prisma, scope, {
        date: day,
        timeZone,
      }),
    };
  }

  async assign(
    workshopOrderId: string,
    tyreSetId: string,
  ): Promise<TyreOutboundAssignmentStateDto> {
    assertTyreStorageWrite(this.tenantContext);
    const scope = await this.scope();
    const order = await this.requireOrder(scope, workshopOrderId);
    if (
      order.purpose !== 'CUSTOMER_REPAIR' ||
      order.scheduled_start_at === null ||
      !(OUTBOUND_PICKABLE_ORDER_STATUSES as readonly string[]).includes(
        order.status,
      )
    ) {
      throw new ConflictException({ code: 'TYRE_OUTBOUND_ORDER_NOT_BOOKED' });
    }
    const set = await this.prisma.tyreSet.findFirst({
      where: {
        id: tyreSetId,
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
      },
      select: { id: true, status: true, vehicle_id: true },
    });
    if (!set) throw new NotFoundException(`Tyre set ${tyreSetId} not found`);
    if (set.vehicle_id !== order.vehicle_id) {
      throw new UnprocessableEntityException({
        code: 'TYRE_OUTBOUND_VEHICLE_MISMATCH',
      });
    }
    if (set.status !== 'IN_STORAGE') {
      throw new ConflictException({ code: 'TYRE_SET_STATE_CHANGED' });
    }
    const user = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      scope.tenantId,
    );
    const now = this.clock.now();
    try {
      await this.prisma.$transaction(async (tx) => {
        const open = await tx.tyreSetOutboundAssignment.findFirst({
          where: {
            tenant_id: scope.tenantId,
            workshop_order_id: order.id,
            released_at: null,
          },
          select: { id: true, tyre_set_id: true },
        });
        if (open?.tyre_set_id === set.id) return;
        if (open) {
          await tx.tyreSetOutboundAssignment.update({
            where: { id: open.id },
            data: { released_at: now, released_by_user_id: user.id },
          });
        }
        await tx.tyreSetOutboundAssignment.create({
          data: {
            tenant_id: scope.tenantId,
            site_id: scope.siteId,
            vehicle_id: order.vehicle_id,
            tyre_set_id: set.id,
            workshop_order_id: order.id,
            assigned_by_user_id: user.id,
            assigned_at: now,
          },
        });
      });
    } catch (error) {
      // A concurrent assign of the same order won the open-row slot: report the state it left.
      if (!(
        error instanceof Prisma.PrismaClientKnownRequestError &&
        error.code === 'P2002'
      )) {
        throw error;
      }
    }
    this.emit(scope, set.id);
    return loadOutboundAssignmentState(this.prisma, scope, order.id);
  }

  async release(
    workshopOrderId: string,
  ): Promise<TyreOutboundAssignmentStateDto> {
    assertTyreStorageWrite(this.tenantContext);
    const scope = await this.scope();
    await this.requireOrder(scope, workshopOrderId);
    const user = await requireActiveCurrentUser(
      this.prisma,
      this.tenantContext,
      scope.tenantId,
    );
    const open = await this.prisma.tyreSetOutboundAssignment.findFirst({
      where: {
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
        workshop_order_id: workshopOrderId,
        released_at: null,
      },
      select: { id: true, tyre_set_id: true },
    });
    if (open) {
      await this.prisma.tyreSetOutboundAssignment.updateMany({
        where: { id: open.id, released_at: null },
        data: { released_at: this.clock.now(), released_by_user_id: user.id },
      });
      this.emit(scope, open.tyre_set_id);
    }
    return loadOutboundAssignmentState(this.prisma, scope, workshopOrderId);
  }

  private async scope() {
    return {
      tenantId: await this.tenantContext.getTenantId(),
      siteId: await this.siteContext.getSiteId(),
    };
  }

  private async requireOrder(
    scope: { tenantId: string; siteId: string },
    workshopOrderId: string,
  ) {
    const order = await this.prisma.workshopOrder.findFirst({
      where: {
        id: workshopOrderId,
        tenant_id: scope.tenantId,
        site_id: scope.siteId,
      },
      select: {
        id: true,
        status: true,
        purpose: true,
        vehicle_id: true,
        scheduled_start_at: true,
      },
    });
    if (!order) {
      throw new NotFoundException(
        `Workshop order ${workshopOrderId} not found`,
      );
    }
    return order;
  }

  private emit(scope: { tenantId: string; siteId: string }, tyreSetId: string) {
    this.realtime.emitEntityUpdated(scope.tenantId, {
      type: 'TYRE_SET',
      action: 'UPDATED',
      entityId: tyreSetId,
      siteId: scope.siteId,
    });
  }
}
