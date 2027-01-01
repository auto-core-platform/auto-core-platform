import { ConflictException } from '@nestjs/common';
import {
  LaborPauseReason,
  type Prisma,
  WorkshopOrderStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import type { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import type { VehicleLedgerService } from '../vehicle-stock/vehicle-ledger.service.js';
import {
  closeLaborEntryAndTransitionTask,
  closeStuckLaborEntry,
  completeLaborAndTask,
  ensureOrderInProgress,
  pauseReasonToTaskStatus,
  startLaborAndTransitionTask,
  lockOrderForWorkStart,
} from './mechanic-task-transitions.js';

describe('mechanic-task-transitions', () => {
  const tenantId = 'tenant-1';
  const taskId = 'task-1';
  const mechanicId = 'tech-1';
  const mockStore = {
    appendInTx: jest.fn().mockResolvedValue(null),
  };

  describe('pauseReasonToTaskStatus', () => {
    it('maps WAITING_PARTS to WAITING_PARTS', () => {
      expect(pauseReasonToTaskStatus(LaborPauseReason.WAITING_PARTS)).toBe(
        WorkshopTaskStatus.WAITING_PARTS,
      );
    });

    it('maps WAITING_CUSTOMER to WAITING_CUSTOMER', () => {
      expect(pauseReasonToTaskStatus(LaborPauseReason.WAITING_CUSTOMER)).toBe(
        WorkshopTaskStatus.WAITING_CUSTOMER,
      );
    });

    it('maps SWITCHED_TO_HIGHER_PRIORITY to PAUSED', () => {
      expect(
        pauseReasonToTaskStatus(LaborPauseReason.SWITCHED_TO_HIGHER_PRIORITY),
      ).toBe(WorkshopTaskStatus.PAUSED);
    });

    it('maps OTHER to PAUSED', () => {
      expect(pauseReasonToTaskStatus(LaborPauseReason.OTHER)).toBe(
        WorkshopTaskStatus.PAUSED,
      );
    });

    it('maps AUTO_SHIFT_CLOSE to null', () => {
      expect(
        pauseReasonToTaskStatus(LaborPauseReason.AUTO_SHIFT_CLOSE),
      ).toBeNull();
    });
  });

  describe('closeLaborEntryAndTransitionTask', () => {
    it('throws ConflictException when labor entry update count is 0', async () => {
      const mockTx = {
        laborEntry: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
      } as unknown as Prisma.TransactionClient;

      await expect(
        closeLaborEntryAndTransitionTask(mockTx, {
          tenantId,
          openEntryId: 'entry-1',
          taskId,
          pauseReason: LaborPauseReason.WAITING_PARTS,
          nextTaskStatus: WorkshopTaskStatus.WAITING_PARTS,
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('closes the entry without error when the office already moved the task off IN_PROGRESS (AUT-3185)', async () => {
      const mockTx = {
        laborEntry: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        workshopTask: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
      } as unknown as Prisma.TransactionClient;

      await expect(
        closeLaborEntryAndTransitionTask(mockTx, {
          tenantId,
          openEntryId: 'entry-1',
          taskId,
          pauseReason: LaborPauseReason.WAITING_PARTS,
          nextTaskStatus: WorkshopTaskStatus.WAITING_PARTS,
        }),
      ).resolves.toBe(false);

      expect(mockTx.laborEntry.updateMany).toHaveBeenCalledTimes(1);
    });

    it('succeeds without task update when nextTaskStatus is null', async () => {
      const mockTx = {
        laborEntry: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        workshopTask: {
          updateMany: jest.fn(),
        },
      } as unknown as Prisma.TransactionClient;

      await expect(
        closeLaborEntryAndTransitionTask(mockTx, {
          tenantId,
          openEntryId: 'entry-1',
          taskId,
          pauseReason: LaborPauseReason.OTHER,
          nextTaskStatus: null,
        }),
      ).resolves.not.toThrow();

      expect(mockTx.workshopTask.updateMany).not.toHaveBeenCalled();
    });
  });

  describe('closeStuckLaborEntry', () => {
    it('ends the open entry of the tenant (AUT-3185)', async () => {
      const mockTx = {
        laborEntry: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      } as unknown as Prisma.TransactionClient;

      await expect(
        closeStuckLaborEntry(mockTx, { tenantId, openEntryId: 'entry-1' }),
      ).resolves.toBe(true);
      expect(mockTx.laborEntry.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: 'entry-1', tenant_id: tenantId, ended_at: null },
        }),
      );
    });
  });

  describe('startLaborAndTransitionTask', () => {
    it('throws ConflictException if task transition count is 0', async () => {
      const mockTx = {
        workshopTask: {
          updateMany: jest.fn().mockResolvedValue({ count: 0 }),
        },
        laborEntry: {
          create: jest.fn().mockResolvedValue({ id: 'entry-1' }),
        },
      } as unknown as Prisma.TransactionClient;

      await expect(
        startLaborAndTransitionTask(mockTx, {
          tenantId,
          taskId,
          mechanicId,
          taskWasAlreadyInProgress: false,
        }),
      ).rejects.toThrow(ConflictException);
    });

    it('skips task transition update if task was already in progress', async () => {
      const mockTx = {
        workshopTask: {
          updateMany: jest.fn(),
        },
        laborEntry: {
          create: jest.fn().mockResolvedValue({ id: 'entry-1' }),
        },
      } as unknown as Prisma.TransactionClient;

      await expect(
        startLaborAndTransitionTask(mockTx, {
          tenantId,
          taskId,
          mechanicId,
          taskWasAlreadyInProgress: true,
        }),
      ).resolves.not.toThrow();

      expect(mockTx.workshopTask.updateMany).not.toHaveBeenCalled();
      expect(mockTx.laborEntry.create).toHaveBeenCalled();
    });
  });

  describe('lockOrderForWorkStart on a closed order (AUT-3203)', () => {
    it.each([WorkshopOrderStatus.COMPLETED, WorkshopOrderStatus.INVOICED])(
      'refuses start and switch on a %s order',
      async (status) => {
        const tx = {
          $queryRaw: jest.fn().mockResolvedValue([]),
          workshopOrder: {
            findFirst: jest.fn().mockResolvedValue({ status }),
          },
        } as unknown as Prisma.TransactionClient;

        await expect(
          lockOrderForWorkStart(tx, {
            tenantId,
            siteId: 'site-1',
            orderId: 'order-1',
            taskIds: [taskId],
          }),
        ).rejects.toMatchObject({
          response: { code: 'MECHANIC_ORDER_CLOSED' },
        });
      },
    );
  });

  describe('lockOrderForWorkStart with a required repair order (AUT-4909)', () => {
    it('refuses the clock-in without a signature or recorded reason', async () => {
      const none = { findFirst: jest.fn().mockResolvedValue(null) };
      const tx = {
        $queryRaw: jest.fn().mockResolvedValue([]),
        workshopOrder: {
          findFirst: jest.fn().mockResolvedValue({
            status: WorkshopOrderStatus.INTAKE,
            purpose: 'CUSTOMER_REPAIR',
            car_with_customer_since: null,
            repair_order_waived_at: null,
            site: {
              legal_entity: { repair_order_requirement: 'REQUIRED' },
            },
          }),
        },
        workshopRepairOrder: none,
        workshopEstimateVersion: none,
        workshopTask: none,
        laborEntry: none,
      } as unknown as Prisma.TransactionClient;

      await expect(
        lockOrderForWorkStart(tx, {
          tenantId,
          siteId: 'site-1',
          orderId: 'order-1',
          taskIds: [taskId],
        }),
      ).rejects.toMatchObject({
        response: { code: 'WORKSHOP_REPAIR_ORDER_REQUIRED' },
      });
    });
  });

  describe('ensureOrderInProgress', () => {
    function txWith(
      order: { status: WorkshopOrderStatus; site_id: string } | null,
      count = 1,
    ) {
      return {
        workshopOrder: {
          findFirst: jest.fn().mockResolvedValue(order),
          updateMany: jest.fn().mockResolvedValue({ count }),
        },
      } as unknown as Prisma.TransactionClient;
    }

    it('moves the order to IN_PROGRESS and emits a status event', async () => {
      const store = { appendInTx: jest.fn().mockResolvedValue(null) };
      const mockTx = txWith({
        status: WorkshopOrderStatus.INTAKE,
        site_id: 'site-1',
      });

      await ensureOrderInProgress(mockTx, store, tenantId, 'order-1');

      expect(mockTx.workshopOrder.updateMany).toHaveBeenCalledWith({
        where: expect.objectContaining({ id: 'order-1', tenant_id: tenantId }),
        data: {
          status: WorkshopOrderStatus.IN_PROGRESS,
          reschedule_notice_from_start_at: null,
        },
      });
      expect(store.appendInTx).toHaveBeenCalledWith(
        mockTx,
        expect.objectContaining({
          eventType: 'workshop_order.status_changed.v1',
          siteId: 'site-1',
          entityId: 'order-1',
          payload: { from_status: 'INTAKE', to_status: 'IN_PROGRESS' },
        }),
      );
    });

    it('still moves an order without a site, but writes no event', async () => {
      const store = { appendInTx: jest.fn() };
      const mockTx = txWith(null);

      await ensureOrderInProgress(mockTx, store, tenantId, 'order-1');

      expect(mockTx.workshopOrder.updateMany).toHaveBeenCalledTimes(1);
      expect(store.appendInTx).not.toHaveBeenCalled();
    });

    it('emits nothing when another request moved the order first', async () => {
      const store = { appendInTx: jest.fn() };
      const mockTx = txWith(
        { status: WorkshopOrderStatus.INTAKE, site_id: 'site-1' },
        0,
      );

      await ensureOrderInProgress(mockTx, store, tenantId, 'order-1');

      expect(store.appendInTx).not.toHaveBeenCalled();
    });

    it('refuses work on a cancelled order (AUT-1159)', async () => {
      const store = { appendInTx: jest.fn() };
      const mockTx = txWith(
        { status: WorkshopOrderStatus.CANCELLED, site_id: 'site-1' },
        0,
      );

      await expect(
        ensureOrderInProgress(mockTx, store, tenantId, 'order-1'),
      ).rejects.toThrow(ConflictException);
      expect(mockTx.workshopOrder.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            NOT: {
              status: {
                in: expect.arrayContaining([WorkshopOrderStatus.CANCELLED]),
              },
            },
          }),
        }),
      );
      expect(store.appendInTx).not.toHaveBeenCalled();
    });
  });

  describe('completeLaborAndTask open parts', () => {
    it('throws MECHANIC_TASK_PARTS_OPEN naming the open part and scopes queries by tenant', async () => {
      const lineFindMany = jest.fn().mockResolvedValue([
        {
          id: 'li-1',
          description: 'Oil Filter – Continental',
          quantity: '2.000',
          catalog_item_id: 'cat-1',
          part_execution_status: 'PENDING_PICK',
        },
        {
          id: 'li-2',
          description: 'Engine oil',
          quantity: '1.000',
          catalog_item_id: 'cat-2',
          part_execution_status: 'CONSUMED',
        },
      ]);
      const reservationFindMany = jest.fn().mockResolvedValue([]);
      const mockTx = {
        $queryRaw: jest.fn().mockResolvedValue([]),
        $executeRaw: jest.fn().mockResolvedValue(1),
        workshopInspectionItem: { findMany: jest.fn().mockResolvedValue([]) },
        workshopOrder: { findFirst: jest.fn().mockResolvedValue(null) },
        workshopTaskLineItem: { findMany: lineFindMany },
        partsReservation: { findMany: reservationFindMany },
      } as unknown as Prisma.TransactionClient;

      const attempt = completeLaborAndTask(
        mockTx,
        { completeStockPrep: jest.fn() } as unknown as VehicleLedgerService,
        mockStore,
        {
          tenantId,
          siteId: 'site-1',
          taskId,
          orderId: 'order-1',
          openEntryId: null,
        },
      );
      await expect(attempt).rejects.toMatchObject({
        status: 409,
        response: {
          code: 'MECHANIC_TASK_PARTS_OPEN',
          parts: 'Oil Filter – Continental ×2',
        },
      });
      expect(lineFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ tenant_id: tenantId }),
        }),
      );
      expect(reservationFindMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ tenant_id: tenantId }),
        }),
      );
    });
  });

  describe('completeLaborAndTask open part request (AUT-2506)', () => {
    it('throws TASK_HAS_OPEN_PART_REQUEST for an open free-text request', async () => {
      const mockTx = {
        $queryRaw: jest.fn().mockResolvedValue([]),
        $executeRaw: jest.fn().mockResolvedValue(1),
        workshopInspectionItem: { findMany: jest.fn().mockResolvedValue([]) },
        workshopOrder: { findFirst: jest.fn().mockResolvedValue(null) },
        workshopTaskLineItem: {
          findMany: jest.fn().mockResolvedValue([
            {
              id: 'li-9',
              item_no: '',
              description: 'Wischerblatt',
              quantity: '1.000',
              catalog_item_id: null,
              part_execution_status: 'REQUESTED',
            },
          ]),
        },
        partsReservation: { findMany: jest.fn().mockResolvedValue([]) },
      } as unknown as Prisma.TransactionClient;

      await expect(
        completeLaborAndTask(
          mockTx,
          { completeStockPrep: jest.fn() } as unknown as VehicleLedgerService,
          mockStore,
          {
            tenantId,
            siteId: 'site-1',
            taskId,
            orderId: 'order-1',
            openEntryId: null,
          },
        ),
      ).rejects.toMatchObject({
        status: 409,
        response: {
          code: 'TASK_HAS_OPEN_PART_REQUEST',
          parts: 'Wischerblatt ×1',
        },
      });
    });
  });

  describe('completeLaborAndTask', () => {
    it.each([
      [0, 1],
      [1, 0],
    ])(
      'reads %i open sibling tasks under the tenant-keyed order lock and completes the order %i times (AUT-3188)',
      async (openOtherTasks, orderUpdates) => {
        const executeRaw = jest.fn().mockResolvedValue(1);
        const count = jest.fn().mockResolvedValue(openOtherTasks);
        const orderUpdate = jest.fn().mockResolvedValue({ count: 0 });
        const tx = {
          $queryRaw: jest.fn().mockResolvedValue([]),
          $executeRaw: executeRaw,
          workshopInspectionItem: { findMany: jest.fn().mockResolvedValue([]) },
          workshopTaskLineItem: { findMany: jest.fn().mockResolvedValue([]) },
          partsReservation: { findMany: jest.fn().mockResolvedValue([]) },
          workshopEstimate: { findFirst: jest.fn().mockResolvedValue(null) },
          workshopTask: {
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
            count,
          },
          workshopOrder: {
            updateMany: orderUpdate,
            // AUT-4621: asked when the completing write matched nothing.
            findFirst: jest
              .fn()
              .mockResolvedValue({ car_with_customer_since: null }),
          },
        } as unknown as Prisma.TransactionClient;

        await completeLaborAndTask(
          tx,
          { completeStockPrep: jest.fn() } as unknown as VehicleLedgerService,
          mockStore,
          {
            tenantId,
            siteId: 'site-1',
            taskId,
            orderId: 'order-1',
            openEntryId: null,
          },
        );

        expect(executeRaw.mock.calls[0][1]).toBe(
          `workshop_order_completion:${tenantId}:order-1`,
        );
        expect(executeRaw.mock.invocationCallOrder[0]).toBeLessThan(
          count.mock.invocationCallOrder[0],
        );
        expect(count).toHaveBeenCalledWith({
          where: {
            tenant_id: tenantId,
            workshop_order_id: 'order-1',
            id: { not: taskId },
            status: { not: WorkshopTaskStatus.DONE },
          },
        });
        expect(orderUpdate).toHaveBeenCalledTimes(orderUpdates);
      },
    );

    it.each([
      ['cancelled', { status: 'CANCELLED', aborted_at: null }],
      ['stopped', { status: 'COMPLETED', aborted_at: new Date() }],
    ])(
      'refuses the completion on a %s order and writes nothing (AUT-3202)',
      async (_name, order) => {
        const taskUpdate = jest.fn();
        const tx = {
          $queryRaw: jest.fn().mockResolvedValue([]),
          workshopOrder: { findFirst: jest.fn().mockResolvedValue(order) },
          workshopTask: { updateMany: taskUpdate },
        } as unknown as Prisma.TransactionClient;

        await expect(
          completeLaborAndTask(
            tx,
            { completeStockPrep: jest.fn() } as unknown as VehicleLedgerService,
            mockStore,
            {
              tenantId,
              siteId: 'site-1',
              taskId,
              orderId: 'order-1',
              openEntryId: null,
            },
          ),
        ).rejects.toMatchObject({ status: 409 });
        expect(taskUpdate).not.toHaveBeenCalled();
      },
    );

    it('closes labor entry if open and marks task DONE', async () => {
      const mockTx = {
        $queryRaw: jest.fn().mockResolvedValue([]),
        $executeRaw: jest.fn().mockResolvedValue(1),
        workshopInspectionItem: { findMany: jest.fn().mockResolvedValue([]) },
        workshopTaskLineItem: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        partsReservation: {
          findMany: jest.fn().mockResolvedValue([]),
        },
        laborEntry: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        workshopTask: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          count: jest.fn().mockResolvedValue(0),
        },
        workshopOrder: {
          findFirst: jest.fn().mockResolvedValue(null),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        workshopEstimate: { findFirst: jest.fn().mockResolvedValue(null) },
        vehicleNotice: { findMany: jest.fn().mockResolvedValue([]) },
      } as unknown as Prisma.TransactionClient;

      const mockVehicleLedger = {
        completeStockPrep: jest.fn().mockResolvedValue(undefined),
      } as unknown as VehicleLedgerService;

      await completeLaborAndTask(mockTx, mockVehicleLedger, mockStore, {
        tenantId,
        siteId: 'site-1',
        taskId,
        orderId: 'order-1',
        openEntryId: 'entry-1',
      });

      expect(mockTx.laborEntry.updateMany).toHaveBeenCalled();
      expect(mockTx.workshopTask.updateMany).toHaveBeenCalled();
      expect(mockTx.workshopOrder.updateMany).toHaveBeenCalled();
      expect(mockVehicleLedger.completeStockPrep).toHaveBeenCalledWith(
        mockTx,
        tenantId,
        'order-1',
        'site-1',
      );
    });

    it('completes an order without a site and writes no event', async () => {
      const store = { appendInTx: jest.fn() };
      const mockTx = {
        $queryRaw: jest.fn().mockResolvedValue([]),
        $executeRaw: jest.fn().mockResolvedValue(1),
        workshopInspectionItem: { findMany: jest.fn().mockResolvedValue([]) },
        workshopTaskLineItem: { findMany: jest.fn().mockResolvedValue([]) },
        partsReservation: { findMany: jest.fn().mockResolvedValue([]) },
        laborEntry: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
        workshopTask: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          count: jest.fn().mockResolvedValue(0),
        },
        workshopOrder: {
          findFirst: jest.fn().mockResolvedValue(null),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        workshopEstimate: { findFirst: jest.fn().mockResolvedValue(null) },
        vehicleNotice: { findMany: jest.fn().mockResolvedValue([]) },
      } as unknown as Prisma.TransactionClient;

      await completeLaborAndTask(
        mockTx,
        { completeStockPrep: jest.fn() } as unknown as VehicleLedgerService,
        store,
        {
          tenantId,
          siteId: '',
          taskId,
          orderId: 'order-1',
          openEntryId: null,
        },
      );

      expect(mockTx.workshopOrder.updateMany).toHaveBeenCalled();
      expect(store.appendInTx).not.toHaveBeenCalled();
    });

    it('emits the completed status event with the order site', async () => {
      const store = { appendInTx: jest.fn() };
      const mockTx = {
        $queryRaw: jest.fn().mockResolvedValue([]),
        $executeRaw: jest.fn().mockResolvedValue(1),
        workshopInspectionItem: { findMany: jest.fn().mockResolvedValue([]) },
        workshopTaskLineItem: { findMany: jest.fn().mockResolvedValue([]) },
        partsReservation: { findMany: jest.fn().mockResolvedValue([]) },
        laborEntry: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
        workshopTask: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          count: jest.fn().mockResolvedValue(0),
        },
        workshopOrder: {
          findFirst: jest.fn().mockResolvedValue(null),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        workshopEstimate: { findFirst: jest.fn().mockResolvedValue(null) },
        vehicleNotice: { findMany: jest.fn().mockResolvedValue([]) },
      } as unknown as Prisma.TransactionClient;

      await completeLaborAndTask(
        mockTx,
        { completeStockPrep: jest.fn() } as unknown as VehicleLedgerService,
        store,
        {
          tenantId,
          siteId: 'site-1',
          taskId,
          orderId: 'order-1',
          openEntryId: null,
        },
      );

      expect(store.appendInTx).toHaveBeenCalledWith(
        mockTx,
        expect.objectContaining({
          siteId: 'site-1',
          payload: { from_status: 'IN_PROGRESS', to_status: 'COMPLETED' },
        }),
      );
    });

    it('closes the planned campaign notice when the mechanic completes the last task (audited)', async () => {
      const planned = {
        id: 'notice-1',
        tenant_id: tenantId,
        vehicle_id: 'vehicle-1',
        type: 'CAMPAIGN',
        title: 'Airbag inflator',
        external_ref: 'CAMP-1',
        due_date: null,
        status: 'OPEN',
        resolved_at: null,
        resolved_workshop_order_id: 'order-1',
      };
      const mockTx = {
        $queryRaw: jest.fn().mockResolvedValue([]),
        $executeRaw: jest.fn().mockResolvedValue(1),
        workshopInspectionItem: { findMany: jest.fn().mockResolvedValue([]) },
        workshopTaskLineItem: { findMany: jest.fn().mockResolvedValue([]) },
        partsReservation: { findMany: jest.fn().mockResolvedValue([]) },
        workshopEstimate: { findFirst: jest.fn().mockResolvedValue(null) },
        laborEntry: { updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
        workshopTask: {
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          count: jest.fn().mockResolvedValue(0),
          findMany: jest
            .fn()
            .mockResolvedValue([{ title: 'CAMP-1: Airbag inflator' }]),
        },
        workshopOrder: {
          findFirst: jest.fn().mockResolvedValue(null),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        vehicleNotice: {
          findMany: jest.fn().mockResolvedValue([planned]),
          updateMany: jest.fn().mockResolvedValue({ count: 1 }),
        },
        auditLog: { create: jest.fn() },
      } as unknown as Prisma.TransactionClient;
      const mockVehicleLedger = {
        completeStockPrep: jest.fn().mockResolvedValue(undefined),
      } as unknown as VehicleLedgerService;

      await completeLaborAndTask(mockTx, mockVehicleLedger, mockStore, {
        tenantId,
        siteId: 'site-1',
        taskId,
        orderId: 'order-1',
        openEntryId: 'entry-1',
      });

      expect(
        (mockTx.vehicleNotice.updateMany as jest.Mock).mock.calls[0][0].data
          .status,
      ).toBe('DONE');
      expect(mockTx.auditLog.create).toHaveBeenCalledTimes(1);
    });
  });
});

