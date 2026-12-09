import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { Prisma, VehicleInspectionRecordSource } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { assertVehicleInspectionWriteAccess } from './vehicle-inspection.authorization.js';
import type { CreateVehicleInspectionRecordDto } from './dto/vehicle-inspection-record.dto.js';
import type { UpdateVehicleInspectionRecordDto } from './dto/vehicle-inspection-record.dto.js';
import { assertVehicleInspectionRecordFields } from './vehicle-inspection-record.validation.js';
import { PICKERL_TASK_TITLE } from '../workshop/workshop-pickerl.helpers.js';

@Injectable()
export class VehicleInspectionRecordService {
  constructor(
    @Inject(PrismaService) private readonly prisma: PrismaService,
    @Inject(TenantContextService)
    private readonly tenantContext: TenantContextService,
  ) {}

  async listForVehicle(vehicleId: string) {
    await this.assertVehicleExists(vehicleId);
    return this.prisma.vehicleInspectionRecord.findMany({
      where: { vehicle_id: vehicleId },
      orderBy: [{ inspected_on: 'desc' }, { createdAt: 'desc' }],
    });
  }

  async findOne(vehicleId: string, recordId: string) {
    await this.assertVehicleExists(vehicleId);
    const record = await this.prisma.vehicleInspectionRecord.findFirst({
      where: { id: recordId, vehicle_id: vehicleId },
    });
    if (!record) {
      throw new NotFoundException('Vehicle inspection record not found');
    }
    return record;
  }

  async create(vehicleId: string, dto: CreateVehicleInspectionRecordDto) {
    assertVehicleInspectionWriteAccess(this.tenantContext);
    const tenantId = await this.tenantContext.getTenantId();
    await this.assertVehicleExists(vehicleId);
    const user = this.tenantContext.getAuthenticatedUser();
    assertVehicleInspectionRecordFields(dto, new Date());
    if (dto.workshop_task_id) {
      await this.assertPickerlTaskOfVehicle(
        tenantId,
        vehicleId,
        dto.workshop_task_id,
      );
    }

    return this.prisma.vehicleInspectionRecord.create({
      data: {
        tenant_id: tenantId,
        vehicle_id: vehicleId,
        inspection_type: dto.inspection_type,
        inspected_on: new Date(`${dto.inspected_on}T00:00:00.000Z`),
        plaketten_valid_until_year: dto.plaketten_valid_until_year,
        plaketten_valid_until_month: dto.plaketten_valid_until_month,
        station_name: dto.station_name,
        notes: dto.notes,
        workshop_task_id: dto.workshop_task_id ?? null,
        source: VehicleInspectionRecordSource.MANUAL,
        created_by_user_id: user?.userId ?? null,
      },
    });
  }

  async update(
    vehicleId: string,
    recordId: string,
    dto: UpdateVehicleInspectionRecordDto,
  ) {
    assertVehicleInspectionWriteAccess(this.tenantContext);
    const existing = await this.findOne(vehicleId, recordId);
    if (existing.source !== VehicleInspectionRecordSource.MANUAL) {
      throw new ForbiddenException(
        'Imported inspection records cannot be modified',
      );
    }
    const merged = {
      inspected_on:
        dto.inspected_on ?? existing.inspected_on.toISOString().slice(0, 10),
      plaketten_valid_until_year:
        dto.plaketten_valid_until_year ?? existing.plaketten_valid_until_year,
      plaketten_valid_until_month:
        dto.plaketten_valid_until_month ?? existing.plaketten_valid_until_month,
    };
    assertVehicleInspectionRecordFields(merged, new Date());

    const data: Prisma.VehicleInspectionRecordUpdateManyMutationInput = {};
    if (dto.inspected_on !== undefined) {
      data.inspected_on = new Date(`${dto.inspected_on}T00:00:00.000Z`);
    }
    if (dto.plaketten_valid_until_year !== undefined) {
      data.plaketten_valid_until_year = dto.plaketten_valid_until_year;
    }
    if (dto.plaketten_valid_until_month !== undefined) {
      data.plaketten_valid_until_month = dto.plaketten_valid_until_month;
    }
    if (dto.station_name !== undefined) {
      data.station_name = dto.station_name;
    }
    if (dto.notes !== undefined) {
      data.notes = dto.notes;
    }

    const tenantId = await this.tenantContext.getTenantId();
    const updated = await this.prisma.vehicleInspectionRecord.updateMany({
      where: { id: recordId, vehicle_id: vehicleId, tenant_id: tenantId },
      data,
    });
    if (updated.count === 0) {
      throw new NotFoundException('Vehicle inspection record not found');
    }
    return this.findOne(vehicleId, recordId);
  }

  async remove(vehicleId: string, recordId: string) {
    assertVehicleInspectionWriteAccess(this.tenantContext);
    const existing = await this.findOne(vehicleId, recordId);
    if (existing.source !== VehicleInspectionRecordSource.MANUAL) {
      throw new ForbiddenException(
        'Imported inspection records cannot be deleted',
      );
    }
    const tenantId = await this.tenantContext.getTenantId();
    const deleted = await this.prisma.vehicleInspectionRecord.deleteMany({
      where: { id: recordId, vehicle_id: vehicleId, tenant_id: tenantId },
    });
    if (deleted.count === 0) {
      throw new NotFoundException('Vehicle inspection record not found');
    }
  }

  private async assertPickerlTaskOfVehicle(
    tenantId: string,
    vehicleId: string,
    taskId: string,
  ) {
    const task = await this.prisma.workshopTask.findFirst({
      where: {
        id: taskId,
        tenant_id: tenantId,
        title: PICKERL_TASK_TITLE,
        workshop_order: { vehicle_id: vehicleId },
      },
      select: { id: true },
    });
    if (!task) {
      throw new BadRequestException(
        'workshop_task_id must reference a §57a task of this vehicle',
      );
    }
  }

  private async assertVehicleExists(vehicleId: string) {
    const tenantId = await this.tenantContext.getTenantId();
    const vehicle = await this.prisma.vehicle.findFirst({
      where: { id: vehicleId, tenant_id: tenantId },
      select: { id: true },
    });
    if (!vehicle) {
      throw new NotFoundException(`Vehicle with ID ${vehicleId} not found`);
    }
  }
}
