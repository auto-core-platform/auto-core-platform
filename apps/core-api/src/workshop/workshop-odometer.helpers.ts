import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';
import type { Prisma } from '@prisma/client';

export class LastOdometerQueryDto {
  @ApiProperty({ description: 'Vehicle whose last known odometer is wanted.' })
  @IsUUID()
  vehicleId!: string;
}

export class LastOdometerResponseDto {
  @ApiProperty({ type: Number, nullable: true })
  odometer!: number | null;

  @ApiProperty({
    type: String,
    nullable: true,
    description:
      'When the reading was recorded (last write of the order, i.e. intake for a taken-over appointment); null for a vehicle-record value.',
  })
  recordedAt!: string | null;

  @ApiProperty({ type: String, nullable: true })
  orderNumber!: string | null;

  @ApiPropertyOptional({ enum: ['ORDER', 'VEHICLE'], nullable: true })
  source!: 'ORDER' | 'VEHICLE' | null;
}

/**
 * Last known odometer of a vehicle: the newest workshop order with a reading, else the value kept on the
 * vehicle record (import, or carried over at acceptance). Order history is scoped to the active site.
 */
export async function findLastKnownOdometer(
  tx: Prisma.TransactionClient,
  tenantId: string,
  siteId: string,
  vehicleId: string,
): Promise<LastOdometerResponseDto> {
  const order = await tx.workshopOrder.findFirst({
    where: {
      tenant_id: tenantId,
      site_id: siteId,
      vehicle_id: vehicleId,
      odometer: { not: null },
    },
    // updatedAt, not createdAt: an appointment taken over at intake gets its reading then, not at booking.
    orderBy: { updatedAt: 'desc' },
    select: { odometer: true, order_number: true, updatedAt: true },
  });
  if (order?.odometer != null) {
    return {
      odometer: order.odometer,
      recordedAt: order.updatedAt.toISOString(),
      orderNumber: order.order_number,
      source: 'ORDER',
    };
  }
  const vehicle = await tx.vehicle.findFirst({
    where: { id: vehicleId, tenant_id: tenantId },
    select: { mileage: true },
  });
  if (vehicle?.mileage != null) {
    return {
      odometer: vehicle.mileage,
      recordedAt: null,
      orderNumber: null,
      source: 'VEHICLE',
    };
  }
  return { odometer: null, recordedAt: null, orderNumber: null, source: null };
}

/** Carries the odometer taken at acceptance over to the vehicle record (tenant-scoped). */
export async function advanceVehicleMileage(
  tx: Prisma.TransactionClient,
  tenantId: string,
  vehicleId: string,
  odometer: number | null | undefined,
): Promise<void> {
  if (odometer == null) {
    return;
  }
  await tx.vehicle.updateMany({
    where: { id: vehicleId, tenant_id: tenantId },
    data: { mileage: odometer },
  });
}