describe('completeLaborAndTask estimate gate (AUT-2405)', () => {
  const buildTx = (
    versions: Array<{ status: string }>,
    acknowledged = false,
    openOtherTasks = 0,
  ) => {
    const taskUpdate = jest.fn().mockResolvedValue({ count: 1 });
    const orderUpdate = jest.fn().mockResolvedValue({ count: 0 });
    const laborUpdate = jest.fn().mockResolvedValue({ count: 1 });
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([]),
      $executeRaw: jest.fn().mockResolvedValue(1),
      workshopInspectionItem: { findMany: jest.fn().mockResolvedValue([]) },
      workshopTaskLineItem: { findMany: jest.fn().mockResolvedValue([]) },
      partsReservation: { findMany: jest.fn().mockResolvedValue([]) },
      workshopEstimate: {
        findFirst: jest
          .fn()
          .mockResolvedValue({ estimate_number: 'KV-2026-0004', versions }),
      },
      auditLog: {
        findFirst: jest
          .fn()
          .mockResolvedValue(acknowledged ? { id: 'a1' } : null),
      },
      laborEntry: { updateMany: laborUpdate },
      workshopTask: {
        updateMany: taskUpdate,
        count: jest.fn().mockResolvedValue(openOtherTasks),
      },
      // AUT-3871: an approved version without a snapshot has nothing to compare the order with.
      workshopEstimateVersion: {
        findFirst: jest.fn().mockResolvedValue({ snapshot: null }),
      },
      workshopOrder: {
        updateMany: orderUpdate,
        findFirst: jest.fn().mockResolvedValue(null),
      },
    } as unknown as Prisma.TransactionClient;
    return { tx, taskUpdate, orderUpdate, laborUpdate };
  };
  const params = {
    tenantId: 'tenant-1',
    siteId: 'site-1',
    taskId: 'task-1',
    orderId: 'order-1',
    openEntryId: 'entry-1',
  };
  const ledger = {
    completeStockPrep: jest.fn(),
  } as unknown as VehicleLedgerService;
  const store = { appendInTx: jest.fn().mockResolvedValue(null) };

  it('rejects the last task while the estimate is only a draft and touches nothing', async () => {
    const { tx, taskUpdate, orderUpdate, laborUpdate } = buildTx([
      { status: 'DRAFT' },
    ]);
    await expect(
      completeLaborAndTask(tx, ledger, store, params),
    ).rejects.toMatchObject({
      status: 409,
      response: { code: 'WORKSHOP_ESTIMATE_NOT_APPROVED' },
    });
    expect(taskUpdate).not.toHaveBeenCalled();
    expect(orderUpdate).not.toHaveBeenCalled();
    expect(laborUpdate).not.toHaveBeenCalled();
  });

  it.each([
    ['the estimate is approved', [{ status: 'APPROVED' }], false, 0],
    ['an advisor recorded a reason before', [{ status: 'DRAFT' }], true, 0],
    ['other tasks are still open', [{ status: 'DRAFT' }], false, 1],
  ])(
    'completes the task when %s',
    async (_name, versions, acknowledged, openOtherTasks) => {
      const { tx, taskUpdate } = buildTx(
        versions,
        acknowledged,
        openOtherTasks,
      );
      await completeLaborAndTask(tx, ledger, store, params);
      expect(taskUpdate).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { status: WorkshopTaskStatus.DONE },
        }),
      );
    },
  );
});

