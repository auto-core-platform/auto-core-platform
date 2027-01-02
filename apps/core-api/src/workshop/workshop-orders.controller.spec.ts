import { describe, expect, it, vi } from 'vitest';
import { Test, TestingModule } from '@nestjs/testing';
import { WorkshopIntakeService } from './workshop-intake.service.js';
import { WorkshopInvoiceService } from './workshop-invoice.service.js';
import { WorkshopOrderListService } from './workshop-order-list.service.js';
import { WorkshopOrdersController } from './workshop-orders.controller.js';
import { asFake } from '../invoices/invoice-fixtures.spec.support.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { EffectiveCapabilitiesService } from '../common/country-pack/effective-capabilities.guard.js';

describe('WorkshopOrdersController', () => {
  it('delegates create to intake service', async () => {
    const intakeService = { create: vi.fn().mockReturnValue({ id: 'o-1' }) };
    const module: TestingModule = await Test.createTestingModule({
      controllers: [WorkshopOrdersController],
      providers: [
        { provide: WorkshopIntakeService, useValue: intakeService },
        { provide: WorkshopInvoiceService, useValue: {} },
        { provide: EffectiveCapabilitiesService, useValue: {} },
        { provide: WorkshopOrderListService, useValue: {} },
        { provide: PermissionResolver, useValue: {} },
        { provide: PrismaService, useValue: {} },
      ],
    }).compile();

    const controller = module.get(WorkshopOrdersController);
    const dto = asFake<Parameters<WorkshopOrdersController['create']>[0]>({
      vehicleId: 'v-1',
    });

    expect(controller.create(dto)).toEqual({ id: 'o-1' });
    expect(intakeService.create).toHaveBeenCalledWith(dto);
  });

  it('delegates pick-list to the intake service with parsed paging', async () => {
    const intakeService = { pickList: vi.fn().mockReturnValue({ data: [] }) };
    const module: TestingModule = await Test.createTestingModule({
      controllers: [WorkshopOrdersController],
      providers: [
        { provide: WorkshopIntakeService, useValue: intakeService },
        { provide: WorkshopInvoiceService, useValue: {} },
        { provide: EffectiveCapabilitiesService, useValue: {} },
        { provide: WorkshopOrderListService, useValue: {} },
        { provide: PermissionResolver, useValue: {} },
        { provide: PrismaService, useValue: {} },
      ],
    }).compile();

    const controller = module.get(WorkshopOrdersController);
    await controller.pickList({ search: 'WO-1', page: '2', pageSize: '10', sortField: 'orderNo', sortDirection: 'asc' });
    expect(intakeService.pickList).toHaveBeenCalledWith({
      search: 'WO-1',
      page: 2,
      pageSize: 10,
      sortField: 'orderNo',
      sortDirection: 'asc',
    });
  });
});
