import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { WorkshopIntakeService } from './workshop-intake.service.js';
import { OnlineBookingNotificationService } from '../online-booking/online-booking-notification.service.js';
import { InventoryValuationService } from '../inventory/inventory-valuation.service.js';
import { WorkshopScheduleService } from './workshop-schedule.service.js';
import { noticeTaskTitle } from '../vehicle/vehicle-notice-task-title.js';
import { WorkshopTaskService } from './workshop-task.service.js';
import { AuditService } from '../audit/audit.service.js';
import { AtpService } from '../inventory/atp.service.js';
import { PartsRequisitionService } from '../parts-requisition/parts-requisition.service.js';
import { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import { NotificationCloudTasksService } from '../notifications/notification-cloud-tasks.service.js';
import { WorkshopOrderReadyEmailService } from './workshop-order-ready-email.service.js';
import { RequestContextService } from '../common/services/request-context.service.js';
import {
  mockTenantContext,
  mockPrisma,
  resetWorkshopMocks,
  workshopPrismaProvider,
  workshopSiteProvider,
  workshopAuthorizedSiteProvider,
  workshopTenantProvider,
  workshopVehicleLedgerProvider,
  workshopLedgerProvider,
  workshopPositionPlanProvider,
  Prisma,
  WorkshopLineItemType,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
  WorkshopTaskStatus,
} from './workshop.spec.support.js';

describe('WorkshopTaskService', () => {
  const mockAtp = { reserveOnHand: vi.fn(), releaseOnHand: vi.fn() };
  const mockPartsRequisition = { releaseReservation: vi.fn() };
  let module: TestingModule;
  let service: WorkshopTaskService;
  let orders: WorkshopIntakeService;

  beforeEach(async () => {
    module = await Test.createTestingModule({
      providers: [
        WorkshopTaskService,
        {
          provide: AuditService,
          useValue: { recordTenantMutation: vi.fn() },
        },
        { provide: AtpService, useValue: mockAtp },
        WorkshopIntakeService,
        workshopPrismaProvider,
        workshopSiteProvider,
        workshopAuthorizedSiteProvider,
        workshopTenantProvider,
        workshopVehicleLedgerProvider,
        workshopPositionPlanProvider,
        { provide: OnlineBookingNotificationService, useValue: {} },
        workshopLedgerProvider,
        { provide: InventoryValuationService, useValue: {} },
        {
          provide: WorkshopScheduleService,
          useValue: { assertCanBook: vi.fn() },
        },
        {
          provide: PartsRequisitionService,
          useValue: mockPartsRequisition,
        },
        {
          provide: DomainEventStoreService,
          useValue: { appendInTx: vi.fn() },
        },
        {
          provide: RequestContextService,
          useValue: { getTraceId: vi.fn() },
        },
        {
          provide: WorkshopOrderReadyEmailService,
          useValue: { onOrderCompletedInTx: vi.fn().mockResolvedValue(null) },
        },
        {
          provide: NotificationCloudTasksService,
          useValue: { enqueueWakeUp: vi.fn() },
        },
      ],
    }).compile();

    service = module.get(WorkshopTaskService);
    orders = module.get(WorkshopIntakeService);
    resetWorkshopMocks();
    mockPrisma.partsReservation.findMany.mockResolvedValue([]);
  });
  it('derives workshop order status from task updates', async () => {
    mockPrisma.workshopTask.findFirst.mockResolvedValue({
      id: 't-1',
      status: WorkshopTaskStatus.IN_PROGRESS,
      workshop_order_id: 'wo-1',
      workshop_order: { status: WorkshopOrderStatus.IN_PROGRESS },
    });
    mockPrisma.workshopTask.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopTask.findMany.mockResolvedValue([
      { status: WorkshopTaskStatus.DONE },
      { status: WorkshopTaskStatus.DONE },
    ]);
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      status: WorkshopOrderStatus.IN_PROGRESS,
    });
    mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 1 });
    vi.spyOn(orders, 'findOne').mockResolvedValue({ id: 'wo-1' } as any);

    await service.updateTask('wo-1', 't-1', {
      status: WorkshopTaskStatus.DONE,
    });

    expect(mockPrisma.workshopOrder.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'wo-1',
        tenant_id: '00000000-0000-0000-0000-000000000001',
        status: WorkshopOrderStatus.IN_PROGRESS,
        site_id: 'site-1',
        car_with_customer_since: null,
      },
      data: { status: WorkshopOrderStatus.COMPLETED },
    });
  });

  it.each([
    [WorkshopTaskStatus.IN_PROGRESS, 1],
    [WorkshopTaskStatus.DONE, 0],
  ])(
    'takes the order completion lock for a %s task set to DONE %i times (AUT-3188)',
    async (currentStatus, locks) => {
      mockPrisma.workshopTask.findFirst.mockResolvedValue({
        id: 't-1',
        status: currentStatus,
        workshop_order_id: 'wo-1',
        workshop_order: { status: WorkshopOrderStatus.IN_PROGRESS },
      });
      mockPrisma.workshopTask.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.workshopTask.findMany.mockResolvedValue([
        { status: WorkshopTaskStatus.DONE },
      ]);
      mockPrisma.workshopOrder.findFirst.mockResolvedValue({
        status: WorkshopOrderStatus.IN_PROGRESS,
      });
      mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 1 });
      vi.spyOn(orders, 'findOne').mockResolvedValue({ id: 'wo-1' } as any);

      await service.updateTask('wo-1', 't-1', {
        status: WorkshopTaskStatus.DONE,
      });

      const completionLocks = mockPrisma.$executeRaw.mock.calls.filter((call) =>
        String(call[1]).startsWith('workshop_order_completion:'),
      );
      expect(completionLocks).toHaveLength(locks);
    },
  );

  describe('ready email opt-in (AUT-2624)', () => {
    beforeEach(() => {
      mockPrisma.workshopTask.findFirst.mockResolvedValue({
        id: 't-1',
        status: WorkshopTaskStatus.IN_PROGRESS,
        workshop_order_id: 'wo-1',
        workshop_order: { status: WorkshopOrderStatus.IN_PROGRESS },
      });
      mockPrisma.workshopTask.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.workshopTask.findMany.mockResolvedValue([
        { status: WorkshopTaskStatus.DONE },
      ]);
      mockPrisma.workshopOrder.findFirst.mockResolvedValue({
        status: WorkshopOrderStatus.IN_PROGRESS,
      });
      mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.workshopEstimate.findFirst.mockResolvedValue(null);
      vi.spyOn(orders, 'findOne').mockResolvedValue({ id: 'wo-1' } as any);
    });

    it('sends no customer email when the request carries no explicit choice', async () => {
      const readyEmail = module.get(WorkshopOrderReadyEmailService);
      await service.updateTask('wo-1', 't-1', {
        status: WorkshopTaskStatus.DONE,
      });
      expect(mockPrisma.workshopOrder.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { status: WorkshopOrderStatus.COMPLETED },
        }),
      );
      expect(readyEmail.onOrderCompletedInTx).not.toHaveBeenCalled();
    });

    it('queues the ready email only with notifyCustomer true, marked as explicit', async () => {
      const readyEmail = module.get(WorkshopOrderReadyEmailService);
      await service.updateTask('wo-1', 't-1', {
        status: WorkshopTaskStatus.DONE,
        notifyCustomer: true,
      });
      expect(readyEmail.onOrderCompletedInTx).toHaveBeenCalledTimes(1);
      expect(readyEmail.onOrderCompletedInTx).toHaveBeenCalledWith(
        expect.anything(),
        expect.objectContaining({ explicit: true }),
      );
    });

    it('completes the order without queuing the ready email when notifyCustomer is false', async () => {
      const readyEmail = module.get(WorkshopOrderReadyEmailService);
      await service.updateTask('wo-1', 't-1', {
        status: WorkshopTaskStatus.DONE,
        notifyCustomer: false,
      });
      expect(mockPrisma.workshopOrder.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { status: WorkshopOrderStatus.COMPLETED },
        }),
      );
      expect(readyEmail.onOrderCompletedInTx).not.toHaveBeenCalled();
    });

    it.each(['SALES', 'DEMO'])(
      'honours the opt-out for role %s',
      async (role) => {
        mockTenantContext.getAuthenticatedUser.mockReturnValueOnce({
          userId: 'u-2',
          email: 'x@example.com',
          tenantId: '00000000-0000-0000-0000-000000000001',
          role,
        });
        const readyEmail = module.get(WorkshopOrderReadyEmailService);
        await service.updateTask('wo-1', 't-1', {
          status: WorkshopTaskStatus.DONE,
          notifyCustomer: false,
        });
        expect(readyEmail.onOrderCompletedInTx).not.toHaveBeenCalled();
      },
    );

    it.each(['TECH', 'ACCOUNTING'])(
      'refuses the opt-out for role %s',
      async (role) => {
        mockTenantContext.getAuthenticatedUser.mockReturnValueOnce({
          userId: 'u-2',
          email: 'x@example.com',
          tenantId: '00000000-0000-0000-0000-000000000001',
          role,
        });
        await expect(
          service.updateTask('wo-1', 't-1', {
            status: WorkshopTaskStatus.DONE,
            notifyCustomer: false,
          }),
        ).rejects.toBeInstanceOf(ForbiddenException);
        expect(mockPrisma.workshopOrder.updateMany).not.toHaveBeenCalled();
      },
    );
  });

  describe('estimate approval gate (AUT-2023)', () => {
    beforeEach(() => {
      mockPrisma.workshopTask.findFirst.mockResolvedValue({
        id: 't-1',
        status: WorkshopTaskStatus.IN_PROGRESS,
        workshop_order_id: 'wo-1',
        workshop_order: { status: WorkshopOrderStatus.IN_PROGRESS },
      });
      mockPrisma.workshopTask.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.workshopTask.findMany.mockResolvedValue([
        { status: WorkshopTaskStatus.DONE },
      ]);
      mockPrisma.workshopOrder.findFirst.mockResolvedValue({
        status: WorkshopOrderStatus.IN_PROGRESS,
      });
      mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.workshopEstimate.findFirst.mockResolvedValue({
        estimate_number: 'KV-2026-0004',
        versions: [{ status: 'DRAFT' }],
      });
      mockPrisma.auditLog.findFirst.mockResolvedValue(null);
      vi.spyOn(orders, 'findOne').mockResolvedValue({ id: 'wo-1' } as any);
    });

    afterEach(() => {
      mockPrisma.workshopEstimate.findFirst.mockReset();
      mockPrisma.auditLog.findFirst.mockReset();
      mockPrisma.workshopTask.findFirst.mockReset();
      mockPrisma.workshopTask.updateMany.mockReset();
      mockPrisma.workshopTask.findMany.mockReset();
      mockPrisma.workshopOrder.findFirst.mockReset();
      mockPrisma.workshopOrder.updateMany.mockReset();
    });

    it('refuses to finish the last task while the estimate is a draft', async () => {
      await expect(
        service.updateTask('wo-1', 't-1', {
          status: WorkshopTaskStatus.DONE,
        }),
      ).rejects.toMatchObject({
        response: {
          code: 'WORKSHOP_ESTIMATE_NOT_APPROVED',
          estimateNumber: 'KV-2026-0004',
          estimateStatus: 'DRAFT',
        },
      });
      expect(mockPrisma.workshopOrder.updateMany).not.toHaveBeenCalled();
    });

    it('completes with a reason and keeps reason and user in the audit trail', async () => {
      await service.updateTask('wo-1', 't-1', {
        status: WorkshopTaskStatus.DONE,
        estimateOverrideReason: 'Kunde telefonisch einverstanden',
      });
      expect(mockPrisma.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({
          tenant_id: '00000000-0000-0000-0000-000000000001',
          entity_type: 'WorkshopOrder',
          entity_id: 'wo-1',
          after: expect.objectContaining({
            reason: 'Kunde telefonisch einverstanden',
          }),
        }),
      });
      expect(mockPrisma.workshopOrder.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'wo-1',
          tenant_id: '00000000-0000-0000-0000-000000000001',
          status: WorkshopOrderStatus.IN_PROGRESS,
          site_id: 'site-1',
          car_with_customer_since: null,
        },
        data: { status: WorkshopOrderStatus.COMPLETED },
      });
    });

    it('does not ask while other tasks are still open', async () => {
      mockPrisma.workshopTask.findMany.mockResolvedValue([
        { status: WorkshopTaskStatus.IN_PROGRESS },
      ]);
      await service.updateTask('wo-1', 't-1', {
        status: WorkshopTaskStatus.DONE,
      });
      expect(mockPrisma.workshopEstimate.findFirst).not.toHaveBeenCalled();
    });
  });

  it('closes the campaign notice when the last task completes the order', async () => {
    const planned = {
      id: 'n-1',
      tenant_id: '00000000-0000-0000-0000-000000000001',
      vehicle_id: 'v-1',
      type: 'CAMPAIGN',
      title: 'Airbag',
      body: null,
      status: 'OPEN',
      external_ref: 'CAMP-1',
      due_date: null,
      resolved_at: null,
      resolved_workshop_order_id: 'wo-1',
    };
    mockPrisma.workshopTask.findFirst.mockResolvedValue({
      id: 't-1',
      status: WorkshopTaskStatus.IN_PROGRESS,
      workshop_order_id: 'wo-1',
      workshop_order: { status: WorkshopOrderStatus.IN_PROGRESS },
    });
    mockPrisma.workshopTask.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopTask.findMany.mockResolvedValue([
      {
        status: WorkshopTaskStatus.DONE,
        title: noticeTaskTitle(planned as never),
      },
    ]);
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      status: WorkshopOrderStatus.IN_PROGRESS,
    });
    mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.vehicleNotice.findMany.mockResolvedValue([planned]);
    mockPrisma.vehicleNotice.updateMany.mockResolvedValue({ count: 1 });
    vi.spyOn(orders, 'findOne').mockResolvedValue({ id: 'wo-1' } as any);

    await service.updateTask('wo-1', 't-1', {
      status: WorkshopTaskStatus.DONE,
    });

    expect(mockPrisma.vehicleNotice.updateMany.mock.calls[0][0]).toMatchObject({
      where: { id: 'n-1', status: 'OPEN' },
      data: { status: 'DONE' },
    });
    expect(mockPrisma.auditLog.create.mock.calls[0][0].data).toMatchObject({
      entity_type: 'VehicleNotice',
      entity_id: 'n-1',
    });
  });

  it('throws not found when updating missing task', async () => {
    mockPrisma.workshopTask.findFirst.mockResolvedValue(null);
    await expect(
      service.updateTask('wo-x', 'task-x', { status: WorkshopTaskStatus.DONE }),
    ).rejects.toThrow(NotFoundException);
  });

  it('does not create a task for an order outside the active site', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue(null);

    await expect(
      service.createTask('wo-other-site', { title: 'Blocked task' }),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(mockPrisma.workshopOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          id: 'wo-other-site',
          tenant_id: '00000000-0000-0000-0000-000000000001',
          site_id: 'site-1',
        },
      }),
    );
  });

  it('does not update a task whose order is outside the active site', async () => {
    mockPrisma.workshopTask.findFirst.mockResolvedValue(null);

    await expect(
      service.updateTask('wo-other-site', 'task-1', {
        status: WorkshopTaskStatus.DONE,
      }),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(mockPrisma.workshopTask.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workshop_order: { site_id: 'site-1' },
        }),
      }),
    );
  });

  it('does not replace line items for a task whose order is outside the active site', async () => {
    mockPrisma.workshopTask.findFirst.mockResolvedValue(null);

    await expect(
      service.replaceTaskLineItems('wo-other-site', 'task-1', {
        expectedLineItemsVersion: 0,
        items: [],
      }),
    ).rejects.toBeInstanceOf(NotFoundException);

    expect(mockPrisma.workshopTask.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          workshop_order: { site_id: 'site-1' },
        }),
      }),
    );
  });

  it('returns 409 when a task status transition loses the expected-from race', async () => {
    mockPrisma.workshopTask.findFirst.mockResolvedValue({
      id: 't-1',
      status: WorkshopTaskStatus.IN_PROGRESS,
      workshop_order_id: 'wo-1',
      workshop_order: { status: WorkshopOrderStatus.IN_PROGRESS },
    });
    mockPrisma.workshopTask.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.updateTask('wo-1', 't-1', { status: WorkshopTaskStatus.DONE }),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(mockPrisma.workshopTask.updateMany).toHaveBeenCalledWith({
      where: {
        workshop_order_id: 'wo-1',
        id: 't-1',
        tenant_id: '00000000-0000-0000-0000-000000000001',
        workshop_order: { site_id: 'site-1' },
        status: WorkshopTaskStatus.IN_PROGRESS,
      },
      data: { status: WorkshopTaskStatus.DONE },
    });
    expect(mockPrisma.workshopOrder.updateMany).not.toHaveBeenCalled();
  });

  it('keeps the task write when a concurrent derived order update already reached the next status', async () => {
    mockPrisma.workshopTask.findFirst.mockResolvedValue({
      id: 't-1',
      status: WorkshopTaskStatus.NOT_STARTED,
      workshop_order_id: 'wo-1',
      workshop_order: { status: WorkshopOrderStatus.INTAKE },
    });
    mockPrisma.workshopTask.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopTask.findMany.mockResolvedValue([
      { status: WorkshopTaskStatus.IN_PROGRESS },
      { status: WorkshopTaskStatus.NOT_STARTED },
    ]);
    mockPrisma.workshopOrder.findFirst
      // AUT-4909: the repair order gate reads the order first; no requirement set.
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({ status: WorkshopOrderStatus.INTAKE })
      .mockResolvedValueOnce({ status: WorkshopOrderStatus.IN_PROGRESS });
    mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 0 });
    vi.spyOn(orders, 'findOne').mockResolvedValue({ id: 'wo-1' } as any);

    await expect(
      service.updateTask('wo-1', 't-1', {
        status: WorkshopTaskStatus.IN_PROGRESS,
      }),
    ).resolves.toEqual({ id: 'wo-1' });
  });

  it('returns 409 when a derived order CAS loses to a different status', async () => {
    mockPrisma.workshopTask.findFirst.mockResolvedValue({
      id: 't-1',
      status: WorkshopTaskStatus.IN_PROGRESS,
      workshop_order_id: 'wo-1',
      workshop_order: { status: WorkshopOrderStatus.IN_PROGRESS },
    });
    mockPrisma.workshopTask.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopTask.findMany.mockResolvedValue([
      { status: WorkshopTaskStatus.DONE },
    ]);
    mockPrisma.workshopOrder.findFirst
      .mockResolvedValueOnce({ status: WorkshopOrderStatus.IN_PROGRESS })
      .mockResolvedValueOnce({ status: WorkshopOrderStatus.IN_PROGRESS })
      .mockResolvedValueOnce({ status: WorkshopOrderStatus.INTAKE });
    mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.updateTask('wo-1', 't-1', { status: WorkshopTaskStatus.DONE }),
    ).rejects.toBeInstanceOf(ConflictException);
  });

  it('does not write status when updating only mechanic notes', async () => {
    mockPrisma.workshopTask.findFirst.mockResolvedValue({
      id: 't-1',
      status: WorkshopTaskStatus.IN_PROGRESS,
      workshop_order_id: 'wo-1',
      workshop_order: { status: WorkshopOrderStatus.IN_PROGRESS },
    });
    mockPrisma.workshopTask.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopTask.findMany.mockResolvedValue([
      { status: WorkshopTaskStatus.IN_PROGRESS },
    ]);
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      status: WorkshopOrderStatus.IN_PROGRESS,
    });
    vi.spyOn(orders, 'findOne').mockResolvedValue({ id: 'wo-1' } as any);

    await service.updateTask('wo-1', 't-1', {
      mechanicNotes: 'Waiting on parts',
    });

    const updateArgs = mockPrisma.workshopTask.updateMany.mock.calls[0][0];
    expect(updateArgs.data).toEqual({ mechanic_notes: 'Waiting on parts' });
    expect(updateArgs.data).not.toHaveProperty('status');
    expect(mockPrisma.workshopOrder.updateMany).not.toHaveBeenCalled();
  });

  it('allows task updates for completed orders even when draft invoice exists', async () => {
    mockPrisma.workshopTask.findFirst.mockResolvedValue({
      id: 't-1',
      status: WorkshopTaskStatus.DONE,
      workshop_order_id: 'wo-1',
      workshop_order: {
        status: WorkshopOrderStatus.COMPLETED,
        invoices: [{ id: 'inv-draft-1', invoice_number: null }],
      },
    });
    mockPrisma.workshopTask.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopTask.findMany.mockResolvedValue([
      { status: WorkshopTaskStatus.DONE },
      { status: WorkshopTaskStatus.NOT_STARTED },
    ]);
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      status: WorkshopOrderStatus.COMPLETED,
    });
    mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 1 });
    vi.spyOn(orders, 'findOne').mockResolvedValue({ id: 'wo-1' } as any);

    await expect(
      service.updateTask('wo-1', 't-1', {
        status: WorkshopTaskStatus.NOT_STARTED,
      }),
    ).resolves.toEqual({ id: 'wo-1' });

    expect(mockPrisma.workshopTask.updateMany).toHaveBeenCalled();
  });

  it('blocks updates when workshop order status is invoiced', async () => {
    mockPrisma.workshopTask.findFirst.mockResolvedValue({
      id: 't-1',
      workshop_order_id: 'wo-1',
      workshop_order: {
        status: WorkshopOrderStatus.INVOICED,
        invoices: [{ id: 'inv-1', invoice_number: 'RE-2026-0001' }],
      },
    });

    await expect(
      service.updateTask('wo-1', 't-1', { status: WorkshopTaskStatus.DONE }),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'WORKSHOP_ORDER_ALREADY_INVOICED' },
    });

    expect(mockPrisma.workshopTask.updateMany).not.toHaveBeenCalled();
  });

  it('deletes a task and recalculates workshop order status', async () => {
    mockPrisma.workshopTask.findFirst.mockResolvedValue({
      id: 't-1',
      workshop_order_id: 'wo-1',
      workshop_order: {
        status: WorkshopOrderStatus.IN_PROGRESS,
        invoices: [],
      },
    });
    mockPrisma.workshopTask.deleteMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopTask.findMany.mockResolvedValue([]);
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      status: WorkshopOrderStatus.IN_PROGRESS,
    });
    mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 1 });
    vi.spyOn(orders, 'findOne').mockResolvedValue({ id: 'wo-1' } as any);

    await expect(service.deleteTask('wo-1', 't-1')).resolves.toEqual({
      id: 'wo-1',
    });

    // AUT-3204: the task's checklist goes first; the foreign key cannot detach it.
    expect(mockPrisma.workshopInspection.deleteMany).toHaveBeenCalledWith({
      where: {
        tenant_id: '00000000-0000-0000-0000-000000000001',
        workshop_task_id: 't-1',
        workshop_order_id: 'wo-1',
        workshop_order: { site_id: 'site-1' },
      },
    });
    expect(
      mockPrisma.workshopInspection.deleteMany.mock.invocationCallOrder[0],
    ).toBeLessThan(
      mockPrisma.workshopTask.deleteMany.mock.invocationCallOrder[0],
    );
    expect(mockPrisma.workshopTask.deleteMany).toHaveBeenCalledWith({
      where: {
        id: 't-1',
        tenant_id: '00000000-0000-0000-0000-000000000001',
        workshop_order_id: 'wo-1',
        workshop_order: { site_id: 'site-1' },
      },
    });
    expect(mockPrisma.workshopOrder.updateMany).toHaveBeenCalledWith({
      where: {
        id: 'wo-1',
        tenant_id: '00000000-0000-0000-0000-000000000001',
        site_id: 'site-1',
        status: WorkshopOrderStatus.IN_PROGRESS,
      },
      data: { status: WorkshopOrderStatus.INTAKE },
    });
  });

  it('throws not found when deleting a missing task', async () => {
    mockPrisma.workshopTask.findFirst.mockResolvedValue(null);

    await expect(service.deleteTask('wo-x', 'task-x')).rejects.toThrow(
      NotFoundException,
    );
  });

  it('blocks task deletion when an issued invoice exists, reading invoices tenant-scoped', async () => {
    mockPrisma.workshopTask.findFirst.mockResolvedValue({
      id: 't-1',
      workshop_order_id: 'wo-1',
      workshop_order: {
        status: WorkshopOrderStatus.COMPLETED,
        invoices: [{ id: 'inv-1' }],
      },
    });

    await expect(service.deleteTask('wo-1', 't-1')).rejects.toMatchObject({
      status: 400,
      response: { code: 'WORKSHOP_TASK_ORDER_INVOICED' },
    });

    expect(mockPrisma.workshopTask.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        include: {
          workshop_order: {
            select: expect.objectContaining({
              invoices: {
                where: {
                  tenant_id: '00000000-0000-0000-0000-000000000001',
                  status: { not: 'DRAFT' },
                },
                select: { id: true },
                take: 1,
              },
            }),
          },
        },
      }),
    );
    expect(mockPrisma.workshopTask.deleteMany).not.toHaveBeenCalled();
  });

  it('persists labor metadata when replacing task line items', async () => {
    mockPrisma.workshopTask.findFirst.mockResolvedValue({
      id: 't-1',
      workshop_order_id: 'wo-1',
      line_items_version: 0,
      workshop_order: { status: WorkshopOrderStatus.IN_PROGRESS },
    });
    mockPrisma.workshopTaskLineItem.deleteMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopTaskLineItem.createMany.mockResolvedValue({ count: 2 });
    mockPrisma.workshopTask.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.laborOperation.count.mockResolvedValue(1);
    // AUT-4749: the rates a new labor line is compared with, to tell a typed one.
    mockPrisma.workshopTask.findFirstOrThrow.mockResolvedValue({
      cost_bearer: 'CUSTOMER',
      workshop_order: { customer_id: null, bill_to_customer_id: null },
    });
    vi.spyOn(orders, 'findOne').mockResolvedValue({ id: 'wo-1' } as any);

    await service.replaceTaskLineItems('wo-1', 't-1', {
      expectedLineItemsVersion: 0,
      items: [
        {
          type: WorkshopLineItemType.LABOR,
          itemNo: 'LAB-001',
          description: 'Brake labor',
          qty: 1,
          unitPrice: 120,
          laborOperationId: '550e8400-e29b-41d4-a716-446655440000',
          standardAw: 0,
          actualHours: 1.5,
          internalCostRate: 0,
        },
        {
          type: WorkshopLineItemType.PART,
          itemNo: 'PART-001',
          description: 'Pad',
          qty: 1,
          unitPrice: 90,
        },
      ],
    });

    const createManyArg =
      mockPrisma.workshopTaskLineItem.createMany.mock.calls[0]?.[0];
    const firstLineItem = createManyArg?.data?.[0];
    const secondLineItem = createManyArg?.data?.[1];
    expect(createManyArg).toBeDefined();
    expect(firstLineItem).toBeDefined();
    expect(secondLineItem).toBeDefined();
    expect(firstLineItem.labor_operation_id).toBe(
      '550e8400-e29b-41d4-a716-446655440000',
    );
    expect(firstLineItem.standard_aw).toEqual(new Prisma.Decimal(0));
    expect(firstLineItem.actual_hours).toEqual(new Prisma.Decimal(1.5));
    expect(firstLineItem.internal_cost_rate).toEqual(new Prisma.Decimal(0));
    expect(secondLineItem.labor_operation_id).toBeNull();
    expect(secondLineItem.standard_aw).toBeNull();
    expect(secondLineItem.actual_hours).toBeNull();
    expect(secondLineItem.internal_cost_rate).toBeNull();
    expect(secondLineItem.part_execution_status).toBeNull();
  });

  it('rejects a line-item patch when the task version is stale', async () => {
    mockPrisma.workshopTask.findFirst.mockResolvedValue({
      id: 't-1',
      workshop_order_id: 'wo-1',
      line_items_version: 4,
      workshop_order: { status: WorkshopOrderStatus.IN_PROGRESS },
    });
    mockPrisma.workshopTask.updateMany.mockResolvedValue({ count: 0 });

    await expect(
      service.replaceTaskLineItems('wo-1', 't-1', {
        expectedLineItemsVersion: 3,
        items: [],
      }),
    ).rejects.toThrow(ConflictException);

    expect(mockPrisma.workshopTaskLineItem.deleteMany).not.toHaveBeenCalled();
  });

  it('patches existing line items by id and increments the task version', async () => {
    mockPrisma.workshopTask.findFirst.mockResolvedValue({
      id: 't-1',
      workshop_order_id: 'wo-1',
      line_items_version: 3,
      workshop_order: { status: WorkshopOrderStatus.IN_PROGRESS },
    });
    // First read: lines of the other tasks (line total cap, AUT-2495).
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValueOnce([]);
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([
      { id: 'line-1' },
      { id: 'line-2' },
    ]);
    mockPrisma.workshopTask.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopTaskLineItem.deleteMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopTaskLineItem.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopTaskLineItem.createMany.mockResolvedValue({ count: 1 });
    mockPrisma.laborOperation.count.mockResolvedValue(0);
    vi.spyOn(orders, 'findOne').mockResolvedValue({ id: 'wo-1' } as any);

    await service.replaceTaskLineItems('wo-1', 't-1', {
      expectedLineItemsVersion: 3,
      items: [
        {
          id: 'line-1',
          type: WorkshopLineItemType.PART,
          itemNo: 'P-1',
          description: 'Pad',
          qty: 2,
          unitPrice: 10,
        },
        {
          type: WorkshopLineItemType.PART,
          itemNo: 'P-2',
          description: 'Disc',
          qty: 1,
          unitPrice: 20,
        },
      ],
    });

    expect(mockPrisma.workshopTask.updateMany).toHaveBeenCalledWith({
      where: {
        id: 't-1',
        tenant_id: '00000000-0000-0000-0000-000000000001',
        workshop_order: { site_id: 'site-1' },
        line_items_version: 3,
      },
      data: { line_items_version: { increment: 1 } },
    });
    expect(mockPrisma.workshopTaskLineItem.deleteMany).toHaveBeenCalledWith({
      where: {
        tenant_id: '00000000-0000-0000-0000-000000000001',
        workshop_task_id: 't-1',
        id: { in: ['line-2'] },
        workshop_task: { workshop_order: { site_id: 'site-1' } },
      },
    });
    expect(mockPrisma.workshopTaskLineItem.updateMany).toHaveBeenCalled();
    expect(mockPrisma.workshopTaskLineItem.createMany).toHaveBeenCalled();
  });

  describe('catalog part lines with an open reservation (AUT-2038)', () => {
    const openReservation = {
      id: 'reservation-1',
      workshop_task_line_item_id: 'line-1',
      quantity: new Prisma.Decimal('4'),
      quantity_received: new Prisma.Decimal('0'),
      quantity_consumed: new Prisma.Decimal('0'),
      quantity_returned: new Prisma.Decimal('0'),
      quantity_staged: new Prisma.Decimal('0'),
      kind: 'ON_HAND',
      status: 'OPEN',
      location_id: 'bin-a',
    };

    function arrange() {
      mockPrisma.workshopTask.findFirst.mockResolvedValue({
        id: 't-1',
        workshop_order_id: 'wo-1',
        line_items_version: 3,
        workshop_order: { status: WorkshopOrderStatus.IN_PROGRESS },
      });
      // First read: lines of the other tasks (line total cap, AUT-2495).
      mockPrisma.workshopTaskLineItem.findMany.mockResolvedValueOnce([]);
      mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([
        {
          id: 'line-1',
          quantity: new Prisma.Decimal('4'),
          part_execution_status: 'PENDING_PICK',
          catalog_item_id: 'cat-1',
        },
      ]);
      mockPrisma.partsReservation.findMany.mockResolvedValue([openReservation]);
      mockPrisma.partsReservation.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.inventoryStock.findFirst.mockResolvedValue({ id: 'stock-a' });
      mockPrisma.workshopTask.updateMany.mockResolvedValue({ count: 1 });
      mockPrisma.workshopTaskLineItem.updateMany.mockResolvedValue({
        count: 1,
      });
      mockPrisma.workshopTaskLineItem.deleteMany.mockResolvedValue({
        count: 1,
      });
      mockPrisma.laborOperation.count.mockResolvedValue(0);
      mockAtp.releaseOnHand.mockResolvedValue(undefined);
      vi.spyOn(orders, 'findOne').mockResolvedValue({ id: 'wo-1' } as any);
    }

    it('gives stock back when the quantity of a reserved line is reduced', async () => {
      arrange();

      await service.replaceTaskLineItems('wo-1', 't-1', {
        expectedLineItemsVersion: 3,
        items: [
          {
            id: 'line-1',
            type: WorkshopLineItemType.PART,
            itemNo: 'P-1',
            description: 'Pad',
            qty: 3,
            unitPrice: 10,
          },
        ],
      });

      expect(mockPrisma.partsReservation.updateMany).toHaveBeenCalledWith({
        where: expect.objectContaining({ id: 'reservation-1' }),
        data: { quantity: new Prisma.Decimal('3') },
      });
      expect(mockAtp.releaseOnHand).toHaveBeenCalledWith(
        { stockId: 'stock-a', quantity: new Prisma.Decimal('1') },
        mockPrisma,
      );
    });

    it('releases the open reservation when the reserved line is removed', async () => {
      arrange();

      await service.replaceTaskLineItems('wo-1', 't-1', {
        expectedLineItemsVersion: 3,
        items: [],
      });

      expect(mockPartsRequisition.releaseReservation).toHaveBeenCalledWith(
        'reservation-1',
        expect.any(Object),
        mockPrisma,
      );
      // A line with reservation history is cancelled, not hard deleted.
      expect(mockPrisma.workshopTaskLineItem.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { part_execution_status: 'CANCELLED' },
        }),
      );
    });
  });

  it('rejects a quantity reduction below active allocated demand before any mutation', async () => {
    mockPrisma.workshopTask.findFirst.mockResolvedValue({
      id: 't-1',
      workshop_order_id: 'wo-1',
      line_items_version: 3,
      workshop_order: { status: WorkshopOrderStatus.IN_PROGRESS },
    });
    // First read: lines of the other tasks (line total cap, AUT-2495).
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValueOnce([]);
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([
      {
        id: 'line-1',
        quantity: new Prisma.Decimal('5'),
        part_execution_status: null,
      },
    ]);
    mockPrisma.partsReservation.findMany.mockResolvedValue([
      {
        id: 'reservation-1',
        workshop_task_line_item_id: 'line-1',
        quantity: new Prisma.Decimal('4'),
        quantity_consumed: new Prisma.Decimal('0'),
        quantity_returned: new Prisma.Decimal('0'),
        quantity_staged: new Prisma.Decimal('0'),
        status: 'OPEN',
      },
    ]);

    await expect(
      service.replaceTaskLineItems('wo-1', 't-1', {
        expectedLineItemsVersion: 3,
        items: [
          {
            id: 'line-1',
            type: WorkshopLineItemType.PART,
            itemNo: 'P-1',
            description: 'Pad',
            qty: 3,
            unitPrice: 10,
          },
        ],
      }),
    ).rejects.toThrow(ConflictException);

    expect(mockPrisma.workshopTask.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.workshopTaskLineItem.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.workshopTaskLineItem.deleteMany).not.toHaveBeenCalled();
    expect(mockPrisma.workshopTaskLineItem.createMany).not.toHaveBeenCalled();
  });

  it('rejects deleting a line below consumed demand before version or line writes', async () => {
    mockPrisma.workshopTask.findFirst.mockResolvedValue({
      id: 't-1',
      workshop_order_id: 'wo-1',
      line_items_version: 3,
      workshop_order: { status: WorkshopOrderStatus.IN_PROGRESS },
    });
    // First read: lines of the other tasks (line total cap, AUT-2495).
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValueOnce([]);
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([
      {
        id: 'line-1',
        quantity: new Prisma.Decimal('2'),
        part_execution_status: null,
      },
    ]);
    mockPrisma.partsReservation.findMany.mockResolvedValue([
      {
        id: 'reservation-1',
        workshop_task_line_item_id: 'line-1',
        quantity: new Prisma.Decimal('2'),
        quantity_consumed: new Prisma.Decimal('1'),
        quantity_returned: new Prisma.Decimal('0'),
        quantity_staged: new Prisma.Decimal('1'),
        status: 'STAGED',
      },
    ]);

    await expect(
      service.replaceTaskLineItems('wo-1', 't-1', {
        expectedLineItemsVersion: 3,
        items: [],
      }),
    ).rejects.toThrow(ConflictException);

    expect(mockPrisma.workshopTask.updateMany).not.toHaveBeenCalled();
    expect(mockPrisma.workshopTaskLineItem.deleteMany).not.toHaveBeenCalled();
    expect(mockPrisma.workshopTaskLineItem.updateMany).not.toHaveBeenCalled();
  });

  it('detects reservation history and cancels rather than hard-deleting an unconsumed line', async () => {
    mockPrisma.workshopTask.findFirst.mockResolvedValue({
      id: 't-1',
      workshop_order_id: 'wo-1',
      line_items_version: 3,
      workshop_order: { status: WorkshopOrderStatus.IN_PROGRESS },
    });
    // First read: lines of the other tasks (line total cap, AUT-2495).
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValueOnce([]);
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([
      {
        id: 'line-1',
        quantity: new Prisma.Decimal('2'),
        part_execution_status: null,
      },
    ]);
    mockPrisma.partsReservation.findMany.mockResolvedValue([
      {
        id: 'reservation-1',
        workshop_task_line_item_id: 'line-1',
        quantity: new Prisma.Decimal('2'),
        quantity_consumed: new Prisma.Decimal('0'),
        quantity_returned: new Prisma.Decimal('2'),
        quantity_staged: new Prisma.Decimal('0'),
        status: 'CANCELLED',
      },
    ]);
    mockPrisma.workshopTask.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopTaskLineItem.updateMany.mockResolvedValue({ count: 1 });
    vi.spyOn(orders, 'findOne').mockResolvedValue({ id: 'wo-1' } as any);

    await service.replaceTaskLineItems('wo-1', 't-1', {
      expectedLineItemsVersion: 3,
      items: [],
    });

    expect(mockPrisma.workshopTaskLineItem.deleteMany).not.toHaveBeenCalled();
    expect(mockPrisma.workshopTaskLineItem.updateMany).toHaveBeenCalledWith(
      expect.objectContaining({
        data: {
          part_execution_status: WorkshopPartLineExecutionStatus.CANCELLED,
        },
      }),
    );
  });

  it('rejects duplicate line-item ids with UnprocessableEntityException', async () => {
    mockPrisma.workshopTask.findFirst.mockResolvedValue({
      id: 't-1',
      workshop_order_id: 'wo-1',
      line_items_version: 1,
      workshop_order: { status: WorkshopOrderStatus.IN_PROGRESS },
    });
    mockPrisma.workshopTask.updateMany.mockResolvedValue({ count: 1 });
    // First read: lines of the other tasks (line total cap, AUT-2495).
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValueOnce([]);
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([
      { id: 'line-1', part_execution_status: null },
    ]);

    await expect(
      service.replaceTaskLineItems('wo-1', 't-1', {
        expectedLineItemsVersion: 1,
        items: [
          {
            id: 'line-1',
            type: WorkshopLineItemType.PART,
            itemNo: 'P-1',
            description: 'Pad',
            qty: 1,
            unitPrice: 10,
          },
          {
            id: 'line-1',
            type: WorkshopLineItemType.PART,
            itemNo: 'P-1',
            description: 'Pad duplicate',
            qty: 2,
            unitPrice: 10,
          },
        ],
      }),
    ).rejects.toThrow(UnprocessableEntityException);

    expect(mockPrisma.workshopTaskLineItem.updateMany).not.toHaveBeenCalled();
  });

  it('rejects unknown line-item ids with UnprocessableEntityException', async () => {
    mockPrisma.workshopTask.findFirst.mockResolvedValue({
      id: 't-1',
      workshop_order_id: 'wo-1',
      line_items_version: 1,
      workshop_order: { status: WorkshopOrderStatus.IN_PROGRESS },
    });
    mockPrisma.workshopTask.updateMany.mockResolvedValue({ count: 1 });
    // First read: lines of the other tasks (line total cap, AUT-2495).
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValueOnce([]);
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([
      { id: 'line-1', part_execution_status: null },
    ]);

    await expect(
      service.replaceTaskLineItems('wo-1', 't-1', {
        expectedLineItemsVersion: 1,
        items: [
          {
            id: 'foreign-line',
            type: WorkshopLineItemType.PART,
            itemNo: 'P-9',
            description: 'Foreign line',
            qty: 1,
            unitPrice: 10,
          },
        ],
      }),
    ).rejects.toThrow(UnprocessableEntityException);

    expect(mockPrisma.workshopTaskLineItem.updateMany).not.toHaveBeenCalled();
  });

  it('preserves catalog snapshots when patching an existing line by id', async () => {
    mockPrisma.workshopTask.findFirst.mockResolvedValue({
      id: 't-1',
      workshop_order_id: 'wo-1',
      line_items_version: 2,
      workshop_order: { status: WorkshopOrderStatus.IN_PROGRESS },
    });
    mockPrisma.workshopTaskLineItem.findMany
      // First read: lines of the other tasks (line total cap, AUT-2495).
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([
        {
          id: 'jit-line-1',
          part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
        },
      ])
      .mockResolvedValueOnce([
        { id: 'jit-line-1', catalog_item_id: 'catalog-item-1' },
      ]);
    mockPrisma.workshopTask.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopTaskLineItem.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.laborOperation.count.mockResolvedValue(0);
    vi.spyOn(orders, 'findOne').mockResolvedValue({ id: 'wo-1' } as any);

    await service.replaceTaskLineItems('wo-1', 't-1', {
      expectedLineItemsVersion: 2,
      items: [
        {
          id: 'jit-line-1',
          type: WorkshopLineItemType.PART,
          itemNo: 'PAD-001',
          description: 'Updated pad',
          qty: 2,
          unitPrice: 95,
        },
      ],
    });

    const updateCall =
      mockPrisma.workshopTaskLineItem.updateMany.mock.calls[0]?.[0];
    expect(updateCall?.data).toEqual({
      description: 'Updated pad',
      quantity: new Prisma.Decimal(2),
      unit_price: new Prisma.Decimal(95),
      part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
    });
    expect(updateCall?.data).not.toHaveProperty('catalog_hit_jti');
    expect(updateCall?.data).not.toHaveProperty('catalog_item_id');
  });

  it('answers 422 ESTIMATE_TOTAL_TOO_LARGE when the order line sum passes the cap and writes nothing (AUT-2495)', async () => {
    mockPrisma.workshopTask.findFirst.mockResolvedValue({
      id: 't-1',
      workshop_order_id: 'wo-1',
      line_items_version: 2,
      workshop_order: { status: WorkshopOrderStatus.IN_PROGRESS },
    });
    // Another task of the order already holds 9.000.000,00.
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValueOnce([
      { quantity: '1.000', unit_price: '9000000.00', gross_unit_price: null },
    ]);
    mockPrisma.laborOperation.count.mockResolvedValue(0);

    await expect(
      service.replaceTaskLineItems('wo-1', 't-1', {
        expectedLineItemsVersion: 2,
        items: [
          {
            type: WorkshopLineItemType.PART,
            itemNo: 'PAD-001',
            description: 'Synthetic pad',
            qty: 1,
            unitPrice: 1_000_000,
          },
        ],
      }),
    ).rejects.toMatchObject({
      status: 422,
      response: { code: 'ESTIMATE_TOTAL_TOO_LARGE' },
    });
    // The check runs inside the transaction (after the order-wide task lock), so the write rolls back.
    expect(mockPrisma.workshopTaskLineItem.createMany).not.toHaveBeenCalled();
    expect(mockPrisma.workshopTaskLineItem.updateMany).not.toHaveBeenCalled();
  });

  it('returns the incremented lineItemsVersion after patching line items', async () => {
    mockPrisma.workshopTask.findFirst.mockResolvedValue({
      id: 't-1',
      workshop_order_id: 'wo-1',
      line_items_version: 3,
      workshop_order: { status: WorkshopOrderStatus.IN_PROGRESS },
    });
    // First read: lines of the other tasks (line total cap, AUT-2495).
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValueOnce([]);
    mockPrisma.workshopTaskLineItem.findMany.mockResolvedValue([
      { id: 'line-1', part_execution_status: null },
    ]);
    mockPrisma.workshopTask.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopTaskLineItem.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.laborOperation.count.mockResolvedValue(0);
    vi.spyOn(orders, 'findOne').mockResolvedValue({
      id: 'wo-1',
      tasks: [{ id: 't-1', lineItemsVersion: 4, lineItems: [] }],
    } as any);

    const result = await service.replaceTaskLineItems('wo-1', 't-1', {
      expectedLineItemsVersion: 3,
      items: [
        {
          id: 'line-1',
          type: WorkshopLineItemType.PART,
          itemNo: 'P-1',
          description: 'Pad',
          qty: 1,
          unitPrice: 10,
        },
      ],
    });

    expect(result.tasks[0].lineItemsVersion).toBe(4);
  });

  it('returns a bad request error for invalid laborOperationId', async () => {
    mockPrisma.workshopTask.findFirst.mockResolvedValue({
      id: 't-1',
      workshop_order_id: 'wo-1',
      line_items_version: 0,
      workshop_order: { status: WorkshopOrderStatus.IN_PROGRESS },
    });
    mockPrisma.workshopTaskLineItem.deleteMany.mockResolvedValue({ count: 1 });
    mockPrisma.workshopTask.updateMany.mockResolvedValue({ count: 1 });
    mockPrisma.laborOperation.count.mockResolvedValue(0); // Simulate missing/wrong tenant ID

    await expect(
      service.replaceTaskLineItems('wo-1', 't-1', {
        expectedLineItemsVersion: 0,
        items: [
          {
            type: WorkshopLineItemType.LABOR,
            itemNo: 'LAB-INVALID',
            description: 'Invalid labor reference',
            qty: 1,
            unitPrice: 100,
            laborOperationId: '00000000-0000-0000-0000-000000000001',
            standardAw: 1,
            actualHours: 1,
            internalCostRate: 50,
          },
        ],
      }),
    ).rejects.toThrow(
      'Invalid laborOperationId: one or more labor operations were not found within this tenant scope',
    );
  });

  it('defaults the first task scheduled_date from the order booking date', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-1',
      status: WorkshopOrderStatus.INTAKE,
      scheduled_start_at: new Date('2026-08-21T08:30:00.000Z'),
      tasks: [],
      invoices: [],
    });
    mockPrisma.site.findFirst.mockResolvedValue({
      timezone: 'Europe/Vienna',
    });
    mockPrisma.workshopTask.create.mockResolvedValue({
      id: 't-1',
      status: WorkshopTaskStatus.NOT_STARTED,
      scheduled_date: new Date('2026-08-21T00:00:00.000Z'),
      line_items: [],
    });
    mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 1 });

    await service.createTask('wo-1', { title: 'Brake service' });

    expect(mockPrisma.workshopTask.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          scheduled_date: new Date('2026-08-21T00:00:00.000Z'),
          sequence: 1,
        }),
      }),
    );
  });

  it('assigns the next sequence after existing tasks', async () => {
    mockPrisma.workshopOrder.findFirst.mockResolvedValue({
      id: 'wo-1',
      status: WorkshopOrderStatus.INTAKE,
      scheduled_start_at: null,
      tasks: [
        { id: 'existing-task-1', sequence: 1 },
        { id: 'existing-task-2', sequence: 4 },
      ],
      invoices: [],
    });
    mockPrisma.workshopTask.create.mockResolvedValue({
      id: 't-1',
      status: WorkshopTaskStatus.NOT_STARTED,
      scheduled_date: null,
      line_items: [],
    });
    mockPrisma.workshopOrder.updateMany.mockResolvedValue({ count: 1 });

    await service.createTask('wo-1', { title: 'Brake service' });

    expect(mockPrisma.workshopTask.create).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ sequence: 5 }),
      }),
    );
  });
});