describe('completeLaborAndTask with a required repair order (AUT-4909)', () => {
  it.each([
    ['refuses to complete a task that was never started', 'NOT_STARTED', true],
    ['completes a task that was already started', 'IN_PROGRESS', false],
  ])('%s', async (_name, status, refused) => {
    const none = { findFirst: jest.fn().mockResolvedValue(null) };
    const taskUpdate = jest.fn().mockResolvedValue({ count: 1 });
    const tx = {
      $queryRaw: jest.fn().mockResolvedValue([{ status }]),
      $executeRaw: jest.fn().mockResolvedValue(1),
      workshopInspectionItem: { findMany: jest.fn().mockResolvedValue([]) },
      workshopTaskLineItem: { findMany: jest.fn().mockResolvedValue([]) },
      partsReservation: { findMany: jest.fn().mockResolvedValue([]) },
      workshopTask: {
        ...none,
        updateMany: taskUpdate,
        count: jest.fn().mockResolvedValue(1),
      },
      workshopRepairOrder: none,
      workshopEstimateVersion: none,
      laborEntry: none,
      workshopOrder: {
        findFirst: jest.fn().mockResolvedValue({
          status: WorkshopOrderStatus.INTAKE,
          purpose: 'CUSTOMER_REPAIR',
          repair_order_waived_at: null,
          site: { legal_entity: { repair_order_requirement: 'REQUIRED' } },
        }),
      },
    } as unknown as Prisma.TransactionClient;

    const attempt = completeLaborAndTask(
      tx,
      {} as VehicleLedgerService,
      { appendInTx: jest.fn() },
      {
        tenantId: 'tenant-1',
        siteId: 'site-1',
        taskId: 'task-1',
        orderId: 'order-1',
        openEntryId: null,
      },
    );

    if (refused) {
      await expect(attempt).rejects.toMatchObject({
        response: { code: 'WORKSHOP_REPAIR_ORDER_REQUIRED' },
      });
      expect(taskUpdate).not.toHaveBeenCalled();
    } else {
      await attempt;
      expect(taskUpdate).toHaveBeenCalled();
    }
  });
});
