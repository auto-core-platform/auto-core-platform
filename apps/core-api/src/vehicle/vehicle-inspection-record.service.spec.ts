import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { VehicleInspectionRecordSource } from '@prisma/client';
import { VehicleInspectionRecordService } from './vehicle-inspection-record.service.js';

describe('VehicleInspectionRecordService immutability', () => {
  const record = (source: VehicleInspectionRecordSource) => ({
    id: 'rec-1',
    vehicle_id: 'veh-1',
    source,
    inspected_on: new Date('2026-06-15T00:00:00.000Z'),
    plaketten_valid_until_year: 2027,
    plaketten_valid_until_month: 6,
  });

  function build(source: VehicleInspectionRecordSource) {
    const prisma = {
      vehicle: { findFirst: vi.fn().mockResolvedValue({ id: 'veh-1' }) },
      vehicleInspectionRecord: {
        findFirst: vi.fn().mockResolvedValue(record(source)),
        updateMany: vi.fn().mockResolvedValue({ count: 1 }),
        deleteMany: vi.fn().mockResolvedValue({ count: 1 }),
      },
    };
    const tenantContext = {
      getTenantId: vi.fn().mockResolvedValue('tenant-1'),
      getAuthenticatedUser: vi.fn().mockReturnValue({ role: 'ADMIN' }),
    };
    const service = new VehicleInspectionRecordService(
      prisma as never,
      tenantContext as never,
    );
    return { service, prisma };
  }

  it.each([
    VehicleInspectionRecordSource.EBV_IMPORTED,
    VehicleInspectionRecordSource.LEGACY_IMPORT,
  ])('rejects update and delete of a %s record', async (source) => {
    const { service, prisma } = build(source);

    await expect(
      service.update('veh-1', 'rec-1', { station_name: 'Changed' }),
    ).rejects.toThrow(ForbiddenException);
    await expect(service.remove('veh-1', 'rec-1')).rejects.toThrow(
      ForbiddenException,
    );
    expect(prisma.vehicleInspectionRecord.updateMany).not.toHaveBeenCalled();
    expect(prisma.vehicleInspectionRecord.deleteMany).not.toHaveBeenCalled();
  });

  it('still deletes a MANUAL record', async () => {
    const { service, prisma } = build(VehicleInspectionRecordSource.MANUAL);

    await service.remove('veh-1', 'rec-1');

    expect(prisma.vehicleInspectionRecord.deleteMany).toHaveBeenCalled();
  });
});

describe('VehicleInspectionRecordService create with workshop task (AUT-1808)', () => {
  const dto = {
    inspection_type: 'PICKERL_57A' as const,
    inspected_on: '2026-06-15',
    plaketten_valid_until_year: 2027,
    plaketten_valid_until_month: 6,
  };

  function build(task: { id: string } | null) {
    const prisma = {
      vehicle: { findFirst: vi.fn().mockResolvedValue({ id: 'veh-1' }) },
      workshopTask: { findFirst: vi.fn().mockResolvedValue(task) },
      vehicleInspectionRecord: {
        create: vi.fn().mockResolvedValue({ id: 'rec-1' }),
      },
    };
    const tenantContext = {
      getTenantId: vi.fn().mockResolvedValue('tenant-1'),
      getAuthenticatedUser: vi
        .fn()
        .mockReturnValue({ role: 'SALES', userId: 'user-1' }),
    };
    const service = new VehicleInspectionRecordService(
      prisma as never,
      tenantContext as never,
    );
    return { service, prisma };
  }

  it('stores the task id after a tenant- and vehicle-scoped §57a task lookup', async () => {
    const { service, prisma } = build({ id: 'task-1' });

    await service.create('veh-1', { ...dto, workshop_task_id: 'task-1' });

    expect(prisma.workshopTask.findFirst).toHaveBeenCalledWith({
      where: {
        id: 'task-1',
        tenant_id: 'tenant-1',
        is_pickerl: true,
        workshop_order: { vehicle_id: 'veh-1' },
      },
      select: { id: true },
    });
    expect(prisma.vehicleInspectionRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({
        tenant_id: 'tenant-1',
        workshop_task_id: 'task-1',
      }),
    });
  });

  it('rejects a task that is not a §57a task of this vehicle in this tenant', async () => {
    const { service, prisma } = build(null);

    await expect(
      service.create('veh-1', { ...dto, workshop_task_id: 'foreign-task' }),
    ).rejects.toThrow(BadRequestException);
    expect(prisma.vehicleInspectionRecord.create).not.toHaveBeenCalled();
  });

  it('stores null and skips the lookup without a task id', async () => {
    const { service, prisma } = build(null);

    await service.create('veh-1', dto);

    expect(prisma.workshopTask.findFirst).not.toHaveBeenCalled();
    expect(prisma.vehicleInspectionRecord.create).toHaveBeenCalledWith({
      data: expect.objectContaining({ workshop_task_id: null }),
    });
  });
});
