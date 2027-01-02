import { pricedCatalogRows } from '../parts-pricing/parts-pricing.spec.support.js';
import type { DomainEventStoreService } from '../domain-event-store/domain-event-store.service.js';
import {
  ConflictException,
  HttpException,
  NotFoundException,
  UnprocessableEntityException,
} from '@nestjs/common';
import {
  LaborPauseReason,
  NotificationChannel,
  NotificationEventType,
  Prisma,
  WorkshopLineItemType,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import type { AtpService } from '../inventory/atp.service.js';
import type { SiteContextService } from '../common/services/site-context.service.js';
import type { NotificationOutboxService } from '../notifications/notification-outbox.service.js';
import type { PushNotifierService } from '../push/push-notifier.service.js';
import { asFake } from '../invoices/invoice-fixtures.spec.support.js';
import { MechanicExecutionService } from './mechanic-execution.service.js';
import {
  MECHANIC_ID,
  ORDER_ID,
  TASK_ID,
  TENANT_ID,
  mockNotificationOutbox,
  mockPrisma,
  mockRealtimeService,
  mockTenantContext,
  mockVehicleLedger,
  mockSiteAccess,
} from './mechanic.spec.support.js';
import { LAST_PAUSE_SELECT } from './mechanic-last-pause.js';

/** The error body a client would see: code plus text, which must never carry ids or a generic HTTP_* code. */
async function conflictBody(
  run: Promise<unknown>,
): Promise<{ code: string; message: string }> {
  const error = await run.catch((e: unknown) => e);
  const body = (error as HttpException).getResponse() as {
    code: string;
    message: string;
  };
  expect(body.code).not.toMatch(/^HTTP_/);
  expect(body.message).not.toMatch(
    /[0-9a-f]{8}-[0-9a-f]{4}|mechanic-1|task-1/i,
  );
  return body;
}

describe('MechanicExecutionService', () => {
  let findSiteId: jest.Mock;
  const mockAtp = { reserveOnHand: jest.fn() };
  let service: MechanicExecutionService;
  let pushNotifier: { enqueueInTx: jest.Mock; wakeUp: jest.Mock };

  beforeEach(() => {
    jest.resetAllMocks();
    (mockPrisma.partsReservation.findMany as jest.Mock).mockResolvedValue([]);
    (mockPrisma.workshopInspectionItem.findMany as jest.Mock).mockResolvedValue(
      [],
    );
    (mockPrisma.workshopOrder.findFirst as jest.Mock).mockResolvedValue({
      status: 'INTAKE',
      site_id: 'site-1',
      tasks: [],
    });
    (mockPrisma.catalogItem.findMany as jest.Mock).mockImplementation(
      (args?: { where?: { id?: { in?: string[] } } }) =>
        Promise.resolve(pricedCatalogRows(args?.where, '12.50')),
    );
    // Clocked in by default (AUT-1492); the attendance tests below override it.
    (mockPrisma.attendanceEvent.findFirst as jest.Mock).mockResolvedValue({
      type: 'CLOCK_IN',
      occurred_at: new Date('2020-01-01T07:00:00Z'),
    });
    (mockPrisma.leaveRequest.findMany as jest.Mock).mockResolvedValue([]);
    (mockPrisma.site.findFirst as jest.Mock).mockResolvedValue({
      timezone: 'Europe/Vienna',
    });
    (mockPrisma.laborEntry.findMany as jest.Mock).mockResolvedValue([]);
    (mockPrisma.workshopMedia.findMany as jest.Mock).mockResolvedValue([]);
    (mockPrisma.agentProposal.findMany as jest.Mock).mockResolvedValue([]);
    process.env.WORKSHOP_MEDIA_BUCKET = 'workshop-media-bucket';
    pushNotifier = {
      enqueueInTx: jest.fn().mockResolvedValue(['push-row-1']),
      wakeUp: jest.fn().mockResolvedValue(undefined),
    };
    findSiteId = jest.fn().mockResolvedValue('site-1');
    service = new MechanicExecutionService(
      mockPrisma,
      mockTenantContext,
      mockRealtimeService,
      asFake<NotificationOutboxService>(mockNotificationOutbox),
      mockVehicleLedger,
      {
        getSiteId: jest.fn().mockResolvedValue('site-1'),
        findSiteId,
      } as unknown as SiteContextService,
      asFake<PushNotifierService>(pushNotifier),
      asFake<AtpService>(mockAtp),
      asFake<DomainEventStoreService>({
        appendInTx: jest.fn().mockResolvedValue(null),
      }),
      mockSiteAccess,
    );
    (mockTenantContext.getAuthenticatedUser as jest.Mock).mockReturnValue({
      userId: 'user-1',
      email: 'tech@workshop.at',
      tenantId: TENANT_ID,
      role: 'TECH',
    });
    (mockTenantContext.getTenantId as jest.Mock).mockResolvedValue(TENANT_ID);
    (mockPrisma.$transaction as jest.Mock).mockImplementation(
      (fn: (tx: typeof mockPrisma) => Promise<unknown>) => fn(mockPrisma),
    );
  });

  // ─── getMechanicQueue ────────────────────────────────────────────────────

  describe('getMechanicQueue() with two member sites (AUT-3193)', () => {
    const siteTask = (id: string, siteId: string, name: string) => ({
      id,
      title: id,
      status: WorkshopTaskStatus.NOT_STARTED,
      sequence: 1,
      scheduled_date: null,
      updatedAt: new Date(),
      workshop_order_id: `order-${id}`,
      workshop_order: {
        id: `order-${id}`,
        site_id: siteId,
        site: { name },
        order_number: `WO-${id}`,
        vehicle: { id: 'v', make: 'VW', model: 'Golf', year: 2020 },
      },
      bay: null,
      line_items: [],
    });
    const tasks = [
      siteTask('graz', 'site-2', 'Graz'),
      siteTask('wien', 'site-1', 'Wien'),
    ];

    beforeEach(() => {
      (mockPrisma.workshopTask.findMany as jest.Mock).mockResolvedValue(tasks);
    });
    const memberOf = (...siteIds: string[]) =>
      jest.spyOn(mockSiteAccess, 'memberSiteIds').mockResolvedValue(siteIds);
    afterEach(() => jest.restoreAllMocks());

    it('names each site and puts the active site first', async () => {
      memberOf('site-1', 'site-2');

      const result = await service.getMechanicQueue(MECHANIC_ID);

      expect(result.map((item) => [item.taskId, item.siteName])).toEqual([
        ['wien', 'Wien'],
        ['graz', 'Graz'],
      ]);
      const call = (mockPrisma.workshopTask.findMany as jest.Mock).mock
        .calls[0][0];
      expect(call.where.tenant_id).toBe(TENANT_ID);
      expect(call.where.workshop_order.site_id).toEqual({
        in: ['site-1', 'site-2'],
      });
      expect(call.include.workshop_order.include.site).toEqual({
        select: { timezone: true, name: true },
      });
    });

    it('keeps the queue order when there is no active site', async () => {
      memberOf('site-1', 'site-2');
      findSiteId.mockResolvedValue(null);

      const result = await service.getMechanicQueue(MECHANIC_ID);

      expect(result.map((item) => item.taskId)).toEqual(['graz', 'wien']);
    });

    it('does not load site names or reorder with a single member site', async () => {
      memberOf('site-1');

      await service.getMechanicQueue(MECHANIC_ID);

      const call = (mockPrisma.workshopTask.findMany as jest.Mock).mock
        .calls[0][0];
      expect(call.include.workshop_order.include.site).toEqual({
        select: { timezone: true },
      });
      expect(findSiteId).not.toHaveBeenCalled();
    });
  });

  describe('getMechanicQueue()', () => {
    const makeTask = (overrides: Record<string, unknown> = {}) => ({
      id: TASK_ID,
      title: 'Oil change',
      status: WorkshopTaskStatus.NOT_STARTED,
      mechanic_notes: null,
      mechanic_id: MECHANIC_ID,
      bay_id: null,
      sequence: 1,
      scheduled_date: null,
      createdAt: new Date('2026-01-01T08:00:00Z'),
      updatedAt: new Date('2026-01-01T09:00:00Z'),
      workshop_order: {
        site_id: 'site-1',
        id: ORDER_ID,
        order_number: 'WO-2026-0001',
        status: WorkshopOrderStatus.INTAKE,
        mechanic_id: null,
        bay_id: null,
        reported_issue: 'Check engine light',
        vehicle: {
          id: 'vehicle-1',
          make: 'VW',
          model: 'Golf',
          year: 2020,
          plate: 'W-TEST-1',
        },
      },
      bay: null,
      line_items: [],
      ...overrides,
    });

    it('returns mapped queue items from findMany result', async () => {
      (mockPrisma.workshopTask.findMany as jest.Mock).mockResolvedValue([
        makeTask(),
      ]);

      const result = await service.getMechanicQueue(MECHANIC_ID);

      expect(result).toHaveLength(1);
      expect(result[0]).toMatchObject({
        taskId: TASK_ID,
        taskTitle: 'Oil change',
        taskStatus: WorkshopTaskStatus.NOT_STARTED,
        orderId: ORDER_ID,
        orderNumber: 'WO-2026-0001',
        reportedComplaint: 'Check engine light',
        vehicle: {
          id: 'vehicle-1',
          make: 'VW',
          model: 'Golf',
          year: 2020,
          plate: 'W-TEST-1',
        },
        bay: null,
        sequence: 1,
        scheduledDate: null,
        partLines: [],
      });
    });

    it('returns empty array when no tasks match', async () => {
      (mockPrisma.workshopTask.findMany as jest.Mock).mockResolvedValue([]);

      const result = await service.getMechanicQueue(MECHANIC_ID);

      expect(result).toEqual([]);
    });

    it('marks a task whose newest finding was answered (AUT-3196)', async () => {
      (mockPrisma.workshopTask.findMany as jest.Mock).mockResolvedValue([
        makeTask(),
        makeTask({ id: 'task-2' }),
      ]);
      (mockPrisma.agentProposal.findMany as jest.Mock).mockResolvedValueOnce([
        { status: 'REJECTED', payload_json: { workshop_task_id: TASK_ID } },
        { status: 'PENDING', payload_json: { workshop_task_id: 'task-2' } },
        { status: 'EXECUTED', payload_json: { workshop_task_id: 'task-2' } },
      ]);

      const result = await service.getMechanicQueue(MECHANIC_ID);

      expect(
        result.map((item) => [item.taskId, item.findingAnswered]),
      ).toEqual([
        [TASK_ID, true],
        ['task-2', false],
      ]);
    });

    it('scopes query to tenant_id and excludes DONE tasks', async () => {
      (mockPrisma.workshopTask.findMany as jest.Mock).mockResolvedValue([]);

      await service.getMechanicQueue(MECHANIC_ID);

      const call = (mockPrisma.workshopTask.findMany as jest.Mock).mock
        .calls[0][0];
      expect(call.where.tenant_id).toBe(TENANT_ID);
      expect(call.where.status).toEqual({
        not: WorkshopTaskStatus.DONE,
      });
    });

    it('includes vehicle via workshop_order and line_items in the query', async () => {
      (mockPrisma.workshopTask.findMany as jest.Mock).mockResolvedValue([]);

      await service.getMechanicQueue(MECHANIC_ID);

      const call = (mockPrisma.workshopTask.findMany as jest.Mock).mock
        .calls[0][0];
      expect(call.include.workshop_order).toBeDefined();
      expect(call.include.workshop_order.include.vehicle).toBeDefined();
      expect(call.include.line_items).toBeDefined();
      expect(call.include.line_items.where).toEqual({
        type: WorkshopLineItemType.PART,
      });
    });

    it('adds the latest pause to the card from one tenant-scoped read (AUT-3200)', async () => {
      (mockPrisma.workshopTask.findMany as jest.Mock).mockResolvedValue([
        makeTask({ status: WorkshopTaskStatus.PAUSED }),
      ]);
      (mockPrisma.laborEntry.findMany as jest.Mock).mockResolvedValue([
        {
          workshop_task_id: TASK_ID,
          employee_id: MECHANIC_ID,
          ended_at: new Date('2026-05-01T08:00:00.000Z'),
          pause_reason: 'OTHER',
          pause_note: 'rechte Seite fehlt noch',
          employee: { name: 'Me' },
        },
      ]);

      const result = await service.getMechanicQueue(MECHANIC_ID);

      expect(mockPrisma.laborEntry.findMany).toHaveBeenCalledWith({
        where: { tenant_id: TENANT_ID, workshop_task_id: { in: [TASK_ID] } },
        select: LAST_PAUSE_SELECT,
      });
      expect(result[0].lastPause).toEqual({
        reason: 'OTHER',
        note: 'rechte Seite fehlt noch',
        pausedAt: '2026-05-01T08:00:00.000Z',
        predecessorName: null,
      });
    });

    it('loads only the requesting mechanic open labor entry and exposes its start', async () => {
      const startedAt = new Date('2026-09-10T08:12:00.000Z');
      (mockPrisma.workshopTask.findMany as jest.Mock).mockResolvedValue([
        makeTask({ labor_entries: [{ started_at: startedAt }] }),
      ]);

      const result = await service.getMechanicQueue(MECHANIC_ID);

      const call = (mockPrisma.workshopTask.findMany as jest.Mock).mock
        .calls[0][0];
      expect(call.include.labor_entries.where).toEqual({
        employee_id: MECHANIC_ID,
        ended_at: null,
      });
      expect(result[0].hasOpenLaborEntry).toBe(true);
      expect(result[0].laborStartedAt).toEqual(startedAt);
    });

    it('does not expose customer PII fields in the response', async () => {
      (mockPrisma.workshopTask.findMany as jest.Mock).mockResolvedValue([
        makeTask(),
      ]);

      const result = await service.getMechanicQueue(MECHANIC_ID);
      const item: object = result[0];

      expect(item).not.toHaveProperty('customer');
      expect(item).not.toHaveProperty('email');
      expect(item).not.toHaveProperty('phone');
      expect(item).not.toHaveProperty('address_street');
    });

    it('does not expose financial fields in the response', async () => {
      (mockPrisma.workshopTask.findMany as jest.Mock).mockResolvedValue([
        makeTask(),
      ]);

      const result = await service.getMechanicQueue(MECHANIC_ID);
      const item: object = result[0];

      expect(item).not.toHaveProperty('unitPrice');
      expect(item).not.toHaveProperty('internalCostRate');
      expect(item).not.toHaveProperty('standardAw');
      expect(item).not.toHaveProperty('invoice');
    });

    it('dates every task by the order appointment, not by the stored task date (AUT-3194)', async () => {
      const task = makeTask();
      (mockPrisma.workshopTask.findMany as jest.Mock).mockResolvedValue([
        makeTask({
          scheduled_date: new Date('2026-04-28T00:00:00.000Z'),
          workshop_order: {
            ...task.workshop_order,
            scheduled_start_at: new Date('2026-04-30T07:00:00.000Z'),
          },
        }),
      ]);

      const result = await service.getMechanicQueue(MECHANIC_ID);

      expect(result[0].scheduledDate).toBe('2026-04-30');
      const call = (mockPrisma.workshopTask.findMany as jest.Mock).mock
        .calls[0][0];
      expect(call.include.workshop_order.include.site).toEqual({
        select: { timezone: true },
      });
    });
  });

  // ─── getMechanicTaskDetail ───────────────────────────────────────────────

  describe('getMechanicTaskDetail()', () => {
    const makeFullTask = (overrides: Record<string, unknown> = {}) => ({
      id: TASK_ID,
      title: 'Brake service',
      status: WorkshopTaskStatus.IN_PROGRESS,
      mechanic_notes: 'Front pads worn',
      mechanic_id: MECHANIC_ID,
      bay_id: null,
      sequence: 2,
      scheduled_date: null,
      createdAt: new Date('2026-01-01T08:00:00Z'),
      updatedAt: new Date('2026-01-01T10:00:00Z'),
      workshop_order: {
        site_id: 'site-1',
        id: ORDER_ID,
        order_number: 'WO-2026-0002',
        status: WorkshopOrderStatus.IN_PROGRESS,
        mechanic_id: null,
        bay_id: null,
        reported_issue: 'Squeaking noise',
        odometer: 75000,
        vehicle: {
          id: 'vehicle-2',
          make: 'BMW',
          model: 'X3',
          year: 2021,
          vin: 'ABC123',
          plate: 'W-BMW-1',
        },
      },
      bay: null,
      line_items: [],
      ...overrides,
    });

    it('marks open part lines and blockedByParts from the completion gate', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeFullTask({
          line_items: [
            {
              id: 'li-open',
              type: 'PART',
              item_no: 'OF-1',
              description: 'Oil Filter',
              quantity: 2,
              part_execution_status: 'PENDING_PICK',
              catalog_item_id: 'cat-1',
            },
          ],
        }),
      );
      (mockPrisma.laborEntry.findFirst as jest.Mock).mockResolvedValue(null);

      const detail = await service.getMechanicTaskDetail(MECHANIC_ID, TASK_ID);

      expect(detail.blockedByParts).toBe(true);
      expect(detail.lineItems[0].blocksCompletion).toBe(true);
      expect(mockPrisma.partsReservation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ tenant_id: TENANT_ID }),
        }),
      );
    });

    it('lists the mechanic-authorized task media ids', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeFullTask({ workshop_order_id: ORDER_ID }),
      );
      (mockPrisma.laborEntry.findFirst as jest.Mock).mockResolvedValue(null);
      (mockPrisma.workshopMedia.findMany as jest.Mock).mockResolvedValue([
        { id: 'media-1' },
        { id: 'media-2' },
      ]);

      const detail = await service.getMechanicTaskDetail(MECHANIC_ID, TASK_ID);

      expect(detail.mediaIds).toEqual(['media-1', 'media-2']);
      expect(mockPrisma.workshopMedia.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: TENANT_ID,
            workshop_task_id: TASK_ID,
          }),
        }),
      );
      // AUT-3208: no uploader filter, so a successor keeps the predecessor's photos.
      const [{ where }] = (mockPrisma.workshopMedia.findMany as jest.Mock).mock
        .calls[0] as [{ where: Record<string, unknown> }];
      expect(where).not.toHaveProperty('uploaded_by_employee_id');
    });

    it('keeps media already carried by a finding out of mediaIds (tenant-scoped)', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeFullTask({ workshop_order_id: ORDER_ID }),
      );
      (mockPrisma.laborEntry.findFirst as jest.Mock).mockResolvedValue(null);
      (mockPrisma.workshopMedia.findMany as jest.Mock).mockResolvedValue([
        { id: 'media-1' },
        { id: 'media-2' },
      ]);
      (mockPrisma.agentProposal.findMany as jest.Mock).mockResolvedValue([
        { payload_json: { finding: { media: [{ id: 'media-1' }] } } },
      ]);

      const detail = await service.getMechanicTaskDetail(MECHANIC_ID, TASK_ID);

      expect(detail.mediaIds).toEqual(['media-2']);
      expect(detail.sentMediaIds).toEqual(['media-1']);
      expect(mockPrisma.agentProposal.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ tenant_id: TENANT_ID }),
        }),
      );
    });

    it('throws NotFoundException when task does not exist', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(null);

      await expect(
        service.getMechanicTaskDetail(MECHANIC_ID, TASK_ID),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws NotFoundException (404) when task is not assigned to mechanic', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeFullTask({
          mechanic_id: 'other-mechanic',
          workshop_order: {
            site_id: 'site-1',
            id: ORDER_ID,
            order_number: 'WO-2026-0002',
            status: WorkshopOrderStatus.IN_PROGRESS,
            mechanic_id: 'other-mechanic',
            bay_id: null,
            reported_issue: null,
            odometer: 0,
            vehicle: {
              id: 'v1',
              make: 'VW',
              model: 'Golf',
              year: 2020,
              vin: null,
              plate: null,
            },
          },
        }),
      );

      await expect(
        service.getMechanicTaskDetail(MECHANIC_ID, TASK_ID),
      ).rejects.toThrow(NotFoundException);
    });

    it('returns task detail for task directly assigned to mechanic', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeFullTask(),
      );
      (mockPrisma.laborEntry.findFirst as jest.Mock).mockResolvedValue({
        id: 'open-entry-1',
      });

      const result = await service.getMechanicTaskDetail(MECHANIC_ID, TASK_ID);

      expect(result.taskId).toBe(TASK_ID);
      expect(result.taskTitle).toBe('Brake service');
      expect(result.taskStatus).toBe(WorkshopTaskStatus.IN_PROGRESS);
      expect(result.hasOpenLaborEntry).toBe(true);
      expect(result.mechanicNotes).toBe('Front pads worn');
      expect(result.odometer).toBe(75000);
    });

    it('exposes laborStartedAt and summed minutes across closed and open entries', async () => {
      jest.useFakeTimers().setSystemTime(new Date('2026-05-01T08:30:00.000Z'));
      try {
        (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
          makeFullTask(),
        );
        (mockPrisma.laborEntry.findFirst as jest.Mock).mockResolvedValue({
          id: 'open-entry-1',
          started_at: new Date('2026-05-01T08:12:00.000Z'),
        });
        (mockPrisma.laborEntry.findMany as jest.Mock).mockResolvedValue([
          {
            started_at: new Date('2026-04-30T10:00:28.000Z'),
            ended_at: new Date('2026-04-30T10:10:00.000Z'),
          },
          {
            started_at: new Date('2026-05-01T08:12:00.000Z'),
            ended_at: null,
          },
        ]);

        const result = await service.getMechanicTaskDetail(
          MECHANIC_ID,
          TASK_ID,
        );

        expect(result.laborStartedAt).toBe('2026-05-01T08:12:00.000Z');
        expect(result.laborMinutesTotal).toBe(28);
        expect(mockPrisma.laborEntry.findMany).toHaveBeenCalledWith({
          where: { tenant_id: TENANT_ID, workshop_task_id: TASK_ID },
          select: { started_at: true, ...LAST_PAUSE_SELECT },
        });
      } finally {
        jest.useRealTimers();
      }
    });

    it('returns null laborStartedAt and 0 minutes without labor entries', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeFullTask(),
      );
      (mockPrisma.laborEntry.findFirst as jest.Mock).mockResolvedValue(null);

      const result = await service.getMechanicTaskDetail(MECHANIC_ID, TASK_ID);

      expect(result.laborStartedAt).toBeNull();
      expect(result.laborMinutesTotal).toBe(0);
    });

    it('exposes hasOpenLaborEntry=false when mechanic has no open labor on IN_PROGRESS task', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeFullTask(),
      );
      (mockPrisma.laborEntry.findFirst as jest.Mock).mockResolvedValue(null);

      const result = await service.getMechanicTaskDetail(MECHANIC_ID, TASK_ID);

      expect(result.hasOpenLaborEntry).toBe(false);
      expect(mockPrisma.laborEntry.findFirst).toHaveBeenCalledWith({
        where: {
          tenant_id: TENANT_ID,
          workshop_task_id: TASK_ID,
          employee_id: MECHANIC_ID,
          ended_at: null,
        },
        select: { id: true, started_at: true },
      });
    });

    it('exposes the task the mechanic is running elsewhere', async () => {
      const startedAt = new Date('2026-03-01T08:12:00.000Z');
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeFullTask({ status: WorkshopTaskStatus.NOT_STARTED }),
      );
      (mockPrisma.laborEntry.findFirst as jest.Mock)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          started_at: startedAt,
          workshop_task: {
            id: 'task-running',
            title: 'Brake pads front',
            workshop_order: {
              site_id: 'site-1',
              order_number: 'WO-2026-0003',
              vehicle: { plate: 'W-7741UA' },
            },
          },
        });

      const result = await service.getMechanicTaskDetail(MECHANIC_ID, TASK_ID);

      expect(result.hasOpenLaborEntry).toBe(false);
      expect(result.runningTask).toEqual({
        taskId: 'task-running',
        taskTitle: 'Brake pads front',
        orderNumber: 'WO-2026-0003',
        plate: 'W-7741UA',
        startedAt,
      });
      expect(mockPrisma.laborEntry.findFirst).toHaveBeenLastCalledWith(
        expect.objectContaining({
          where: {
            tenant_id: TENANT_ID,
            employee_id: MECHANIC_ID,
            ended_at: null,
            workshop_task_id: { not: TASK_ID },
          },
        }),
      );
    });

    it('returns runningTask=null when nothing runs elsewhere', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeFullTask(),
      );
      (mockPrisma.laborEntry.findFirst as jest.Mock).mockResolvedValue(null);

      const result = await service.getMechanicTaskDetail(MECHANIC_ID, TASK_ID);

      expect(result.runningTask).toBeNull();
    });

    it('returns task detail when task is inherited from order assignment', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeFullTask({
          mechanic_id: null,
          workshop_order: {
            site_id: 'site-1',
            id: ORDER_ID,
            order_number: 'WO-2026-0002',
            status: WorkshopOrderStatus.IN_PROGRESS,
            mechanic_id: MECHANIC_ID,
            bay_id: null,
            reported_issue: 'Squeaking noise',
            odometer: 75000,
            vehicle: {
              id: 'vehicle-2',
              make: 'BMW',
              model: 'X3',
              year: 2021,
              vin: 'ABC123',
              plate: 'W-BMW-1',
            },
          },
        }),
      );

      const result = await service.getMechanicTaskDetail(MECHANIC_ID, TASK_ID);

      expect(result.taskId).toBe(TASK_ID);
      expect(result.orderId).toBe(ORDER_ID);
    });

    it('scopes task lookup by tenant_id', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeFullTask(),
      );

      await service.getMechanicTaskDetail(MECHANIC_ID, TASK_ID);

      const call = (mockPrisma.workshopTask.findFirst as jest.Mock).mock
        .calls[0][0];
      expect(call.where.tenant_id).toBe(TENANT_ID);
      expect(call.where.id).toBe(TASK_ID);
    });

    it('does not expose customer PII in the response', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeFullTask(),
      );

      const result = await service.getMechanicTaskDetail(MECHANIC_ID, TASK_ID);
      const item: object = result;

      expect(item).not.toHaveProperty('customer');
      expect(item).not.toHaveProperty('email');
      expect(item).not.toHaveProperty('phone');
    });

    it('does not expose financial fields in the response', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeFullTask(),
      );

      const result = await service.getMechanicTaskDetail(MECHANIC_ID, TASK_ID);
      const item: object = result;

      expect(item).not.toHaveProperty('unitPrice');
      expect(item).not.toHaveProperty('internalCostRate');
      expect(item).not.toHaveProperty('invoice');
    });
  });

  // ─── startTask ──────────────────────────────────────────────────────────

  describe('startTask()', () => {
    const makeStartableTask = (overrides: Record<string, unknown> = {}) => ({
      id: TASK_ID,
      title: 'Oil change',
      status: WorkshopTaskStatus.NOT_STARTED,
      mechanic_notes: null,
      mechanic_id: MECHANIC_ID,
      bay_id: null,
      sequence: 1,
      scheduled_date: null,
      workshop_order_id: ORDER_ID,
      createdAt: new Date('2026-01-01T08:00:00Z'),
      updatedAt: new Date('2026-01-01T09:00:00Z'),
      workshop_order: {
        site_id: 'site-1',
        id: ORDER_ID,
        order_number: 'WO-2026-0001',
        status: WorkshopOrderStatus.INTAKE,
        mechanic_id: null,
        bay_id: null,
        reported_issue: null,
        odometer: 50000,
        vehicle: {
          id: 'v1',
          make: 'VW',
          model: 'Golf',
          year: 2020,
          vin: null,
          plate: null,
        },
      },
      bay: null,
      line_items: [],
      ...overrides,
    });

    it('throws NotFoundException when task does not exist', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(null);

      await expect(service.startTask(MECHANIC_ID, TASK_ID)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws UnprocessableEntityException when task is DONE', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeStartableTask({ status: WorkshopTaskStatus.DONE }),
      );

      await expect(service.startTask(MECHANIC_ID, TASK_ID)).rejects.toThrow(
        UnprocessableEntityException,
      );
    });

    it('throws UnprocessableEntityException when task already has an active labor entry', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeStartableTask({ status: WorkshopTaskStatus.IN_PROGRESS }),
      );
      // First findFirst (task-scoped) returns an active entry on a running task → 422
      (mockPrisma.laborEntry.findFirst as jest.Mock).mockResolvedValueOnce({
        id: 'open-entry',
      });

      await expect(service.startTask(MECHANIC_ID, TASK_ID)).rejects.toThrow(
        UnprocessableEntityException,
      );
    });

    it('throws ConflictException when mechanic already has an open labor entry on a different task', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeStartableTask(),
      );
      // First findFirst (task-scoped) returns null, second (mechanic-scoped) returns entry → 409
      (mockPrisma.laborEntry.findFirst as jest.Mock)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'existing-entry',
          workshop_task: { status: WorkshopTaskStatus.IN_PROGRESS },
        });

      const body = await conflictBody(service.startTask(MECHANIC_ID, TASK_ID));
      expect(body).toMatchObject({ code: 'LABOR_ENTRY_ALREADY_OPEN' });
    });

    it('names the running task in runningTaskId, not in the text', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeStartableTask(),
      );
      (mockPrisma.laborEntry.findFirst as jest.Mock)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'existing-entry',
          workshop_task_id: 'other-task',
          workshop_task: { status: WorkshopTaskStatus.IN_PROGRESS },
        });

      const error = await service
        .startTask(MECHANIC_ID, TASK_ID)
        .catch((e: unknown) => e);
      expect((error as HttpException).getResponse()).toMatchObject({
        code: 'LABOR_ENTRY_ALREADY_OPEN',
        runningTaskId: 'other-task',
      });
    });

    it('answers 422 when a parallel start of the same task commits between the reads (AUT-3189)', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeStartableTask(),
      );
      (mockPrisma.laborEntry.findFirst as jest.Mock)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'winner-entry',
          workshop_task_id: TASK_ID,
          workshop_task: { status: WorkshopTaskStatus.IN_PROGRESS },
        });

      await expect(
        service.startTask(MECHANIC_ID, TASK_ID),
      ).rejects.toBeInstanceOf(UnprocessableEntityException);
    });

    it('closes a stuck time on a task the office moved off IN_PROGRESS and starts (AUT-3185)', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock)
        .mockResolvedValueOnce(makeStartableTask())
        .mockResolvedValueOnce(
          makeStartableTask({ status: WorkshopTaskStatus.IN_PROGRESS }),
        );
      (mockPrisma.laborEntry.findFirst as jest.Mock)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce({
          id: 'stuck-entry',
          workshop_task_id: 'done-task',
          workshop_task: { status: WorkshopTaskStatus.DONE },
        })
        .mockResolvedValue(null);
      (mockPrisma.laborEntry.updateMany as jest.Mock).mockResolvedValue({
        count: 1,
      });
      (mockPrisma.laborEntry.create as jest.Mock).mockResolvedValue({
        id: 'new-entry',
      });
      (mockPrisma.workshopTask.updateMany as jest.Mock).mockResolvedValue({
        count: 1,
      });
      (mockPrisma.workshopOrder.updateMany as jest.Mock).mockResolvedValue({
        count: 0,
      });
      (mockPrisma.workshopOrder.findFirst as jest.Mock).mockResolvedValue(null);

      await service.startTask(MECHANIC_ID, TASK_ID);

      expect(mockPrisma.laborEntry.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 'stuck-entry',
            tenant_id: TENANT_ID,
            ended_at: null,
          }),
        }),
      );
      expect(mockPrisma.laborEntry.create).toHaveBeenCalledTimes(1);
    });

    it('closes a stuck time on the task being started when the office set it off IN_PROGRESS (AUT-3185)', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock)
        .mockResolvedValueOnce(
          makeStartableTask({ status: WorkshopTaskStatus.PAUSED }),
        )
        .mockResolvedValueOnce(
          makeStartableTask({ status: WorkshopTaskStatus.IN_PROGRESS }),
        );
      (mockPrisma.laborEntry.findFirst as jest.Mock)
        .mockResolvedValueOnce({ id: 'stuck-target' })
        .mockResolvedValue(null);
      (mockPrisma.laborEntry.updateMany as jest.Mock).mockResolvedValue({
        count: 1,
      });
      (mockPrisma.laborEntry.create as jest.Mock).mockResolvedValue({
        id: 'new-entry',
      });
      (mockPrisma.workshopTask.updateMany as jest.Mock).mockResolvedValue({
        count: 1,
      });
      (mockPrisma.workshopOrder.updateMany as jest.Mock).mockResolvedValue({
        count: 0,
      });
      (mockPrisma.workshopOrder.findFirst as jest.Mock).mockResolvedValue(null);

      await service.startTask(MECHANIC_ID, TASK_ID);

      expect(mockPrisma.laborEntry.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 'stuck-target',
            tenant_id: TENANT_ID,
            ended_at: null,
          }),
        }),
      );
      expect(mockPrisma.laborEntry.create).toHaveBeenCalledTimes(1);
    });

    it('refuses to start a completed task with TASK_ALREADY_COMPLETED', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeStartableTask({ status: WorkshopTaskStatus.DONE }),
      );

      const body = await conflictBody(service.startTask(MECHANIC_ID, TASK_ID));
      expect(body.code).toBe('TASK_ALREADY_COMPLETED');
    });

    it('creates labor entry and transitions task when no open entry exists', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock)
        .mockResolvedValueOnce(makeStartableTask())
        // second call from getMechanicTaskDetail inside startTask
        .mockResolvedValueOnce(
          makeStartableTask({ status: WorkshopTaskStatus.IN_PROGRESS }),
        );
      // Both findFirst calls return null (no existing entries)
      (mockPrisma.laborEntry.findFirst as jest.Mock).mockResolvedValue(null);
      (mockPrisma.laborEntry.create as jest.Mock).mockResolvedValue({
        id: 'new-entry',
      });
      (
        mockPrisma.workshopTask as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 1 });
      (
        mockPrisma.workshopOrder as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 1 });

      await service.startTask(MECHANIC_ID, TASK_ID);

      expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('allows resuming an IN_PROGRESS task when no open labor entry exists for it', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock)
        .mockResolvedValueOnce(
          makeStartableTask({ status: WorkshopTaskStatus.IN_PROGRESS }),
        )
        .mockResolvedValueOnce(
          makeStartableTask({ status: WorkshopTaskStatus.IN_PROGRESS }),
        );
      // Both findFirst calls return null
      (mockPrisma.laborEntry.findFirst as jest.Mock).mockResolvedValue(null);
      (mockPrisma.laborEntry.create as jest.Mock).mockResolvedValue({
        id: 'resume-entry',
      });
      (
        mockPrisma.workshopTask as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 0 });
      (
        mockPrisma.workshopOrder as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 1 });

      // Should not throw — IN_PROGRESS with no open entry is a resumable task
      await expect(
        service.startTask(MECHANIC_ID, TASK_ID),
      ).resolves.not.toThrow();
    });

    it('emits WORKSHOP_TASK realtime update after start', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock)
        .mockResolvedValueOnce(makeStartableTask())
        .mockResolvedValueOnce(
          makeStartableTask({ status: WorkshopTaskStatus.IN_PROGRESS }),
        );
      (mockPrisma.laborEntry.findFirst as jest.Mock).mockResolvedValue(null);
      (mockPrisma.laborEntry.create as jest.Mock).mockResolvedValue({
        id: 'new-entry',
      });
      (
        mockPrisma.workshopTask as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 1 });
      (
        mockPrisma.workshopOrder as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 1 });

      await service.startTask(MECHANIC_ID, TASK_ID);

      expect(mockRealtimeService.emitEntityUpdated).toHaveBeenCalledWith(
        TENANT_ID,
        expect.objectContaining({ type: 'WORKSHOP_TASK', entityId: TASK_ID }),
      );
    });
    describe('attendance (AUT-1492)', () => {
      const prepare = () => {
        (mockPrisma.workshopTask.findFirst as jest.Mock)
          .mockResolvedValueOnce(makeStartableTask())
          .mockResolvedValueOnce(
            makeStartableTask({ status: WorkshopTaskStatus.IN_PROGRESS }),
          );
        (mockPrisma.laborEntry.findFirst as jest.Mock).mockResolvedValue(null);
        (mockPrisma.laborEntry.create as jest.Mock).mockResolvedValue({
          id: 'new-entry',
        });
        (
          mockPrisma.workshopTask as unknown as { updateMany: jest.Mock }
        ).updateMany = jest.fn().mockResolvedValue({ count: 1 });
        (
          mockPrisma.workshopOrder as unknown as { updateMany: jest.Mock }
        ).updateMany = jest.fn().mockResolvedValue({ count: 1 });
      };

      it.each([
        ['clocked out', null],
        ['paused', { type: 'PAUSE', occurred_at: new Date('2020-01-01') }],
        [
          'at the doctor',
          { type: 'DOCTOR', occurred_at: new Date('2020-01-01') },
        ],
      ])('refuses the start when %s and writes nothing', async (_n, last) => {
        prepare();
        (mockPrisma.attendanceEvent.findFirst as jest.Mock).mockResolvedValue(
          last,
        );

        await expect(
          service.startTask(MECHANIC_ID, TASK_ID),
        ).rejects.toMatchObject({
          response: { code: 'MECHANIC_ATTENDANCE_REQUIRED' },
        });
        expect(mockPrisma.attendanceEvent.create).not.toHaveBeenCalled();
        expect(mockPrisma.laborEntry.create).not.toHaveBeenCalled();
      });

      it('clocks in and starts in one transaction when clockIn is set', async () => {
        prepare();
        (mockPrisma.attendanceEvent.findFirst as jest.Mock).mockResolvedValue({
          type: 'CLOCK_OUT',
          occurred_at: new Date('2020-01-01T16:00:00Z'),
        });

        await service.startTask(MECHANIC_ID, TASK_ID, true);

        expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
        expect(mockPrisma.attendanceEvent.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            tenant_id: TENANT_ID,
            employee_id: MECHANIC_ID,
            type: 'CLOCK_IN',
            source: 'SELF',
          }),
        });
        expect(mockPrisma.laborEntry.create).toHaveBeenCalledTimes(1);
      });

      it('does not write a second CLOCK_IN when already clocked in', async () => {
        prepare();

        await service.startTask(MECHANIC_ID, TASK_ID, true);

        expect(mockPrisma.attendanceEvent.create).not.toHaveBeenCalled();
      });

      describe('on a booked vacation day (AUT-3004)', () => {
        const clockedOut = {
          type: 'CLOCK_OUT',
          occurred_at: new Date('2020-01-01T16:00:00Z'),
        };
        const bookLeave = (dayPart: 'FULL' | 'AFTERNOON') =>
          (mockPrisma.leaveRequest.findMany as jest.Mock).mockResolvedValue([
            { id: 'leave-1', day_part: dayPart },
          ]);

        afterEach(() => jest.useRealTimers());

        it('refuses clockIn with ATTENDANCE_ON_LEAVE_DAY and writes nothing', async () => {
          prepare();
          bookLeave('FULL');
          (mockPrisma.attendanceEvent.findFirst as jest.Mock).mockResolvedValue(
            clockedOut,
          );

          await expect(
            service.startTask(MECHANIC_ID, TASK_ID, true),
          ).rejects.toMatchObject({
            status: 409,
            response: { code: 'ATTENDANCE_ON_LEAVE_DAY' },
          });
          expect(mockPrisma.attendanceEvent.create).not.toHaveBeenCalled();
          expect(mockPrisma.laborEntry.create).not.toHaveBeenCalled();
          expect(mockPrisma.leaveRequest.findMany).toHaveBeenCalledWith(
            expect.objectContaining({
              where: expect.objectContaining({
                tenant_id: TENANT_ID,
                employee_id: MECHANIC_ID,
                status: 'BOOKED',
              }),
            }),
          );
        });

        it.each(['PAUSE', 'DOCTOR'])(
          'still books the return after %s',
          async (type) => {
            prepare();
            bookLeave('FULL');
            (
              mockPrisma.attendanceEvent.findFirst as jest.Mock
            ).mockResolvedValue({ type, occurred_at: new Date('2020-01-01') });

            await service.startTask(MECHANIC_ID, TASK_ID, true);

            expect(mockPrisma.attendanceEvent.create).toHaveBeenCalledTimes(1);
          },
        );

        it.each([
          ['before noon', '2026-03-10T08:00:00Z', 1],
          ['after noon', '2026-03-10T13:00:00Z', 0],
        ])(
          'applies an afternoon half day by the local time: %s',
          async (_n, now, written) => {
            jest.useFakeTimers({ now: new Date(now) });
            prepare();
            bookLeave('AFTERNOON');
            (
              mockPrisma.attendanceEvent.findFirst as jest.Mock
            ).mockResolvedValue(clockedOut);

            await service.startTask(MECHANIC_ID, TASK_ID, true).catch(() => {});

            expect(mockPrisma.attendanceEvent.create).toHaveBeenCalledTimes(
              written,
            );
          },
        );
      });

      it('scopes the attendance lookup to the tenant and the mechanic', async () => {
        prepare();

        await service.startTask(MECHANIC_ID, TASK_ID);

        expect(mockPrisma.attendanceEvent.findFirst).toHaveBeenCalledWith(
          expect.objectContaining({
            where: expect.objectContaining({
              tenant_id: TENANT_ID,
              employee_id: MECHANIC_ID,
            }),
          }),
        );
      });
    });
  });

  // ─── switchTask ─────────────────────────────────────────────────────────

  describe('switchTask()', () => {
    const PREV_TASK_ID = 'prev-task-1';
    const makeTargetTask = (overrides: Record<string, unknown> = {}) => ({
      id: TASK_ID,
      title: 'Brake service',
      status: WorkshopTaskStatus.NOT_STARTED,
      mechanic_notes: null,
      mechanic_id: MECHANIC_ID,
      bay_id: null,
      sequence: 2,
      scheduled_date: null,
      workshop_order_id: ORDER_ID,
      createdAt: new Date(),
      updatedAt: new Date(),
      workshop_order: {
        site_id: 'site-1',
        id: ORDER_ID,
        order_number: 'WO-2026-0001',
        status: WorkshopOrderStatus.IN_PROGRESS,
        mechanic_id: null,
        bay_id: null,
        reported_issue: null,
        odometer: 50000,
        vehicle: {
          id: 'v1',
          make: 'VW',
          model: 'Golf',
          year: 2020,
          vin: null,
          plate: null,
        },
      },
      bay: null,
      line_items: [],
      ...overrides,
    });

    /** Shared open-entry mock (second laborEntry.findFirst call: mechanic-scoped). */
    const openEntryMock = {
      id: 'open-entry-1',
      workshop_task_id: PREV_TASK_ID,
      workshop_task: {
        workshop_order_id: 'prev-order-1',
        workshop_order: { site_id: 'site-1' },
      },
    };

    it('throws NotFoundException when target task does not exist', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(null);

      await expect(
        service.switchTask(MECHANIC_ID, TASK_ID, {
          previousPauseReason: LaborPauseReason.SWITCHED_TO_HIGHER_PRIORITY,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws UnprocessableEntityException when target task already has an active labor entry', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeTargetTask({ status: WorkshopTaskStatus.IN_PROGRESS }),
      );
      // First findFirst (target-scoped) returns an active entry on a running task → 422
      (mockPrisma.laborEntry.findFirst as jest.Mock).mockResolvedValueOnce({
        id: 'target-entry',
      });

      await expect(
        service.switchTask(MECHANIC_ID, TASK_ID, {
          previousPauseReason: LaborPauseReason.SWITCHED_TO_HIGHER_PRIORITY,
        }),
      ).rejects.toThrow(UnprocessableEntityException);
    });

    it('throws ConflictException when mechanic has no open labor entry', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeTargetTask(),
      );
      // First findFirst (target-scoped): null; second (mechanic-scoped): null → 409
      (mockPrisma.laborEntry.findFirst as jest.Mock).mockResolvedValue(null);

      const body = await conflictBody(
        service.switchTask(MECHANIC_ID, TASK_ID, {
          previousPauseReason: LaborPauseReason.SWITCHED_TO_HIGHER_PRIORITY,
        }),
      );
      expect(body.code).toBe('LABOR_ENTRY_NOT_FOUND');
    });

    it('executes the full atomic transaction on valid switch', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock)
        .mockResolvedValueOnce(makeTargetTask())
        .mockResolvedValueOnce(
          makeTargetTask({ status: WorkshopTaskStatus.IN_PROGRESS }),
        );
      // First findFirst (target-scoped): null; second (mechanic-scoped): open entry
      (mockPrisma.laborEntry.findFirst as jest.Mock)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(openEntryMock);
      (mockPrisma.laborEntry.updateMany as jest.Mock).mockResolvedValue({
        count: 1,
      });
      (mockPrisma.laborEntry.create as jest.Mock).mockResolvedValue({
        id: 'new-entry',
      });
      (
        mockPrisma.workshopTask as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 1 });
      (
        mockPrisma.workshopOrder as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 1 });

      await service.switchTask(MECHANIC_ID, TASK_ID, {
        previousPauseReason: LaborPauseReason.SWITCHED_TO_HIGHER_PRIORITY,
      });

      expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('allows switching to an IN_PROGRESS target with no active labor entry', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock)
        .mockResolvedValueOnce(
          makeTargetTask({ status: WorkshopTaskStatus.IN_PROGRESS }),
        )
        .mockResolvedValueOnce(
          makeTargetTask({ status: WorkshopTaskStatus.IN_PROGRESS }),
        );
      (mockPrisma.laborEntry.findFirst as jest.Mock)
        .mockResolvedValueOnce(null) // target has no active entry
        .mockResolvedValueOnce(openEntryMock); // mechanic has open entry to switch from
      (mockPrisma.laborEntry.updateMany as jest.Mock).mockResolvedValue({
        count: 1,
      });
      (mockPrisma.laborEntry.create as jest.Mock).mockResolvedValue({
        id: 'new-entry',
      });
      (
        mockPrisma.workshopTask as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 1 });
      (
        mockPrisma.workshopOrder as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 1 });

      // Should not throw — IN_PROGRESS target with no active entry is resumable
      await expect(
        service.switchTask(MECHANIC_ID, TASK_ID, {
          previousPauseReason: LaborPauseReason.SWITCHED_TO_HIGHER_PRIORITY,
        }),
      ).resolves.not.toThrow();
    });

    describe('attendance (AUT-1492)', () => {
      const prepare = () => {
        (mockPrisma.workshopTask.findFirst as jest.Mock)
          .mockResolvedValueOnce(makeTargetTask())
          .mockResolvedValueOnce(
            makeTargetTask({ status: WorkshopTaskStatus.IN_PROGRESS }),
          );
        (mockPrisma.laborEntry.findFirst as jest.Mock)
          .mockResolvedValueOnce(null)
          .mockResolvedValueOnce(openEntryMock);
        (mockPrisma.laborEntry.updateMany as jest.Mock).mockResolvedValue({
          count: 1,
        });
        (mockPrisma.laborEntry.create as jest.Mock).mockResolvedValue({
          id: 'new-entry',
        });
        (
          mockPrisma.workshopTask as unknown as { updateMany: jest.Mock }
        ).updateMany = jest.fn().mockResolvedValue({ count: 1 });
        (
          mockPrisma.workshopOrder as unknown as { updateMany: jest.Mock }
        ).updateMany = jest.fn().mockResolvedValue({ count: 1 });
      };
      const dto = {
        previousPauseReason: LaborPauseReason.SWITCHED_TO_HIGHER_PRIORITY,
      };

      it.each([
        [
          'clocked out',
          { type: 'CLOCK_OUT', occurred_at: new Date('2020-01-01') },
        ],
        ['paused', { type: 'PAUSE', occurred_at: new Date('2020-01-01') }],
        [
          'at the doctor',
          { type: 'DOCTOR', occurred_at: new Date('2020-01-01') },
        ],
      ])(
        'refuses the switch when %s and leaves the running entry untouched',
        async (_n, last) => {
          prepare();
          (mockPrisma.attendanceEvent.findFirst as jest.Mock).mockResolvedValue(
            last,
          );

          await expect(
            service.switchTask(MECHANIC_ID, TASK_ID, dto),
          ).rejects.toMatchObject({
            response: { code: 'MECHANIC_ATTENDANCE_REQUIRED' },
          });
          expect(mockPrisma.attendanceEvent.create).not.toHaveBeenCalled();
          expect(mockPrisma.laborEntry.updateMany).not.toHaveBeenCalled();
          expect(mockPrisma.laborEntry.create).not.toHaveBeenCalled();
        },
      );

      it('clocks in and switches in one transaction when clockIn is set', async () => {
        prepare();
        (mockPrisma.attendanceEvent.findFirst as jest.Mock).mockResolvedValue({
          type: 'CLOCK_OUT',
          occurred_at: new Date('2020-01-01T16:00:00Z'),
        });

        await service.switchTask(MECHANIC_ID, TASK_ID, {
          ...dto,
          clockIn: true,
        });

        expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
        expect(mockPrisma.attendanceEvent.create).toHaveBeenCalledTimes(1);
        expect(mockPrisma.attendanceEvent.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            tenant_id: TENANT_ID,
            employee_id: MECHANIC_ID,
            type: 'CLOCK_IN',
            source: 'SELF',
          }),
        });
        expect(mockPrisma.laborEntry.create).toHaveBeenCalledTimes(1);
      });
    });

    it('emits realtime updates for both previous and target tasks', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock)
        .mockResolvedValueOnce(makeTargetTask())
        .mockResolvedValueOnce(
          makeTargetTask({ status: WorkshopTaskStatus.IN_PROGRESS }),
        );
      (mockPrisma.laborEntry.findFirst as jest.Mock)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(openEntryMock);
      (mockPrisma.laborEntry.updateMany as jest.Mock).mockResolvedValue({
        count: 1,
      });
      (mockPrisma.laborEntry.create as jest.Mock).mockResolvedValue({
        id: 'new-entry',
      });
      (
        mockPrisma.workshopTask as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 1 });
      (
        mockPrisma.workshopOrder as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 1 });

      await service.switchTask(MECHANIC_ID, TASK_ID, {
        previousPauseReason: LaborPauseReason.SWITCHED_TO_HIGHER_PRIORITY,
      });

      expect(mockRealtimeService.emitEntityUpdated).toHaveBeenCalledTimes(2);
      expect(mockRealtimeService.emitEntityUpdated).toHaveBeenCalledWith(
        TENANT_ID,
        expect.objectContaining({
          type: 'WORKSHOP_TASK',
          entityId: PREV_TASK_ID,
        }),
      );
      expect(mockRealtimeService.emitEntityUpdated).toHaveBeenCalledWith(
        TENANT_ID,
        expect.objectContaining({ type: 'WORKSHOP_TASK', entityId: TASK_ID }),
      );
    });

    it('writes an advisor outbox row in the switch transaction when the previous pause reason is WAITING_CUSTOMER', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock)
        .mockResolvedValueOnce(makeTargetTask())
        .mockResolvedValueOnce(
          makeTargetTask({ status: WorkshopTaskStatus.IN_PROGRESS }),
        );
      (mockPrisma.laborEntry.findFirst as jest.Mock)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(openEntryMock);
      (mockPrisma.laborEntry.updateMany as jest.Mock).mockResolvedValue({
        count: 1,
      });
      (mockPrisma.laborEntry.create as jest.Mock).mockResolvedValue({
        id: 'new-entry',
      });
      (
        mockPrisma.workshopTask as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 1 });
      (
        mockPrisma.workshopOrder as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 1 });

      // A distinct transaction client, so the spec proves the write goes through `tx`, not `this.prisma`.
      const txClient = Object.create(mockPrisma) as typeof mockPrisma;
      (mockPrisma.$transaction as jest.Mock).mockImplementationOnce(
        (fn: (tx: typeof mockPrisma) => Promise<unknown>) => fn(txClient),
      );

      await service.switchTask(MECHANIC_ID, TASK_ID, {
        previousPauseReason: LaborPauseReason.WAITING_CUSTOMER,
      });

      expect(mockNotificationOutbox.enqueueInTx.mock.calls[0][0]).toBe(
        txClient,
      );
      expect(mockNotificationOutbox.enqueueInTx).toHaveBeenCalledWith(
        txClient,
        expect.objectContaining({
          tenantId: TENANT_ID,
          eventType: NotificationEventType.WORKSHOP_TASK_WAITING_CUSTOMER,
          occurrenceId: 'open-entry-1',
          channel: NotificationChannel.IN_APP,
          workshopOrderId: 'prev-order-1',
          sourceEntityId: PREV_TASK_ID,
        }),
      );
      expect(pushNotifier.enqueueInTx).toHaveBeenCalledWith(txClient, {
        tenantId: TENANT_ID,
        siteId: 'site-1',
        workshopOrderId: 'prev-order-1',
        eventType: NotificationEventType.WORKSHOP_TASK_WAITING_CUSTOMER,
        occurrenceId: 'open-entry-1',
        sourceEntityType: 'WorkshopTask',
        sourceEntityId: PREV_TASK_ID,
      });
      expect(pushNotifier.wakeUp).toHaveBeenCalledWith(TENANT_ID, [
        'push-row-1',
      ]);
    });

    it('queues no advisor notice when the office already moved the previous task off IN_PROGRESS (AUT-3185)', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock)
        .mockResolvedValueOnce(makeTargetTask())
        .mockResolvedValueOnce(
          makeTargetTask({ status: WorkshopTaskStatus.IN_PROGRESS }),
        );
      (mockPrisma.laborEntry.findFirst as jest.Mock)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(openEntryMock);
      (mockPrisma.laborEntry.updateMany as jest.Mock).mockResolvedValue({
        count: 1,
      });
      (mockPrisma.laborEntry.create as jest.Mock).mockResolvedValue({
        id: 'new-entry',
      });
      (
        mockPrisma.workshopTask as unknown as { updateMany: jest.Mock }
      ).updateMany = jest
        .fn()
        .mockResolvedValueOnce({ count: 0 })
        .mockResolvedValue({ count: 1 });
      (
        mockPrisma.workshopOrder as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 1 });

      // A distinct transaction client, so the spec proves the write goes through `tx`, not `this.prisma`.
      const txClient = Object.create(mockPrisma) as typeof mockPrisma;
      (mockPrisma.$transaction as jest.Mock).mockImplementationOnce(
        (fn: (tx: typeof mockPrisma) => Promise<unknown>) => fn(txClient),
      );

      await service.switchTask(MECHANIC_ID, TASK_ID, {
        previousPauseReason: LaborPauseReason.WAITING_CUSTOMER,
      });

      expect(mockNotificationOutbox.enqueueInTx).not.toHaveBeenCalled();
      expect(pushNotifier.enqueueInTx).not.toHaveBeenCalled();
    });

    it('closes a stuck time on the target task and switches (AUT-3185)', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock)
        .mockResolvedValueOnce(makeTargetTask())
        .mockResolvedValueOnce(
          makeTargetTask({ status: WorkshopTaskStatus.IN_PROGRESS }),
        );
      (mockPrisma.laborEntry.findFirst as jest.Mock)
        .mockResolvedValueOnce({ id: 'stuck-target' })
        .mockResolvedValueOnce(openEntryMock);
      (mockPrisma.laborEntry.updateMany as jest.Mock).mockResolvedValue({
        count: 1,
      });
      (mockPrisma.laborEntry.create as jest.Mock).mockResolvedValue({
        id: 'new-entry',
      });
      (
        mockPrisma.workshopTask as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 1 });
      (
        mockPrisma.workshopOrder as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 1 });

      // A distinct transaction client, so the spec proves the write goes through `tx`, not `this.prisma`.
      const txClient = Object.create(mockPrisma) as typeof mockPrisma;
      (mockPrisma.$transaction as jest.Mock).mockImplementationOnce(
        (fn: (tx: typeof mockPrisma) => Promise<unknown>) => fn(txClient),
      );

      await service.switchTask(MECHANIC_ID, TASK_ID, {
        previousPauseReason: LaborPauseReason.WAITING_CUSTOMER,
      });

      expect(mockPrisma.laborEntry.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            id: 'stuck-target',
            tenant_id: TENANT_ID,
            ended_at: null,
          }),
        }),
      );
      expect(txClient.laborEntry.create).toHaveBeenCalledTimes(1);
    });

    it('writes no outbox row on switch when the previous pause reason is not WAITING_CUSTOMER', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock)
        .mockResolvedValueOnce(makeTargetTask())
        .mockResolvedValueOnce(
          makeTargetTask({ status: WorkshopTaskStatus.IN_PROGRESS }),
        );
      (mockPrisma.laborEntry.findFirst as jest.Mock)
        .mockResolvedValueOnce(null)
        .mockResolvedValueOnce(openEntryMock);
      (mockPrisma.laborEntry.updateMany as jest.Mock).mockResolvedValue({
        count: 1,
      });
      (mockPrisma.laborEntry.create as jest.Mock).mockResolvedValue({
        id: 'new-entry',
      });
      (
        mockPrisma.workshopTask as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 1 });
      (
        mockPrisma.workshopOrder as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 1 });

      await service.switchTask(MECHANIC_ID, TASK_ID, {
        previousPauseReason: LaborPauseReason.WAITING_PARTS,
      });

      expect(mockNotificationOutbox.enqueueInTx).not.toHaveBeenCalled();
    });
  });

  // ─── pauseTask ──────────────────────────────────────────────────────────

  describe('pauseTask()', () => {
    const makePausableTask = (overrides: Record<string, unknown> = {}) => ({
      id: TASK_ID,
      title: 'Brake service',
      status: WorkshopTaskStatus.IN_PROGRESS,
      mechanic_notes: null,
      mechanic_id: MECHANIC_ID,
      bay_id: null,
      sequence: 1,
      scheduled_date: null,
      workshop_order_id: ORDER_ID,
      createdAt: new Date(),
      updatedAt: new Date(),
      workshop_order: {
        id: ORDER_ID,
        order_number: 'WO-2026-0001',
        status: WorkshopOrderStatus.IN_PROGRESS,
        mechanic_id: null,
        site_id: 'site-1',
        bay_id: null,
        reported_issue: null,
        odometer: 50000,
        vehicle: {
          id: 'v1',
          make: 'VW',
          model: 'Golf',
          year: 2020,
          vin: null,
          plate: null,
        },
      },
      bay: null,
      line_items: [],
      ...overrides,
    });

    it('throws NotFoundException when task does not exist', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(null);

      await expect(
        service.pauseTask(MECHANIC_ID, TASK_ID, {
          pauseReason: LaborPauseReason.OTHER,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws ConflictException when no open labor entry exists for the task', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makePausableTask(),
      );
      (mockPrisma.laborEntry.findFirst as jest.Mock).mockResolvedValue(null);

      const body = await conflictBody(
        service.pauseTask(MECHANIC_ID, TASK_ID, {
          pauseReason: LaborPauseReason.OTHER,
        }),
      );
      expect(body.code).toBe('LABOR_ENTRY_NOT_FOUND');
    });

    it('closes labor entry and transitions task status on valid pause', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock)
        .mockResolvedValueOnce(makePausableTask())
        .mockResolvedValueOnce(
          makePausableTask({ status: WorkshopTaskStatus.WAITING_PARTS }),
        );
      (mockPrisma.laborEntry.findFirst as jest.Mock).mockResolvedValue({
        id: 'open-entry-1',
      });
      (mockPrisma.laborEntry.updateMany as jest.Mock).mockResolvedValue({
        count: 1,
      });
      (
        mockPrisma.workshopTask as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 1 });

      await service.pauseTask(MECHANIC_ID, TASK_ID, {
        pauseReason: LaborPauseReason.WAITING_PARTS,
      });

      expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('writes an advisor outbox row in the pause transaction when the pause reason is WAITING_CUSTOMER', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock)
        .mockResolvedValueOnce(makePausableTask())
        .mockResolvedValueOnce(
          makePausableTask({ status: WorkshopTaskStatus.WAITING_CUSTOMER }),
        );
      (mockPrisma.laborEntry.findFirst as jest.Mock).mockResolvedValue({
        id: 'open-entry-1',
      });
      (mockPrisma.laborEntry.updateMany as jest.Mock).mockResolvedValue({
        count: 1,
      });
      (
        mockPrisma.workshopTask as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 1 });

      // A distinct transaction client, so the spec proves the write goes through `tx`, not `this.prisma`.
      const txClient = Object.create(mockPrisma) as typeof mockPrisma;
      (mockPrisma.$transaction as jest.Mock).mockImplementationOnce(
        (fn: (tx: typeof mockPrisma) => Promise<unknown>) => fn(txClient),
      );

      await service.pauseTask(MECHANIC_ID, TASK_ID, {
        pauseReason: LaborPauseReason.WAITING_CUSTOMER,
      });

      expect(mockNotificationOutbox.enqueueInTx.mock.calls[0][0]).toBe(
        txClient,
      );
      expect(mockNotificationOutbox.enqueueInTx).toHaveBeenCalledWith(
        txClient,
        expect.objectContaining({
          tenantId: TENANT_ID,
          eventType: NotificationEventType.WORKSHOP_TASK_WAITING_CUSTOMER,
          occurrenceId: 'open-entry-1',
          channel: NotificationChannel.IN_APP,
          workshopOrderId: ORDER_ID,
          sourceEntityId: TASK_ID,
          payload: expect.objectContaining({ mechanicEmployeeId: MECHANIC_ID }),
        }),
      );
      expect(pushNotifier.enqueueInTx).toHaveBeenCalledWith(txClient, {
        tenantId: TENANT_ID,
        siteId: 'site-1',
        workshopOrderId: ORDER_ID,
        eventType: NotificationEventType.WORKSHOP_TASK_WAITING_CUSTOMER,
        occurrenceId: 'open-entry-1',
        sourceEntityType: 'WorkshopTask',
        sourceEntityId: TASK_ID,
      });
      expect(pushNotifier.wakeUp).toHaveBeenCalledWith(TENANT_ID, [
        'push-row-1',
      ]);
    });

    it('queues no advisor notice when the office already set the task to DONE (AUT-3185)', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock)
        .mockResolvedValueOnce(makePausableTask())
        .mockResolvedValueOnce(
          makePausableTask({ status: WorkshopTaskStatus.DONE }),
        );
      (mockPrisma.laborEntry.findFirst as jest.Mock).mockResolvedValue({
        id: 'open-entry-1',
      });
      (mockPrisma.laborEntry.updateMany as jest.Mock).mockResolvedValue({
        count: 1,
      });
      (
        mockPrisma.workshopTask as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 0 });

      // A distinct transaction client, so the spec proves the write goes through `tx`, not `this.prisma`.
      const txClient = Object.create(mockPrisma) as typeof mockPrisma;
      (mockPrisma.$transaction as jest.Mock).mockImplementationOnce(
        (fn: (tx: typeof mockPrisma) => Promise<unknown>) => fn(txClient),
      );

      await service.pauseTask(MECHANIC_ID, TASK_ID, {
        pauseReason: LaborPauseReason.WAITING_CUSTOMER,
      });

      expect(mockNotificationOutbox.enqueueInTx).not.toHaveBeenCalled();
      expect(pushNotifier.enqueueInTx).not.toHaveBeenCalled();
    });

    it('answers 404 and writes nothing when the order has no site (AUT-2705)', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValueOnce(
        makePausableTask({
          workshop_order: {
            ...makePausableTask().workshop_order,
            site_id: null,
          },
        }),
      );

      await expect(
        service.pauseTask(MECHANIC_ID, TASK_ID, {
          pauseReason: LaborPauseReason.WAITING_CUSTOMER,
        }),
      ).rejects.toThrow(NotFoundException);
      expect(mockNotificationOutbox.enqueueInTx).not.toHaveBeenCalled();
    });

    it('pauses the task and stores the trimmed note for the OTHER pause reason', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock)
        .mockResolvedValueOnce(makePausableTask())
        .mockResolvedValueOnce(
          makePausableTask({ status: WorkshopTaskStatus.PAUSED }),
        );
      (mockPrisma.laborEntry.findFirst as jest.Mock).mockResolvedValue({
        id: 'open-entry-1',
      });
      (mockPrisma.laborEntry.updateMany as jest.Mock).mockResolvedValue({
        count: 1,
      });
      const taskUpdateMany = jest.fn().mockResolvedValue({ count: 1 });
      (
        mockPrisma.workshopTask as unknown as { updateMany: jest.Mock }
      ).updateMany = taskUpdateMany;

      await service.pauseTask(MECHANIC_ID, TASK_ID, {
        pauseReason: LaborPauseReason.OTHER,
        pauseNote: '  Bühne belegt  ',
      });

      expect(mockPrisma.laborEntry.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            pause_reason: LaborPauseReason.OTHER,
            pause_note: 'Bühne belegt',
          }),
        }),
      );
      expect(taskUpdateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { status: WorkshopTaskStatus.PAUSED },
        }),
      );
    });

    it('writes no outbox row for the OTHER pause reason', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock)
        .mockResolvedValueOnce(makePausableTask())
        .mockResolvedValueOnce(makePausableTask());
      (mockPrisma.laborEntry.findFirst as jest.Mock).mockResolvedValue({
        id: 'open-entry-1',
      });
      (mockPrisma.laborEntry.updateMany as jest.Mock).mockResolvedValue({
        count: 1,
      });
      (
        mockPrisma.workshopTask as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 1 });

      await service.pauseTask(MECHANIC_ID, TASK_ID, {
        pauseReason: LaborPauseReason.OTHER,
      });

      expect(mockNotificationOutbox.enqueueInTx).not.toHaveBeenCalled();
      expect(pushNotifier.enqueueInTx).not.toHaveBeenCalled();
    });
  });

  // ─── completeTask ────────────────────────────────────────────────────────

  describe('completeTask()', () => {
    const makeCompletableTask = (overrides: Record<string, unknown> = {}) => ({
      id: TASK_ID,
      title: 'Oil change',
      status: WorkshopTaskStatus.IN_PROGRESS,
      mechanic_notes: null,
      mechanic_id: MECHANIC_ID,
      bay_id: null,
      sequence: 1,
      scheduled_date: null,
      workshop_order_id: ORDER_ID,
      createdAt: new Date(),
      updatedAt: new Date(),
      workshop_order: {
        site_id: 'site-1',
        id: ORDER_ID,
        order_number: 'WO-2026-0001',
        status: WorkshopOrderStatus.IN_PROGRESS,
        mechanic_id: null,
        bay_id: null,
        reported_issue: null,
        odometer: 50000,
        vehicle: {
          id: 'v1',
          make: 'VW',
          model: 'Golf',
          year: 2020,
          vin: null,
          plate: null,
        },
        tasks: [{ id: TASK_ID, status: WorkshopTaskStatus.IN_PROGRESS }],
      },
      bay: null,
      line_items: [],
      ...overrides,
    });

    it('throws NotFoundException when task does not exist', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(null);

      await expect(service.completeTask(MECHANIC_ID, TASK_ID)).rejects.toThrow(
        NotFoundException,
      );
    });

    it('throws UnprocessableEntityException when task is already DONE', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeCompletableTask({ status: WorkshopTaskStatus.DONE }),
      );

      await expect(service.completeTask(MECHANIC_ID, TASK_ID)).rejects.toThrow(
        UnprocessableEntityException,
      );
    });

    it('transitions task to DONE and closes open labor entry', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock)
        .mockResolvedValueOnce(makeCompletableTask())
        .mockResolvedValueOnce(
          makeCompletableTask({ status: WorkshopTaskStatus.DONE }),
        );
      (mockPrisma.laborEntry.findFirst as jest.Mock).mockResolvedValue({
        id: 'open-entry-1',
      });
      (mockPrisma.laborEntry.updateMany as jest.Mock).mockResolvedValue({
        count: 1,
      });
      (
        mockPrisma.workshopTask as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 1 });
      (
        mockPrisma.workshopOrder as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 0 });

      await service.completeTask(MECHANIC_ID, TASK_ID);

      expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('completes task without error when no open labor entry exists', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock)
        .mockResolvedValueOnce(makeCompletableTask())
        .mockResolvedValueOnce(
          makeCompletableTask({ status: WorkshopTaskStatus.DONE }),
        );
      (mockPrisma.laborEntry.findFirst as jest.Mock).mockResolvedValue(null);
      (
        mockPrisma.workshopTask as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 1 });
      (
        mockPrisma.workshopOrder as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 0 });

      await service.completeTask(MECHANIC_ID, TASK_ID);

      expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
    });

    it('emits WORKSHOP_TASK realtime update after completion', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock)
        .mockResolvedValueOnce(makeCompletableTask())
        .mockResolvedValueOnce(
          makeCompletableTask({ status: WorkshopTaskStatus.DONE }),
        );
      (mockPrisma.laborEntry.findFirst as jest.Mock).mockResolvedValue(null);
      (
        mockPrisma.workshopTask as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 1 });
      (
        mockPrisma.workshopOrder as unknown as { updateMany: jest.Mock }
      ).updateMany = jest.fn().mockResolvedValue({ count: 0 });

      await service.completeTask(MECHANIC_ID, TASK_ID);

      expect(mockRealtimeService.emitEntityUpdated).toHaveBeenCalledWith(
        TENANT_ID,
        expect.objectContaining({ type: 'WORKSHOP_TASK', entityId: TASK_ID }),
      );
    });
  });

  // ─── saveDiagnostics ───────────────────────────────────────────────────────

  describe('saveDiagnostics()', () => {
    const makeTaskForDiagnostics = (overrides = {}) => ({
      id: TASK_ID,
      mechanic_id: MECHANIC_ID,
      mechanic_notes: null,
      workshop_order: {
        site_id: 'site-1',
        mechanic_id: MECHANIC_ID,
        bay_id: null,
      },
      ...overrides,
    });

    const openRecord = {
      status: WorkshopTaskStatus.IN_PROGRESS,
      workshop_order: { status: WorkshopOrderStatus.IN_PROGRESS },
    };

    it.each([
      [WorkshopTaskStatus.DONE, 'IN_PROGRESS', 'TASK_ALREADY_COMPLETED'],
      [WorkshopTaskStatus.IN_PROGRESS, 'COMPLETED', 'MECHANIC_ORDER_CLOSED'],
      [WorkshopTaskStatus.IN_PROGRESS, 'INVOICED', 'MECHANIC_ORDER_CLOSED'],
    ])(
      'writes nothing for a %s task on a %s order (%s)',
      async (status, orderStatus, code) => {
        (mockPrisma.workshopTask.findFirst as jest.Mock)
          .mockResolvedValueOnce(makeTaskForDiagnostics())
          .mockResolvedValueOnce({
            status,
            workshop_order: { status: orderStatus },
          });

        await expect(
          service.saveDiagnostics(MECHANIC_ID, TASK_ID, {
            mechanicNotes: 'changed afterwards',
            voiceNoteDraftId: 'draft-1',
          }),
        ).rejects.toMatchObject({ response: { code } });
        expect(mockPrisma.workshopTask.updateMany).not.toHaveBeenCalled();
        expect(
          mockPrisma.workshopVoiceNoteDraft.updateMany,
        ).not.toHaveBeenCalled();
      },
    );

    it('throws NotFoundException when task is not found', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(null);

      await expect(
        service.saveDiagnostics(MECHANIC_ID, TASK_ID, {
          mechanicNotes: 'note',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('saves mechanicNotes when provided', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock)
        .mockResolvedValueOnce(makeTaskForDiagnostics())
        .mockResolvedValueOnce(openRecord)
        .mockResolvedValueOnce({ id: TASK_ID, mechanic_notes: 'Oil leak.' });
      (mockPrisma.workshopTask.updateMany as jest.Mock).mockResolvedValue({
        count: 1,
      });

      const result = await service.saveDiagnostics(MECHANIC_ID, TASK_ID, {
        mechanicNotes: 'Oil leak.',
      });

      expect(mockPrisma.workshopTask.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: TASK_ID, tenant_id: TENANT_ID },
          data: { mechanic_notes: 'Oil leak.' },
        }),
      );
      expect(result.mechanicNotes).toBe('Oil leak.');
    });

    it('does not update mechanicNotes when field is absent from dto', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock)
        .mockResolvedValueOnce(makeTaskForDiagnostics())
        .mockResolvedValueOnce(openRecord)
        .mockResolvedValueOnce({ id: TASK_ID, mechanic_notes: null });

      await service.saveDiagnostics(MECHANIC_ID, TASK_ID, {});

      expect(mockPrisma.workshopTask.updateMany).not.toHaveBeenCalled();
    });

    it('throws NotFoundException when inspectionId not found for task', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeTaskForDiagnostics(),
      );
      (mockPrisma.workshopInspection.findFirst as jest.Mock).mockResolvedValue(
        null,
      );

      await expect(
        service.saveDiagnostics(MECHANIC_ID, TASK_ID, {
          inspectionId: 'insp-1',
          inspectionItems: [{ itemId: 'item-1', passed: true }],
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('accepts a pending voice-note draft and applies translated text when mechanicNotes is omitted', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock)
        .mockResolvedValueOnce(makeTaskForDiagnostics())
        .mockResolvedValueOnce(openRecord)
        .mockResolvedValueOnce({ mechanic_notes: 'Written meanwhile' })
        .mockResolvedValueOnce({
          id: TASK_ID,
          mechanic_notes: 'Written meanwhile\n\nTranslated diagnostic note',
        });
      (
        mockPrisma.workshopVoiceNoteDraft.findFirst as jest.Mock
      ).mockResolvedValue({
        id: 'draft-1',
        translated_text: 'Translated diagnostic note',
      });
      (
        mockPrisma.workshopVoiceNoteDraft.updateMany as jest.Mock
      ).mockResolvedValue({
        count: 1,
      });
      (mockPrisma.workshopTask.updateMany as jest.Mock).mockResolvedValue({
        count: 1,
      });

      const result = await service.saveDiagnostics(MECHANIC_ID, TASK_ID, {
        voiceNoteDraftId: 'draft-1',
      });

      expect(mockPrisma.workshopVoiceNoteDraft.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ id: 'draft-1', status: 'PENDING' }),
        }),
      );
      expect(mockPrisma.workshopTask.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            mechanic_notes: 'Written meanwhile\n\nTranslated diagnostic note',
          },
        }),
      );
      expect(result.mechanicNotes).toBe(
        'Written meanwhile\n\nTranslated diagnostic note',
      );
    });

    it('prefers explicit mechanicNotes over accepted draft text', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock)
        .mockResolvedValueOnce(makeTaskForDiagnostics())
        .mockResolvedValueOnce(openRecord)
        .mockResolvedValueOnce({
          id: TASK_ID,
          mechanic_notes: 'Explicit mechanic note',
        });
      (
        mockPrisma.workshopVoiceNoteDraft.findFirst as jest.Mock
      ).mockResolvedValue({
        id: 'draft-2',
        translated_text: 'Draft translated text',
      });
      (
        mockPrisma.workshopVoiceNoteDraft.updateMany as jest.Mock
      ).mockResolvedValue({
        count: 1,
      });
      (mockPrisma.workshopTask.updateMany as jest.Mock).mockResolvedValue({
        count: 1,
      });

      const result = await service.saveDiagnostics(MECHANIC_ID, TASK_ID, {
        voiceNoteDraftId: 'draft-2',
        mechanicNotes: 'Explicit mechanic note',
      });

      expect(mockPrisma.workshopTask.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: { mechanic_notes: 'Explicit mechanic note' },
        }),
      );
      expect(result.mechanicNotes).toBe('Explicit mechanic note');
    });

    it('throws NotFoundException when voiceNoteDraftId does not belong to mechanic/task', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeTaskForDiagnostics(),
      );
      (
        mockPrisma.workshopVoiceNoteDraft.findFirst as jest.Mock
      ).mockResolvedValue(null);

      await expect(
        service.saveDiagnostics(MECHANIC_ID, TASK_ID, {
          voiceNoteDraftId: 'missing-draft',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws NotFoundException when draft is already accepted before update', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeTaskForDiagnostics(),
      );
      (
        mockPrisma.workshopVoiceNoteDraft.findFirst as jest.Mock
      ).mockResolvedValue({
        id: 'draft-accepted',
        translated_text: 'Already accepted text',
      });
      (
        mockPrisma.workshopVoiceNoteDraft.updateMany as jest.Mock
      ).mockResolvedValue({
        count: 0,
      });

      await expect(
        service.saveDiagnostics(MECHANIC_ID, TASK_ID, {
          voiceNoteDraftId: 'draft-accepted',
        }),
      ).rejects.toThrow(NotFoundException);
    });
  });

  // ─── requestPart ──────────────────────────────────────────────────────────

  describe('requestPart()', () => {
    const makeTaskForPart = (overrides = {}) => ({
      id: TASK_ID,
      status: WorkshopTaskStatus.IN_PROGRESS,
      mechanic_id: MECHANIC_ID,
      workshop_order: {
        site_id: 'site-1',
        mechanic_id: MECHANIC_ID,
        bay_id: null,
      },
      ...overrides,
    });

    it('throws NotFoundException when task not found', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(null);

      await expect(
        service.requestPart(MECHANIC_ID, TASK_ID, {
          itemNo: 'SKU-1',
          description: 'Part A',
          qty: 1,
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('throws UnprocessableEntityException when task is DONE', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeTaskForPart({ status: WorkshopTaskStatus.DONE }),
      );

      await expect(
        service.requestPart(MECHANIC_ID, TASK_ID, {
          itemNo: 'SKU-1',
          description: 'Part A',
          qty: 1,
        }),
      ).rejects.toThrow(UnprocessableEntityException);
    });

    it.each(['COMPLETED', 'INVOICED'])(
      'creates no line on a %s order',
      async (orderStatus) => {
        (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
          makeTaskForPart({
            workshop_order: {
              site_id: 'site-1',
              mechanic_id: MECHANIC_ID,
              bay_id: null,
              status: orderStatus,
            },
          }),
        );

        await expect(
          service.requestPart(MECHANIC_ID, TASK_ID, {
            itemNo: '',
            description: 'Part A',
            qty: 1,
          }),
        ).rejects.toMatchObject({
          response: { code: 'MECHANIC_ORDER_CLOSED' },
        });
        expect(mockPrisma.workshopTaskLineItem.create).not.toHaveBeenCalled();
      },
    );

    it('creates a REQUESTED free-text line and notifies parts staff when no catalog article matches', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeTaskForPart({
          workshop_order_id: ORDER_ID,
          workshop_order: {
            mechanic_id: MECHANIC_ID,
            bay_id: null,
            site_id: 'site-1',
          },
        }),
      );
      (mockPrisma.catalogItem.findFirst as jest.Mock).mockResolvedValue(null);
      (mockPrisma.workshopTaskLineItem.create as jest.Mock).mockResolvedValue({
        id: 'line-1',
        item_no: 'OIL-5W30',
        description: '5W-30 Engine Oil',
        quantity: { toNumber: () => 2, toString: () => '2' },
        part_execution_status: WorkshopPartLineExecutionStatus.REQUESTED,
      });

      const result = await service.requestPart(MECHANIC_ID, TASK_ID, {
        itemNo: ' OIL-5W30 ',
        description: '5W-30 Engine Oil',
        qty: 2,
      });

      expect(mockPrisma.catalogItem.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({ tenant_id: TENANT_ID }),
        }),
      );
      const createCall = (mockPrisma.workshopTaskLineItem.create as jest.Mock)
        .mock.calls[0][0];
      expect(createCall.data).toEqual(
        expect.objectContaining({
          tenant_id: TENANT_ID,
          workshop_task_id: TASK_ID,
          type: WorkshopLineItemType.PART,
          part_execution_status: WorkshopPartLineExecutionStatus.REQUESTED,
          item_no: 'OIL-5W30',
          catalog_item_id: null,
          requested_text: null,
        }),
      );
      expect(Number(createCall.data.unit_price)).toBe(0);
      expect(result.partExecutionStatus).toBe(
        WorkshopPartLineExecutionStatus.REQUESTED,
      );
      expect(pushNotifier.enqueueInTx).toHaveBeenCalledWith(mockPrisma, {
        tenantId: TENANT_ID,
        siteId: 'site-1',
        workshopOrderId: ORDER_ID,
        eventType: NotificationEventType.WORKSHOP_PART_REQUESTED,
        occurrenceId: 'line-1',
        sourceEntityType: 'WorkshopTaskLineItem',
        sourceEntityId: 'line-1',
      });
      expect(pushNotifier.wakeUp).toHaveBeenCalledWith(TENANT_ID, [
        'push-row-1',
      ]);
      expect(mockNotificationOutbox.enqueueInTx).toHaveBeenCalledWith(
        mockPrisma,
        expect.objectContaining({
          tenantId: TENANT_ID,
          eventType: NotificationEventType.WORKSHOP_PART_REQUESTED,
          occurrenceId: 'line-1',
          recipientKey: 'parts-staff',
          payload: expect.objectContaining({ catalogLinked: false }),
        }),
      );
      // The Prisma realtime extension emits the event; service no longer calls manually.
      expect(mockRealtimeService.emitEntityUpdated).not.toHaveBeenCalledWith(
        TENANT_ID,
        expect.objectContaining({
          type: 'WORKSHOP_TASK_LINE_ITEM',
          action: 'CREATED',
        }),
      );
    });

    it('links a known part number to the catalog article and queues it for picking', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeTaskForPart({ workshop_order_id: ORDER_ID }),
      );
      (mockPrisma.catalogItem.findFirst as jest.Mock).mockResolvedValue({
        id: 'cat-1',
        sku: 'OF-1013-CON',
        name: 'Ölfilter Continental',
        retail_price: new Prisma.Decimal('12.50'),
      });
      (mockPrisma.workshopTaskLineItem.create as jest.Mock).mockResolvedValue({
        id: 'line-2',
        item_no: 'OF-1013-CON',
        description: 'Ölfilter Continental',
        quantity: new Prisma.Decimal(1),
        part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
      });

      const result = await service.requestPart(MECHANIC_ID, TASK_ID, {
        itemNo: 'of-1013-con',
        description: 'Ölfilter',
        qty: 1,
      });

      const createCall = (mockPrisma.workshopTaskLineItem.create as jest.Mock)
        .mock.calls[0][0];
      expect(createCall.data).toEqual(
        expect.objectContaining({
          part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
          catalog_item_id: 'cat-1',
          item_no: 'OF-1013-CON',
          description: 'Ölfilter Continental',
          requested_text: 'Ölfilter',
        }),
      );
      expect(createCall.data.unit_price.toString()).toBe('12.5');
      expect(result).not.toHaveProperty('unitPrice');
      expect(mockNotificationOutbox.enqueueInTx).toHaveBeenCalledWith(
        mockPrisma,
        expect.objectContaining({
          payload: expect.objectContaining({ catalogLinked: true }),
        }),
      );
    });

    it('accepts a description-only request as a free-text line without a catalog lookup (AUT-1484)', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeTaskForPart(),
      );
      (mockPrisma.workshopTaskLineItem.create as jest.Mock).mockResolvedValue({
        id: 'line-3',
        item_no: '',
        description: 'Ölfilter Continental',
        quantity: new Prisma.Decimal(1),
        part_execution_status: WorkshopPartLineExecutionStatus.REQUESTED,
      });
      (mockPrisma.catalogItem.findFirst as jest.Mock).mockClear();

      await service.requestPart(MECHANIC_ID, TASK_ID, {
        description: 'Ölfilter Continental',
        qty: 1,
      });

      expect(mockPrisma.catalogItem.findFirst).not.toHaveBeenCalled();
      const createCall = (mockPrisma.workshopTaskLineItem.create as jest.Mock)
        .mock.calls[0][0];
      expect(createCall.data).toEqual(
        expect.objectContaining({
          part_execution_status: WorkshopPartLineExecutionStatus.REQUESTED,
          item_no: '',
          catalog_item_id: null,
          description: 'Ölfilter Continental',
        }),
      );
    });

    describe('reservation when the part is requested (AUT-2038)', () => {
      function arrange(freeStock: number) {
        (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
          makeTaskForPart({
            workshop_order_id: ORDER_ID,
            workshop_order: {
              mechanic_id: MECHANIC_ID,
              bay_id: null,
              site_id: 'site-1',
            },
          }),
        );
        (mockPrisma.catalogItem.findFirst as jest.Mock).mockResolvedValue({
          id: 'cat-1',
          sku: 'OF-1013-CON',
          name: 'Ölfilter Continental',
          retail_price: new Prisma.Decimal('12.50'),
        });
        (mockPrisma.workshopTaskLineItem.create as jest.Mock).mockResolvedValue(
          {
            id: 'line-2',
            type: WorkshopLineItemType.PART,
            catalog_item_id: 'cat-1',
            item_no: 'OF-1013-CON',
            description: 'Ölfilter Continental',
            quantity: new Prisma.Decimal(2),
            part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
          },
        );
        (mockPrisma.inventoryStock.findMany as jest.Mock).mockResolvedValue(
          freeStock > 0
            ? [
                {
                  id: 'stock-1',
                  location_id: 'bin-a',
                  quantity_on_hand: new Prisma.Decimal(freeStock),
                  quantity_reserved: new Prisma.Decimal(0),
                },
              ]
            : [],
        );
        (
          mockPrisma.catalogItemDefaultLocation.findMany as jest.Mock
        ).mockResolvedValue([]);
        (mockPrisma.partsReservation.create as jest.Mock).mockImplementation(
          ({ data }: { data: Record<string, unknown> }) =>
            Promise.resolve({ id: 'reservation-1', ...data }),
        );
        mockAtp.reserveOnHand.mockResolvedValue(undefined);
      }

      it('books an OPEN ON_HAND reservation at the order site when stock exists', async () => {
        arrange(5);

        await service.requestPart(MECHANIC_ID, TASK_ID, {
          itemNo: 'of-1013-con',
          description: 'Ölfilter',
          qty: 2,
        });

        expect(mockAtp.reserveOnHand).toHaveBeenCalledWith(
          {
            stockId: 'stock-1',
            quantity: new Prisma.Decimal(2),
            siteId: 'site-1',
          },
          mockPrisma,
        );
        expect(mockPrisma.partsReservation.create).toHaveBeenCalledWith({
          data: expect.objectContaining({
            tenant_id: TENANT_ID,
            workshop_task_line_item_id: 'line-2',
            kind: 'ON_HAND',
            status: 'OPEN',
          }),
        });
        const where = (mockPrisma.inventoryStock.findMany as jest.Mock).mock
          .calls[0][0].where;
        expect(where).toMatchObject({
          tenant_id: TENANT_ID,
          site_id: 'site-1',
        });
      });

      it('reserves only the free stock when stock is short; the rest stays a Fehlmenge', async () => {
        arrange(1);

        await service.requestPart(MECHANIC_ID, TASK_ID, {
          itemNo: 'of-1013-con',
          description: 'Ölfilter',
          qty: 2,
        });

        expect(mockAtp.reserveOnHand).toHaveBeenCalledWith(
          expect.objectContaining({ quantity: new Prisma.Decimal(1) }),
          expect.anything(),
        );
        expect(mockPrisma.partsReservation.create).toHaveBeenCalledTimes(1);
      });
    });

    it('does not include vendor cost or part cost in created line item', async () => {
      (mockPrisma.workshopTask.findFirst as jest.Mock).mockResolvedValue(
        makeTaskForPart(),
      );
      (mockPrisma.workshopTaskLineItem.create as jest.Mock).mockResolvedValue({
        id: 'line-1',
        item_no: 'SKU-1',
        description: 'Part A',
        quantity: { toNumber: () => 1, toString: () => '1' },
        part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
      });

      await service.requestPart(MECHANIC_ID, TASK_ID, {
        itemNo: 'SKU-1',
        description: 'Part A',
        qty: 1,
      });

      const createCall = (mockPrisma.workshopTaskLineItem.create as jest.Mock)
        .mock.calls[0][0];
      // Guardrail: internal_cost_rate and standard_aw must not be set by mechanic
      expect(createCall.data).not.toHaveProperty('internal_cost_rate');
      expect(createCall.data).not.toHaveProperty('standard_aw');
    });
  });
});
