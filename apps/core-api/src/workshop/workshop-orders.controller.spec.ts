import { Test, TestingModule } from '@nestjs/testing';
import { WorkshopIntakeService } from './workshop-intake.service.js';
import { WorkshopInvoiceService } from './workshop-invoice.service.js';
import { WorkshopOrderListService } from './workshop-order-list.service.js';
import { WorkshopOrdersController } from './workshop-orders.controller.js';
import { asFake } from '../invoices/invoice-fixtures.spec.support.js';
import { PermissionGuard } from '../permissions/permission.guard.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { EffectiveCapabilitiesService } from '../common/country-pack/effective-capabilities.guard.js';

describe('WorkshopOrdersController', () => {
  it('delegates create to intake service', async () => {
    const intakeService = { create: jest.fn().mockReturnValue({ id: 'o-1' }) };
    const module: TestingModule = await Test.createTestingModule({
      controllers: [WorkshopOrdersController],
      providers: [
        { provide: WorkshopIntakeService, useValue: intakeService },
        { provide: WorkshopInvoiceService, useValue: {} },
        { provide: EffectiveCapabilitiesService, useValue: {} },
        { provide: WorkshopOrderListService, useValue: {} },
        { provide: PermissionResolver, useValue: {} },
      ],
    })
      .overrideGuard(PermissionGuard)
      .useValue({ canActivate: () => true })
      .compile();

    const controller = module.get(WorkshopOrdersController);
    const dto = asFake<Parameters<WorkshopOrdersController['create']>[0]>({
      vehicleId: 'v-1',
    });

    expect(controller.create(dto)).toEqual({ id: 'o-1' });
    expect(intakeService.create).toHaveBeenCalledWith(dto);
  });
});
