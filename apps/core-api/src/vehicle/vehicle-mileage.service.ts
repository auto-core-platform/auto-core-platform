import {
  ConflictException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import type {
  RecordVehicleMileageDto,
  VehicleMileageResponseDto,
} from './dto/vehicle-mileage.dto.js';
import { VEHICLE_FIELD_CONFLICT_CODE } from './vehicle-field-conflict.js';
import {
  currentVehicleMileage,
  loadVehicleMileageHistory,
} from './vehicle-mileage.history.js';

export const VEHICLE_MILEAGE_LOWER_CODE = 'VEHICLE_MILEAGE_LOWER';

@Injectable()
export class VehicleMileageService {
  constructor(
    private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
    private readonly siteContext: SiteContextService,
  ) {}

  async read(vehicleId: string): Promise<VehicleMileageResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const vehicle = await this.findVehicle(vehicleId, tenantId);
    const history = await loadVehicleMileageHistory(this.prisma, {
      tenantId,
      siteIds: await this.siteContext.listAuthorizedSiteIds(),
      vehicleId,
    });
    return {
      current: currentVehicleMileage(vehicle.mileage, history),
      history,
    };
  }

  async record(
    vehicleId: string,
    dto: RecordVehicleMileageDto,
  ): Promise<VehicleMileageResponseDto> {
    const tenantId = await this.tenantContext.getTenantId();
    const { mileage: previous } = await this.findVehicle(vehicleId, tenantId);
    if (previous !== null && dto.mileage < previous && !dto.confirmLower) {
      throw new ConflictException({
        code: VEHICLE_MILEAGE_LOWER_CODE,
        message:
          'The mileage is below the reading on the vehicle. Confirm to record it.',
        previousMileage: String(previous),
      });
    }
    await this.prisma.$transaction(async (tx) => {
      // Guarded on the value the caller was warned about.
      const updated = await tx.vehicle.updateMany({
        where: { id: vehicleId, tenant_id: tenantId, mileage: previous },
        data: { mileage: dto.mileage },
      });
      if (updated.count === 0) {
        throw new ConflictException({
          code: VEHICLE_FIELD_CONFLICT_CODE,
          message: 'The vehicle was changed by someone else in the meantime.',
        });
      }
      await tx.vehicleMileageEntry.create({
        data: {
          tenant_id: tenantId,
          vehicle_id: vehicleId,
          mileage: dto.mileage,
        },
      });
    });
    return this.read(vehicleId);
  }

  private async findVehicle(id: string, tenantId: string) {
    const vehicle = await this.prisma.vehicle.findFirst({
      where: { id, tenant_id: tenantId },
      select: { mileage: true },
    });
    if (!vehicle) {
      throw new NotFoundException('Vehicle not found');
    }
    return vehicle;
  }
}
