import { Injectable, NotFoundException } from '@nestjs/common';
import {
  WorkshopLineItemType,
  WorkshopOrderStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import type {
  MechanicVehicleFileDto,
  MechanicVehicleVisitDto,
} from './dto/mechanic-vehicle-file.dto.js';
import { MechanicSiteAccessService } from './mechanic-site-access.service.js';
import {
  assertOrderNotCancelled,
  assertTaskAccessible,
} from './mechanic-task-access.js';

const MAX_VISITS = 5;
/** The visit date is not a column to sort by, so a wider window is read and sorted here. */
const VISIT_WINDOW = 30;

type VisitOrder = {
  id: string;
  createdAt: Date;
  scheduled_start_at: Date | null;
  odometer: number | null;
  tasks: { title: string; line_items: { description: string }[] }[];
};

export function toVehicleVisit(order: VisitOrder): MechanicVehicleVisitDto {
  const work = order.tasks.flatMap((task) => [
    task.title,
    ...task.line_items.map((line) => line.description),
  ]);
  return {
    orderId: order.id,
    date: order.scheduled_start_at ?? order.createdAt,
    odometer: order.odometer,
    work: [...new Set(work)],
  };
}

@Injectable()
export class MechanicVehicleFileService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly tenantContext: TenantContextService,
    private readonly siteAccess: MechanicSiteAccessService,
  ) {}

  /**
   * Reachable only through an own task (same guard as the task page). Earlier visits are limited
   * to the tenant and the mechanic's member sites; the columns are selected one by one, so prices
   * and contact data never leave the database.
   */
  async getVehicleFile(
    mechanicId: string,
    taskId: string,
  ): Promise<MechanicVehicleFileDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const memberSiteIds = await this.siteAccess.memberSiteIds();
    const task = await this.prisma.workshopTask.findFirst({
      where: { id: taskId, tenant_id: tenantId },
      select: {
        id: true,
        mechanic_id: true,
        bay_id: true,
        workshop_order: {
          select: {
            id: true,
            vehicle_id: true,
            mechanic_id: true,
            bay_id: true,
            site_id: true,
            status: true,
            aborted_at: true,
          },
        },
      },
    });
    assertTaskAccessible(task, taskId, mechanicId, memberSiteIds);
    assertOrderNotCancelled(task.workshop_order, taskId);
    const { id: orderId, vehicle_id: vehicleId } = task.workshop_order;

    const [vehicle, orders] = await Promise.all([
      this.prisma.vehicle.findFirst({
        where: { id: vehicleId, tenant_id: tenantId },
        select: {
          engine_code: true,
          first_registration_date: true,
          fuel_type: true,
          power_kw: true,
        },
      }),
      this.prisma.workshopOrder.findMany({
        where: {
          tenant_id: tenantId,
          vehicle_id: vehicleId,
          site_id: { in: memberSiteIds },
          id: { not: orderId },
          status: {
            in: [WorkshopOrderStatus.COMPLETED, WorkshopOrderStatus.INVOICED],
          },
        },
        orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
        take: VISIT_WINDOW,
        select: {
          id: true,
          createdAt: true,
          scheduled_start_at: true,
          odometer: true,
          tasks: {
            where: {
              tenant_id: tenantId,
              status: WorkshopTaskStatus.DONE,
              customer_declined_at: null,
            },
            orderBy: [{ sequence: 'asc' }, { createdAt: 'asc' }],
            select: {
              title: true,
              line_items: {
                // Fees and deductions are billing lines, not work.
                where: {
                  tenant_id: tenantId,
                  type: WorkshopLineItemType.LABOR,
                  standard_fee_id: null,
                  deduction_reason: null,
                },
                orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
                select: { description: true },
              },
            },
          },
        },
      }),
    ]);
    if (!vehicle) {
      throw new NotFoundException(`Task ${taskId} not found.`);
    }

    return {
      engineCode: vehicle.engine_code,
      firstRegistrationDate:
        vehicle.first_registration_date?.toISOString().slice(0, 10) ?? null,
      fuelType: vehicle.fuel_type,
      powerKw: vehicle.power_kw,
      visits: orders
        .map(toVehicleVisit)
        .sort((a, b) => b.date.getTime() - a.date.getTime())
        .slice(0, MAX_VISITS),
    };
  }
}
