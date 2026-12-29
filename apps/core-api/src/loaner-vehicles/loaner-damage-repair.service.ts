import { Injectable, NotFoundException } from '@nestjs/common';
import { LoanerBookingStatus, LoanerVehicleStatus } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import type {
  LoanerDamageOrderDto,
  LoanerDamageRepairDto,
} from './dto/loaner-damage.dto.js';
import { getLoanerNow } from './loaner-clock.js';
import { LoanerVehiclesAuthorization } from './loaner-vehicles.authorization.js';

/** AUT-3996: the damage order and "repaired" steps of a loaner damage. */
@Injectable()
export class LoanerDamageRepairService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
    private readonly authorization: LoanerVehiclesAuthorization,
  ) {}

  /** Notes the order and cost bearer on the return's new damages and puts the car into the workshop. */
  async openDamageOrder(loanerVehicleId: string, dto: LoanerDamageOrderDto) {
    const { tenantId, siteId, vehicle } =
      await this.findVehicle(loanerVehicleId);
    const order = await this.prisma.workshopOrder.findFirst({
      where: {
        tenant_id: tenantId,
        site_id: siteId,
        id: dto.orderId,
        vehicle_id: vehicle.vehicle_id,
      },
      select: { id: true },
    });
    if (!order) {
      throw new NotFoundException(`Workshop order ${dto.orderId} not found`);
    }
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.loanerVehicleDamage.updateMany({
        where: {
          tenant_id: tenantId,
          loaner_vehicle_id: loanerVehicleId,
          booking_id: dto.bookingId,
          phase: 'RETURN',
          repaired_at: null,
        },
        data: { repair_order_id: order.id, cost_bearer: dto.costBearer },
      });
      await tx.loanerVehicle.updateMany({
        where: {
          tenant_id: tenantId,
          id: loanerVehicleId,
          status: { not: LoanerVehicleStatus.RETIRED },
        },
        data: { status: LoanerVehicleStatus.MAINTENANCE },
      });
      return { updated: result.count };
    });
  }

  async markRepaired(loanerVehicleId: string, dto: LoanerDamageRepairDto) {
    const { tenantId } = await this.findVehicle(loanerVehicleId);
    return this.prisma.$transaction(async (tx) => {
      const result = await tx.loanerVehicleDamage.updateMany({
        where: {
          tenant_id: tenantId,
          loaner_vehicle_id: loanerVehicleId,
          id: { in: dto.damageIds },
          repaired_at: null,
        },
        data: { repaired_at: getLoanerNow() },
      });
      if (dto.release) {
        const onLoan = await tx.loanerBooking.findFirst({
          where: {
            tenant_id: tenantId,
            loaner_vehicle_id: loanerVehicleId,
            status: LoanerBookingStatus.HANDED_OVER,
          },
          select: { id: true },
        });
        await tx.loanerVehicle.updateMany({
          where: {
            tenant_id: tenantId,
            id: loanerVehicleId,
            status: LoanerVehicleStatus.MAINTENANCE,
          },
          data: {
            status: onLoan
              ? LoanerVehicleStatus.ON_LOAN
              : LoanerVehicleStatus.AVAILABLE,
          },
        });
      }
      return { updated: result.count };
    });
  }

  private async findVehicle(id: string) {
    this.authorization.assertWriteAccess();
    const [tenantId, siteId] = await Promise.all([
      this.tenantContext.getTenantId(),
      this.siteContext.getSiteId(),
    ]);
    const vehicle = await this.prisma.loanerVehicle.findFirst({
      where: { tenant_id: tenantId, site_id: siteId, id },
      select: { vehicle_id: true },
    });
    if (!vehicle) {
      throw new NotFoundException(`Loaner vehicle ${id} not found`);
    }
    return { tenantId, siteId, vehicle };
  }
}
