import {
  BadRequestException,
  ConflictException,
  NotFoundException,
} from '@nestjs/common';
import {
  WorkshopTaskStatus,
  PartsReservationStatus,
  Prisma,
  WorkshopLineItemType,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
} from '@prisma/client';
import {
  assertLineQuantityDemand,
  assertTaskNotBlockedByParts,
  buildExistingLineItemUpdateData,
  buildNewTaskLineItemRecord,
  buildTaskUpdateFieldData,
  classifyDeletedLineItems,
  computeFieldNameText,
  computePartItemExecutionStatus,
  derivePartExecutionStatusMap,
  executeExistingLineItemUpdates,
  executeLineDeletionsAndCancellations,
  executeTaskCreation,
  fetchPartLineReservations,
  findLineReservationHistory,
  groupReservationsByLine,
  handleDeletedLineItems,
  handleTaskLineItemsError,
  lockWorkshopRows,
  releaseDeletedLineReservations,
  resolveDefaultTaskScheduledDate,
  recalculateAndApplyOrderStatus,
  resolveOrderStatusConflict,
  executeApplyDerivedOrderStatus,
  updateExistingTaskLineItems,
  validateCatalogItemIds,
} from './workshop-task.helpers.js';
import {
  assertSubmittedQuantitiesPositive,
  createNewTaskLineItems,
  withoutCancelledLineItems,
} from './workshop-task-line-items.helpers.js';

describe('workshop-task.helpers', () => {
  describe('executeTaskCreation from a mechanic finding (AUT-4825)', () => {
    const run = (
      status: WorkshopOrderStatus,
      source: Record<string, unknown> = {},
      sourceTaskId = 'source',
    ) => {
      const create = jest.fn().mockResolvedValue({
        id: 'task-new',
        status: WorkshopTaskStatus.NOT_STARTED,
      });
      const tx = {
        workshopOrder: {
          findFirst: jest.fn().mockResolvedValue({
            id: 'order-1',
            status,
            scheduled_start_at: null,
            default_cost_bearer: null,
            invoices: [],
            tasks: [
              {
                id: 'source',
                status: WorkshopTaskStatus.IN_PROGRESS,
                sequence: 4,
                mechanic_id: null,
                bay_id: null,
                customer_declined_at: null,
                ...source,
              },
            ],
          }),
        },
        workshopTask: { create },
      };
      const creation = executeTaskCreation({
        tx: tx as never,
        tenantId: 'ten-1',
        siteId: 'site-1',
        orderId: 'order-1',
        dto: { title: 'Bremsschlauch porös' },
        fromFinding: { sourceTaskId },
      });
      return { creation, create };
    };

    it.each([
      ['copies mechanic and bay', { mechanic_id: 'mech-1', bay_id: 'bay-1' }],
      ['keeps no mechanic and no bay', { mechanic_id: null, bay_id: null }],
    ])('%s of the source task', async (_name, assignment) => {
      const { creation, create } = run(
        WorkshopOrderStatus.IN_PROGRESS,
        assignment,
      );

      await creation;

      expect(create).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            title: 'Bremsschlauch porös',
            status: WorkshopTaskStatus.NOT_STARTED,
            sequence: 5,
            ...assignment,
          }),
        }),
      );
    });

    it.each([
      WorkshopOrderStatus.COMPLETED,
      WorkshopOrderStatus.INVOICED,
      WorkshopOrderStatus.CANCELLED,
    ])('refuses an order that is %s', async (status) => {
      const { creation, create } = run(status);

      await expect(creation).rejects.toMatchObject({
        response: { code: 'WORKSHOP_FINDING_ORDER_CLOSED' },
      });
      expect(create).not.toHaveBeenCalled();
    });

    it.each([
      ['done', { status: WorkshopTaskStatus.DONE }, 'source'],
      ['deleted', {}, 'gone'],
    ])('refuses a %s source task', async (_name, source, sourceTaskId) => {
      const { creation, create } = run(
        WorkshopOrderStatus.IN_PROGRESS,
        source,
        sourceTaskId,
      );

      await expect(creation).rejects.toMatchObject({
        response: { code: 'WORKSHOP_FINDING_TASK_CLOSED' },
      });
      expect(create).not.toHaveBeenCalled();
    });
  });

  describe('assertTaskNotBlockedByParts', () => {
    const txWith = (
      lines: Array<Record<string, unknown>>,
      reservations: Array<Record<string, unknown>> = [],
    ) =>
      ({
        workshopTaskLineItem: { findMany: jest.fn().mockResolvedValue(lines) },
        partsReservation: {
          findMany: jest.fn().mockResolvedValue(reservations),
        },
      }) as never;
    const brake = {
      id: 'li-1',
      item_no: 'BP-1014-ZF',
      description: 'Bremsbelag',
      quantity: new Prisma.Decimal(2),
      catalog_item_id: 'cat-1',
    };

    it.each([
      WorkshopPartLineExecutionStatus.PENDING_PICK,
      WorkshopPartLineExecutionStatus.STAGED,
    ])(
      'answers 409 WORKSHOP_TASK_PARTS_INCOMPLETE with the part for %s',
      async (status) => {
        const tx = txWith([{ ...brake, part_execution_status: status }]);
        const error = await assertTaskNotBlockedByParts(tx, 't', 'task').catch(
          (e: unknown) => e,
        );
        expect(error).toBeInstanceOf(ConflictException);
        expect((error as ConflictException).getResponse()).toMatchObject({
          code: 'WORKSHOP_TASK_PARTS_INCOMPLETE',
          parts: 'BP-1014-ZF Bremsbelag ×2',
        });
      },
    );

    it('answers 409 TASK_HAS_OPEN_PART_REQUEST for an open free-text request', async () => {
      const tx = txWith([
        {
          ...brake,
          catalog_item_id: null,
          part_execution_status: WorkshopPartLineExecutionStatus.REQUESTED,
        },
      ]);
      const error = await assertTaskNotBlockedByParts(tx, 't', 'task').catch(
        (e: unknown) => e,
      );
      expect((error as ConflictException).getResponse()).toMatchObject({
        code: 'TASK_HAS_OPEN_PART_REQUEST',
      });
    });

    it('stays blocked after picking only: staged quantity keeps the 409 until issued', async () => {
      const tx = txWith(
        [
          {
            ...brake,
            part_execution_status: WorkshopPartLineExecutionStatus.STAGED,
          },
        ],
        [
          {
            workshop_task_line_item_id: 'li-1',
            status: PartsReservationStatus.FULFILLED,
            quantity: new Prisma.Decimal(2),
            quantity_consumed: new Prisma.Decimal(0),
            quantity_returned: new Prisma.Decimal(0),
            quantity_staged: new Prisma.Decimal(2),
          },
        ],
      );
      await expect(
        assertTaskNotBlockedByParts(tx, 't', 'task'),
      ).rejects.toBeInstanceOf(ConflictException);
    });

    it('passes once the part is issued (CONSUMED) and a request is cancelled', async () => {
      const tx = txWith([
        {
          ...brake,
          part_execution_status: WorkshopPartLineExecutionStatus.CONSUMED,
        },
        {
          ...brake,
          id: 'li-2',
          catalog_item_id: null,
          part_execution_status: WorkshopPartLineExecutionStatus.CANCELLED,
        },
      ]);
      await expect(
        assertTaskNotBlockedByParts(tx, 't', 'task'),
      ).resolves.toBeUndefined();
    });
  });

  describe('computeFieldNameText', () => {
    it('returns string field name as-is', () => {
      expect(computeFieldNameText('labor_operation_id')).toBe(
        'labor_operation_id',
      );
    });

    it('joins array field names with commas', () => {
      expect(
        computeFieldNameText(['workshop_task_id', 'labor_operation_id']),
      ).toBe('workshop_task_id,labor_operation_id');
    });

    it('returns empty string for non-string, non-array inputs', () => {
      expect(computeFieldNameText(null)).toBe('');
      expect(computeFieldNameText(undefined)).toBe('');
      expect(computeFieldNameText(123)).toBe('');
    });
  });

  describe('handleTaskLineItemsError', () => {
    it('translates P2003 on labor_operation_id to BadRequestException', () => {
      const p2003Error = new Prisma.PrismaClientKnownRequestError(
        'Foreign key constraint failed',
        {
          code: 'P2003',
          clientVersion: '7.0.0',
          meta: { field_name: 'labor_operation_id' },
        },
      );

      expect(() => handleTaskLineItemsError(p2003Error)).toThrow(
        BadRequestException,
      );
      expect(() => handleTaskLineItemsError(p2003Error)).toThrow(
        'Invalid laborOperationId: referenced labor operation was not found',
      );
    });

    it('rethrows non-P2003 prisma error', () => {
      const p2002Error = new Prisma.PrismaClientKnownRequestError(
        'Unique constraint failed',
        {
          code: 'P2002',
          clientVersion: '7.0.0',
        },
      );

      expect(() => handleTaskLineItemsError(p2002Error)).toThrow(p2002Error);
    });

    it('rethrows generic error unchanged', () => {
      const err = new Error('Database down');
      expect(() => handleTaskLineItemsError(err)).toThrow(err);
    });
  });

  describe('buildTaskUpdateFieldData', () => {
    it('builds mutation input with title and mechanic notes when present', () => {
      const result = buildTaskUpdateFieldData({
        title: 'New Title',
        mechanicNotes: 'New notes',
      });
      expect(result).toEqual({
        title: 'New Title',
        mechanic_notes: 'New notes',
      });
    });

    it('omits fields when undefined', () => {
      const result = buildTaskUpdateFieldData({});
      expect(result).toEqual({});
    });
  });

  describe('buildNewTaskLineItemRecord', () => {
    it('constructs a labor line item record with decimal values', () => {
      const record = buildNewTaskLineItemRecord('ten-1', 'task-1', {
        type: WorkshopLineItemType.LABOR,
        itemNo: 'LAB-01',
        description: 'Oil change labor',
        qty: 1,
        unitPrice: 50,
        laborOperationId: 'op-1',
        standardAw: 2,
        actualHours: 1.5,
        internalCostRate: 35,
      });

      expect(record.tenant_id).toBe('ten-1');
      expect(record.workshop_task_id).toBe('task-1');
      expect(record.type).toBe(WorkshopLineItemType.LABOR);
      expect(record.part_execution_status).toBeNull();
      expect(record.quantity).toEqual(new Prisma.Decimal(1));
      expect(record.unit_price).toEqual(new Prisma.Decimal(50));
      expect(record.labor_operation_id).toBe('op-1');
      expect(record.standard_aw).toEqual(new Prisma.Decimal(2));
      expect(record.actual_hours).toEqual(new Prisma.Decimal(1.5));
      expect(record.internal_cost_rate).toEqual(new Prisma.Decimal(35));
    });

    it('constructs a free-text part line without pick status', () => {
      const record = buildNewTaskLineItemRecord('ten-1', 'task-1', {
        type: WorkshopLineItemType.PART,
        itemNo: 'P-01',
        description: 'Oil filter',
        qty: 2,
        unitPrice: 15,
      });

      expect(record.type).toBe(WorkshopLineItemType.PART);
      expect(record.part_execution_status).toBeNull();
      expect(record.labor_operation_id).toBeNull();
      expect(record.standard_aw).toBeNull();
      expect(record.actual_hours).toBeNull();
      expect(record.internal_cost_rate).toBeNull();
    });

    it('constructs a fee line without pick or labor fields', () => {
      const record = buildNewTaskLineItemRecord('ten-1', 'task-1', {
        type: WorkshopLineItemType.FEE,
        itemNo: 'LEIH',
        description: 'Leihwagen',
        qty: 2,
        unitPrice: 45,
      });

      expect(record.type).toBe(WorkshopLineItemType.FEE);
      expect(record.part_execution_status).toBeNull();
      expect(record.labor_operation_id).toBeNull();
    });

    it('links a part from the line search to its stock item and queues it for picking', () => {
      const record = buildNewTaskLineItemRecord('ten-1', 'task-1', {
        type: WorkshopLineItemType.PART,
        itemNo: 'BP-1014-ZF',
        description: 'ZF · Brake Pads',
        qty: 2,
        unitPrice: 74,
        catalogItemId: 'cat-1',
      });

      expect(record.catalog_item_id).toBe('cat-1');
      expect(record.part_execution_status).toBe(
        WorkshopPartLineExecutionStatus.PENDING_PICK,
      );
    });

    it('keeps a free-text part without stock link and pick status', () => {
      const record = buildNewTaskLineItemRecord('ten-1', 'task-1', {
        type: WorkshopLineItemType.PART,
        itemNo: 'FREE',
        description: 'Freitext',
        qty: 1,
        unitPrice: 5,
      });

      expect(record.catalog_item_id).toBeNull();
      expect(record.part_execution_status).toBeNull();
    });

    it('ignores a stock link on non-part lines', () => {
      const record = buildNewTaskLineItemRecord('ten-1', 'task-1', {
        type: WorkshopLineItemType.FEE,
        itemNo: 'LEIH',
        description: 'Leihwagen',
        qty: 1,
        unitPrice: 45,
        catalogItemId: 'cat-1',
      });

      expect(record.catalog_item_id).toBeNull();
    });
  });

  describe('createNewTaskLineItems', () => {
    it('returns the created lines so stock-linked parts can be reserved', async () => {
      const createMany = jest.fn().mockResolvedValue({ count: 2 });
      const tx = { workshopTaskLineItem: { createMany } };

      const created = await createNewTaskLineItems(
        tx as never,
        'ten-1',
        'task-1',
        [
          {
            type: WorkshopLineItemType.PART,
            itemNo: 'BP-1014-ZF',
            description: 'ZF · Brake Pads',
            qty: 2,
            unitPrice: 74,
            catalogItemId: 'cat-1',
          },
          {
            id: 'existing-1',
            type: WorkshopLineItemType.PART,
            itemNo: 'OLD',
            description: 'Existing',
            qty: 1,
            unitPrice: 5,
          },
        ],
      );

      expect(created).toEqual([
        expect.objectContaining({
          type: WorkshopLineItemType.PART,
          catalog_item_id: 'cat-1',
          part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
          quantity: new Prisma.Decimal(2),
        }),
      ]);
      expect(createMany).toHaveBeenCalledTimes(1);
    });

    it('returns no lines when nothing is new', async () => {
      const tx = { workshopTaskLineItem: { createMany: jest.fn() } };
      await expect(
        createNewTaskLineItems(tx as never, 'ten-1', 'task-1', []),
      ).resolves.toEqual([]);
      expect(tx.workshopTaskLineItem.createMany).not.toHaveBeenCalled();
    });
  });

  describe('validateCatalogItemIds', () => {
    const partItem = {
      type: WorkshopLineItemType.PART,
      itemNo: 'BP',
      description: 'Pads',
      qty: 1,
      unitPrice: 1,
      catalogItemId: 'cat-1',
    };

    it('counts stock items within the tenant scope', async () => {
      const count = jest.fn().mockResolvedValue(1);
      await validateCatalogItemIds(
        { catalogItem: { count } } as never,
        'ten-1',
        [partItem],
      );
      expect(count).toHaveBeenCalledWith({
        where: { id: { in: ['cat-1'] }, tenant_id: 'ten-1' },
      });
    });

    it('rejects a stock item outside the tenant', async () => {
      const count = jest.fn().mockResolvedValue(0);
      await expect(
        validateCatalogItemIds({ catalogItem: { count } } as never, 'ten-1', [
          partItem,
        ]),
      ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('answers an unknown catalogItemId with its own error code instead of HTTP_400', async () => {
      const count = jest.fn().mockResolvedValue(0);
      const error = await validateCatalogItemIds(
        { catalogItem: { count } } as never,
        'ten-1',
        [partItem],
      ).catch((e: unknown) => e);
      expect((error as BadRequestException).getResponse()).toMatchObject({
        code: 'WORKSHOP_INVALID_CATALOG_ITEM',
      });
    });

    it('skips the lookup for free-text parts', async () => {
      const count = jest.fn();
      await validateCatalogItemIds(
        { catalogItem: { count } } as never,
        'ten-1',
        [{ ...partItem, catalogItemId: undefined }],
      );
      expect(count).not.toHaveBeenCalled();
    });
  });

  describe('cancelled line items in a replace (AUT-2706)', () => {
    const line = (id: string, qty: number) => ({
      id,
      type: WorkshopLineItemType.PART,
      itemNo: 'P',
      description: 'd',
      qty,
      unitPrice: 1,
    });
    const existing = [
      { id: 'live', part_execution_status: null },
      {
        id: 'gone',
        part_execution_status: WorkshopPartLineExecutionStatus.CANCELLED,
      },
    ];

    it('ignores a submitted cancelled line and never re-deletes it', () => {
      const result = withoutCancelledLineItems(existing, {
        items: [line('live', 2), line('gone', 0)],
      } as never);
      expect(result.dto.items.map((i) => i.id)).toEqual(['live']);
      expect(result.submittedIds).toEqual(['live']);
      expect(result.existingItems.map((i) => i.id)).toEqual(['live']);
      expect(
        classifyDeletedLineItems(result.existingItems, result.submittedIds)
          .deletedIds,
      ).toEqual([]);
    });

    it('keeps a cancelled line untouched when the client omits it', () => {
      const result = withoutCancelledLineItems(existing, {
        items: [line('live', 2)],
      } as never);
      expect(
        classifyDeletedLineItems(result.existingItems, result.submittedIds)
          .deletedIds,
      ).toEqual([]);
    });

    it('still rejects quantity 0 on a live line', () => {
      expect(() =>
        assertSubmittedQuantitiesPositive({
          items: [line('live', 0)],
        } as never),
      ).toThrow(BadRequestException);
      expect(() =>
        assertSubmittedQuantitiesPositive({
          items: [line('live', 1)],
        } as never),
      ).not.toThrow();
    });
  });

  describe('classifyDeletedLineItems', () => {
    it('classifies unreferenced items for hard deletion', () => {
      const existing = [
        { id: 'item-1', part_execution_status: null },
        { id: 'item-2', part_execution_status: null },
      ];
      const submittedIds = ['item-1'];

      const result = classifyDeletedLineItems(existing, submittedIds);
      expect(result.deletedIds).toEqual(['item-2']);
      expect(result.hardDeleteIds).toEqual(['item-2']);
      expect(result.cancelIds).toEqual([]);
      expect(result.consumedIds).toEqual([]);
    });

    it('identifies when no items are deleted', () => {
      const existing = [{ id: 'item-1', part_execution_status: null }];
      const submittedIds = ['item-1', 'item-2'];

      const result = classifyDeletedLineItems(existing, submittedIds);
      expect(result.deletedIds).toEqual([]);
      expect(result.hardDeleteIds).toEqual([]);
    });

    it('classifies items with reservations as cancelled when not consumed', () => {
      const existing = [
        { id: 'item-1', part_execution_status: null },
        { id: 'item-2', part_execution_status: null },
      ];
      const submittedIds = ['item-1'];
      const reservations = [
        { workshop_task_line_item_id: 'item-2', quantity_consumed: 0 },
      ];

      const result = classifyDeletedLineItems(
        existing,
        submittedIds,
        reservations,
      );
      expect(result.deletedIds).toEqual(['item-2']);
      expect(result.hardDeleteIds).toEqual([]);
      expect(result.cancelIds).toEqual(['item-2']);
      expect(result.consumedIds).toEqual([]);
    });

    it('classifies items with consumed reservations as consumed', () => {
      const existing = [
        { id: 'item-1', part_execution_status: null },
        { id: 'item-2', part_execution_status: null },
      ];
      const submittedIds = ['item-1'];
      const reservations = [
        { workshop_task_line_item_id: 'item-2', quantity_consumed: 1 },
      ];

      const result = classifyDeletedLineItems(
        existing,
        submittedIds,
        reservations,
      );
      expect(result.deletedIds).toEqual(['item-2']);
      expect(result.hardDeleteIds).toEqual([]);
      expect(result.cancelIds).toEqual([]);
      expect(result.consumedIds).toEqual(['item-2']);
    });
  });

  describe('recalculateAndApplyOrderStatus', () => {
    it('reads the order status in tenant/site scope and keeps SCHEDULED', async () => {
      const tx = {
        workshopTask: {
          findMany: jest
            .fn()
            .mockResolvedValue([{ status: WorkshopTaskStatus.NOT_STARTED }]),
        },
        workshopOrder: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ status: WorkshopOrderStatus.SCHEDULED }),
        },
      } as any;
      const apply = jest.fn().mockResolvedValue(false);

      await recalculateAndApplyOrderStatus({
        tx,
        tenantId: 't1',
        orderId: 'o1',
        siteId: 's1',
        applyDerivedStatus: apply,
        addsWork: false,
      });

      expect(tx.workshopOrder.findFirst).toHaveBeenCalledWith({
        where: { id: 'o1', tenant_id: 't1', site_id: 's1' },
        select: { status: true, aborted_at: true },
      });
      expect(apply).toHaveBeenCalledWith(
        tx,
        't1',
        'o1',
        WorkshopOrderStatus.SCHEDULED,
      );
    });
  });

  describe('recalculateAndApplyOrderStatus on a stopped order (AUT-3202)', () => {
    it.each([
      { addsWork: false, calls: 0 },
      { addsWork: true, calls: 1 },
    ])(
      'applies the derived status $calls times when addsWork is $addsWork',
      async ({ addsWork, calls }) => {
        const tx = {
          workshopTask: {
            findMany: jest
              .fn()
              .mockResolvedValue([{ status: WorkshopTaskStatus.PAUSED }]),
          },
          workshopOrder: {
            findFirst: jest.fn().mockResolvedValue({
              status: WorkshopOrderStatus.COMPLETED,
              aborted_at: new Date('2026-03-12T08:00:00Z'),
            }),
          },
        } as any;
        const apply = jest.fn().mockResolvedValue(true);

        await recalculateAndApplyOrderStatus({
          tx,
          tenantId: 't1',
          orderId: 'o1',
          siteId: 's1',
          applyDerivedStatus: apply,
          addsWork,
        });

        expect(apply).toHaveBeenCalledTimes(calls);
      },
    );
  });

  describe('executeApplyDerivedOrderStatus', () => {
    it('does not revert an accepted order (INTAKE) back to SCHEDULED', async () => {
      const tx = {
        workshopOrder: {
          findFirst: jest
            .fn()
            .mockResolvedValue({ status: WorkshopOrderStatus.INTAKE }),
          updateMany: jest.fn(),
        },
      } as any;
      const domainEventStore = { append: jest.fn() } as any;

      const result = await executeApplyDerivedOrderStatus({
        tx,
        tenantId: 't1',
        siteId: 's1',
        orderId: 'o1',
        nextOrderStatus: WorkshopOrderStatus.SCHEDULED,
        domainEventStore,
      });

      expect(result).toBe(false);
      expect(tx.workshopOrder.updateMany).not.toHaveBeenCalled();
      expect(domainEventStore.append).not.toHaveBeenCalled();
    });
  });

  describe('resolveOrderStatusConflict', () => {
    it('rethrows non-ConflictException errors', async () => {
      const tx = {} as any;
      await expect(
        resolveOrderStatusConflict({
          tx,
          tenantId: 'ten-1',
          orderId: 'wo-1',
          nextOrderStatus: WorkshopOrderStatus.COMPLETED,
          error: new Error('DB error'),
          siteId: 'site-1',
        }),
      ).rejects.toThrow('DB error');
    });

    it('throws NotFoundException if latest order cannot be found', async () => {
      const tx = {
        workshopOrder: {
          findFirst: jest.fn().mockResolvedValue(null),
        },
      } as any;

      await expect(
        resolveOrderStatusConflict({
          tx,
          tenantId: 'ten-1',
          orderId: 'wo-1',
          nextOrderStatus: WorkshopOrderStatus.COMPLETED,
          error: new ConflictException('race'),
          siteId: 'site-1',
        }),
      ).rejects.toThrow(NotFoundException);
    });

    it('returns false if latest order is INVOICED', async () => {
      const tx = {
        workshopOrder: {
          findFirst: jest.fn().mockResolvedValue({
            status: WorkshopOrderStatus.INVOICED,
          }),
        },
      } as any;

      const result = await resolveOrderStatusConflict({
        tx,
        tenantId: 'ten-1',
        orderId: 'wo-1',
        nextOrderStatus: WorkshopOrderStatus.COMPLETED,
        error: new ConflictException('race'),
        siteId: 'site-1',
      });
      expect(result).toBe(false);
    });

    it('returns true if latest order has already reached next status', async () => {
      const tx = {
        workshopOrder: {
          findFirst: jest.fn().mockResolvedValue({
            status: WorkshopOrderStatus.COMPLETED,
          }),
        },
      } as any;

      const result = await resolveOrderStatusConflict({
        tx,
        tenantId: 'ten-1',
        orderId: 'wo-1',
        nextOrderStatus: WorkshopOrderStatus.COMPLETED,
        error: new ConflictException('race'),
        siteId: 'site-1',
      });
      expect(result).toBe(true);
    });

    it('rethrows ConflictException if latest order reached an incompatible status', async () => {
      const tx = {
        workshopOrder: {
          findFirst: jest.fn().mockResolvedValue({
            status: WorkshopOrderStatus.INTAKE,
          }),
        },
      } as any;

      const conflict = new ConflictException('race');
      await expect(
        resolveOrderStatusConflict({
          tx,
          tenantId: 'ten-1',
          orderId: 'wo-1',
          nextOrderStatus: WorkshopOrderStatus.COMPLETED,
          error: conflict,
          siteId: 'site-1',
        }),
      ).rejects.toBe(conflict);
    });
  });

  describe('resolveDefaultTaskScheduledDate', () => {
    it('scopes site lookup by active siteId', async () => {
      const tx = {
        site: {
          findFirst: jest.fn().mockResolvedValue({ timezone: 'Europe/Berlin' }),
        },
      } as any;

      const date = await resolveDefaultTaskScheduledDate(
        tx,
        'ten-1',
        { tasks: [], scheduled_start_at: new Date('2026-09-10T10:00:00Z') },
        'site-99',
      );

      expect(tx.site.findFirst).toHaveBeenCalledWith({
        where: {
          tenant_id: 'ten-1',
          id: 'site-99',
          is_active: true,
        },
        select: { timezone: true },
      });
      expect(date).toBeDefined();
    });
  });

  describe('assertLineQuantityDemand', () => {
    it('passes when submitted quantity meets or exceeds consumed + active demand', () => {
      const existingItems = [{ id: 'line-1' }];
      const dto = {
        expectedLineItemsVersion: 1,
        items: [
          {
            id: 'line-1',
            type: WorkshopLineItemType.PART,
            itemNo: 'P-1',
            description: 'Part 1',
            qty: 5,
            unitPrice: 10,
          },
        ],
      };
      const reservations = [
        {
          workshop_task_line_item_id: 'line-1',
          quantity: 4,
          quantity_consumed: 1,
          quantity_returned: 0,
          status: PartsReservationStatus.OPEN,
        },
      ];

      expect(() =>
        assertLineQuantityDemand(existingItems, dto, reservations),
      ).not.toThrow();
    });

    it('throws ConflictException when requested quantity is less than minimum quantity', () => {
      const existingItems = [{ id: 'line-1' }];
      const dto = {
        expectedLineItemsVersion: 1,
        items: [
          {
            id: 'line-1',
            type: WorkshopLineItemType.PART,
            itemNo: 'P-1',
            description: 'Part 1',
            qty: 2,
            unitPrice: 10,
          },
        ],
      };
      const reservations = [
        {
          workshop_task_line_item_id: 'line-1',
          quantity: 4,
          quantity_consumed: 1,
          quantity_returned: 0,
          status: PartsReservationStatus.OPEN,
        },
      ];

      expect(() =>
        assertLineQuantityDemand(existingItems, dto, reservations),
      ).toThrow(
        new ConflictException({
          code: 'WORKSHOP_LINE_HAS_STAGED_PARTS',
          message:
            'Workshop line quantity cannot be reduced below allocated or consumed demand',
        }),
      );
    });

    it('throws ConflictException when parts reservation has negative remaining demand', () => {
      const existingItems = [{ id: 'line-1' }];
      const dto = {
        expectedLineItemsVersion: 1,
        items: [
          {
            id: 'line-1',
            type: WorkshopLineItemType.PART,
            itemNo: 'P-1',
            description: 'Part 1',
            qty: 5,
            unitPrice: 10,
          },
        ],
      };
      const reservations = [
        {
          workshop_task_line_item_id: 'line-1',
          quantity: 2,
          quantity_consumed: 3,
          quantity_returned: 0,
          status: PartsReservationStatus.OPEN,
        },
      ];

      expect(() =>
        assertLineQuantityDemand(existingItems, dto, reservations),
      ).toThrow(
        new ConflictException(
          'Parts reservation line-1 has invalid negative remaining demand',
        ),
      );
    });

    it('ignores cancelled or completed reservations when calculating active commitment', () => {
      const existingItems = [{ id: 'line-1' }];
      const dto = {
        expectedLineItemsVersion: 1,
        items: [
          {
            id: 'line-1',
            type: WorkshopLineItemType.PART,
            itemNo: 'P-1',
            description: 'Part 1',
            qty: 1,
            unitPrice: 10,
          },
        ],
      };
      const reservations = [
        {
          workshop_task_line_item_id: 'line-1',
          quantity: 10,
          quantity_consumed: 0,
          quantity_returned: 0,
          status: PartsReservationStatus.CANCELLED,
        },
      ];

      expect(() =>
        assertLineQuantityDemand(existingItems, dto, reservations),
      ).not.toThrow();
    });

    it('throws WORKSHOP_LINE_CONSUMED_PARTS_MUST_BE_UNDONE when deleting or reducing below consumed even with returnLocationId', () => {
      const existingItems = [{ id: 'line-1' }];
      const dto = {
        expectedLineItemsVersion: 1,
        returnLocationId: 'bin-1',
        items: [],
      };
      const reservations = [
        {
          workshop_task_line_item_id: 'line-1',
          quantity: 2,
          quantity_consumed: 2,
          quantity_returned: 0,
          status: PartsReservationStatus.FULFILLED,
        },
      ];

      expect(() =>
        assertLineQuantityDemand(existingItems, dto, reservations),
      ).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: 'WORKSHOP_LINE_CONSUMED_PARTS_MUST_BE_UNDONE',
          }),
        }),
      );
    });

    it('names the staged parts first when a line is lowered below its issued quantity (AUT-4827)', () => {
      const issued = {
        workshop_task_line_item_id: 'line-1',
        quantity: 4,
        quantity_consumed: 4,
        quantity_returned: 0,
        status: PartsReservationStatus.FULFILLED,
      };
      const staged = {
        ...issued,
        quantity: 2,
        quantity_consumed: 0,
        quantity_staged: 2,
        status: PartsReservationStatus.STAGED,
      };
      type History = Parameters<typeof assertLineQuantityDemand>[2];
      const lower = (reservations: History) => () =>
        assertLineQuantityDemand(
          [{ id: 'line-1' }],
          {
            expectedLineItemsVersion: 1,
            items: [
              {
                id: 'line-1',
                type: WorkshopLineItemType.PART,
                itemNo: 'P-1',
                description: 'Spark plug',
                qty: 3,
                unitPrice: 10,
              },
            ],
          },
          reservations,
        );
      const refusal = (code: string) =>
        expect.objectContaining({
          response: expect.objectContaining({ code }),
        });

      expect(lower([issued, staged])).toThrow(
        refusal('WORKSHOP_LINE_HAS_STAGED_PARTS'),
      );
      expect(lower([issued])).toThrow(
        refusal('WORKSHOP_LINE_CONSUMED_PARTS_MUST_BE_UNDONE'),
      );
    });

    it('throws WORKSHOP_LINE_HAS_STAGED_PARTS when deleting a staged line without returnLocationId', () => {
      const existingItems = [{ id: 'line-1' }];
      const dto = {
        expectedLineItemsVersion: 1,
        items: [],
      };
      const reservations = [
        {
          workshop_task_line_item_id: 'line-1',
          quantity: 2,
          quantity_consumed: 0,
          quantity_returned: 0,
          quantity_staged: 2,
          status: PartsReservationStatus.STAGED,
        },
      ];

      expect(() =>
        assertLineQuantityDemand(existingItems, dto, reservations),
      ).toThrow(
        expect.objectContaining({
          response: expect.objectContaining({
            code: 'WORKSHOP_LINE_HAS_STAGED_PARTS',
          }),
        }),
      );
    });

    it('allows deleting a staged non-consumed line when returnLocationId is provided', () => {
      const existingItems = [{ id: 'line-1' }];
      const dto = {
        expectedLineItemsVersion: 1,
        returnLocationId: 'bin-1',
        items: [],
      };
      const reservations = [
        {
          workshop_task_line_item_id: 'line-1',
          quantity: 2,
          quantity_consumed: 0,
          quantity_returned: 0,
          quantity_staged: 2,
          status: PartsReservationStatus.STAGED,
        },
      ];

      expect(() =>
        assertLineQuantityDemand(existingItems, dto, reservations),
      ).not.toThrow();
    });
  });

  describe('handleDeletedLineItems', () => {
    it('returns early when no items are deleted', async () => {
      const ctx = {
        tx: {
          workshopTaskLineItem: {
            deleteMany: jest.fn(),
            updateMany: jest.fn(),
          },
        } as any,
        tenantId: 'ten-1',
        siteId: 'site-1',
        taskId: 'task-1',
      };
      const existing = [{ id: 'line-1', part_execution_status: null }];
      const submittedIds = ['line-1'];

      await handleDeletedLineItems(ctx, existing, submittedIds, []);

      expect(ctx.tx.workshopTaskLineItem.deleteMany).not.toHaveBeenCalled();
      expect(ctx.tx.workshopTaskLineItem.updateMany).not.toHaveBeenCalled();
    });

    it('releases active reservations via releaseReservation callback', async () => {
      const releaseMock = jest.fn().mockResolvedValue(undefined);
      const ctx = {
        tx: {
          workshopTaskLineItem: {
            deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
            updateMany: jest.fn(),
          },
          partsReservation: { findMany: jest.fn().mockResolvedValue([]) },
        } as any,
        tenantId: 'ten-1',
        siteId: 'site-1',
        taskId: 'task-1',
        returnLocationId: 'loc-ret',
        releaseReservation: releaseMock,
      };
      const existing = [{ id: 'line-1', part_execution_status: null }];
      const submittedIds: string[] = [];
      const reservations = [
        {
          id: 'res-1',
          workshop_task_line_item_id: 'line-1',
          quantity: 5,
          quantity_consumed: 0,
          quantity_returned: 0,
          quantity_staged: 2,
          status: PartsReservationStatus.STAGED,
        },
      ];

      await handleDeletedLineItems(ctx, existing, submittedIds, reservations);

      expect(releaseMock).toHaveBeenCalledWith(
        'res-1',
        { returnLocationId: 'loc-ret' },
        ctx.tx,
      );
      // AUT-4593: the removed line's part leaves a draft that was never sent.
      expect(ctx.tx.partsReservation.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            workshop_task_line_item: { id: { in: ['line-1'] } },
          }),
        }),
      );
    });

    it('throws ConflictException when consumed line items are deleted without active reservations', async () => {
      const ctx = {
        tx: {} as any,
        tenantId: 'ten-1',
        siteId: 'site-1',
        taskId: 'task-1',
      };
      const existing = [{ id: 'line-1', part_execution_status: null }];
      const submittedIds: string[] = [];
      const reservations = [
        {
          id: 'res-1',
          workshop_task_line_item_id: 'line-1',
          quantity: 2,
          quantity_consumed: 2,
          quantity_returned: 0,
          quantity_staged: 0,
          status: PartsReservationStatus.FULFILLED,
        },
      ];

      await expect(
        handleDeletedLineItems(ctx, existing, submittedIds, reservations),
      ).rejects.toThrow(
        new ConflictException(
          'Consumed line items must be released before removal',
        ),
      );
    });

    it('hard-deletes lines that have no operational history and are unconsumed', async () => {
      const ctx = {
        tx: {
          workshopTaskLineItem: {
            deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
            updateMany: jest.fn(),
          },
        } as any,
        tenantId: 'ten-1',
        siteId: 'site-1',
        taskId: 'task-1',
      };
      const existing = [{ id: 'line-1', part_execution_status: null }];
      const submittedIds: string[] = [];

      await handleDeletedLineItems(ctx, existing, submittedIds, []);

      expect(ctx.tx.workshopTaskLineItem.deleteMany).toHaveBeenCalledWith({
        where: {
          tenant_id: 'ten-1',
          workshop_task_id: 'task-1',
          id: { in: ['line-1'] },
          workshop_task: { workshop_order: { site_id: 'site-1' } },
        },
      });
    });

    it('cancels lines that have operational history but are unconsumed', async () => {
      const ctx = {
        tx: {
          workshopTaskLineItem: {
            deleteMany: jest.fn(),
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          },
        } as any,
        tenantId: 'ten-1',
        siteId: 'site-1',
        taskId: 'task-1',
      };
      const existing = [{ id: 'line-1', part_execution_status: null }];
      const submittedIds: string[] = [];
      const reservations = [
        {
          id: 'res-1',
          workshop_task_line_item_id: 'line-1',
          quantity: 2,
          quantity_consumed: 0,
          quantity_returned: 2,
          quantity_staged: 0,
          status: PartsReservationStatus.CANCELLED,
        },
      ];

      await handleDeletedLineItems(ctx, existing, submittedIds, reservations);

      expect(ctx.tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith({
        where: {
          tenant_id: 'ten-1',
          workshop_task_id: 'task-1',
          id: { in: ['line-1'] },
          workshop_task: { workshop_order: { site_id: 'site-1' } },
        },
        data: {
          part_execution_status: WorkshopPartLineExecutionStatus.CANCELLED,
        },
      });
    });
  });

  describe('updateExistingTaskLineItems', () => {
    it('returns early when there are no items with an id to update', async () => {
      const ctx = {
        tx: {
          workshopTaskLineItem: { updateMany: jest.fn() },
          partsReservation: { findMany: jest.fn() },
        } as any,
        tenantId: 'ten-1',
        siteId: 'site-1',
        taskId: 'task-1',
      };

      await updateExistingTaskLineItems(ctx, [
        {
          type: WorkshopLineItemType.LABOR,
          itemNo: 'LAB-1',
          description: 'New item',
          qty: 1,
          unitPrice: 50,
        },
      ]);

      expect(ctx.tx.workshopTaskLineItem.updateMany).not.toHaveBeenCalled();
      expect(ctx.tx.partsReservation.findMany).not.toHaveBeenCalled();
    });

    it('updates labor item fields correctly', async () => {
      const ctx = {
        tx: {
          workshopTaskLineItem: {
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          },
          partsReservation: { findMany: jest.fn().mockResolvedValue([]) },
        } as any,
        tenantId: 'ten-1',
        siteId: 'site-1',
        taskId: 'task-1',
      };

      await updateExistingTaskLineItems(ctx, [
        {
          id: 'labor-1',
          type: WorkshopLineItemType.LABOR,
          itemNo: 'LAB-1',
          description: 'Oil change',
          qty: 2,
          unitPrice: 60,
          actualHours: 1.5,
          standardAw: 2,
          internalCostRate: 40,
          laborOperationId: 'op-123',
        },
      ]);

      expect(ctx.tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'labor-1',
          tenant_id: 'ten-1',
          workshop_task_id: 'task-1',
          workshop_task: { workshop_order: { site_id: 'site-1' } },
        },
        data: {
          description: 'Oil change',
          quantity: new Prisma.Decimal(2),
          unit_price: new Prisma.Decimal(60),
          actual_hours: new Prisma.Decimal(1.5),
          standard_aw: new Prisma.Decimal(2),
          internal_cost_rate: new Prisma.Decimal(40),
          labor_operation_id: 'op-123',
        },
      });
    });

    it('computes CONSUMED execution status when consumed >= requested qty', async () => {
      const ctx = {
        tx: {
          workshopTaskLineItem: {
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
            findMany: jest
              .fn()
              .mockResolvedValue([
                { id: 'part-1', catalog_item_id: 'catalog-1' },
              ]),
          },
          partsReservation: {
            findMany: jest.fn().mockResolvedValue([
              {
                workshop_task_line_item_id: 'part-1',
                quantity_consumed: new Prisma.Decimal(2),
                quantity_staged: new Prisma.Decimal(0),
              },
            ]),
          },
        } as any,
        tenantId: 'ten-1',
        siteId: 'site-1',
        taskId: 'task-1',
      };

      await updateExistingTaskLineItems(ctx, [
        {
          id: 'part-1',
          type: WorkshopLineItemType.PART,
          itemNo: 'P-1',
          description: 'Filter',
          qty: 2,
          unitPrice: 15,
        },
      ]);

      expect(ctx.tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            part_execution_status: WorkshopPartLineExecutionStatus.CONSUMED,
          }),
        }),
      );
    });

    it('computes STAGED execution status when staged > 0 and consumed < requested qty', async () => {
      const ctx = {
        tx: {
          workshopTaskLineItem: {
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
            findMany: jest
              .fn()
              .mockResolvedValue([
                { id: 'part-1', catalog_item_id: 'catalog-1' },
              ]),
          },
          partsReservation: {
            findMany: jest.fn().mockResolvedValue([
              {
                workshop_task_line_item_id: 'part-1',
                quantity_consumed: new Prisma.Decimal(0),
                quantity_staged: new Prisma.Decimal(2),
              },
            ]),
          },
        } as any,
        tenantId: 'ten-1',
        siteId: 'site-1',
        taskId: 'task-1',
      };

      await updateExistingTaskLineItems(ctx, [
        {
          id: 'part-1',
          type: WorkshopLineItemType.PART,
          itemNo: 'P-1',
          description: 'Filter',
          qty: 2,
          unitPrice: 15,
        },
      ]);

      expect(ctx.tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            part_execution_status: WorkshopPartLineExecutionStatus.STAGED,
          }),
        }),
      );
    });

    it('computes PENDING_PICK execution status when neither consumed nor staged', async () => {
      const ctx = {
        tx: {
          workshopTaskLineItem: {
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
            findMany: jest
              .fn()
              .mockResolvedValue([
                { id: 'part-1', catalog_item_id: 'catalog-1' },
              ]),
          },
          partsReservation: { findMany: jest.fn().mockResolvedValue([]) },
        } as any,
        tenantId: 'ten-1',
        siteId: 'site-1',
        taskId: 'task-1',
      };

      await updateExistingTaskLineItems(ctx, [
        {
          id: 'part-1',
          type: WorkshopLineItemType.PART,
          itemNo: 'P-1',
          description: 'Filter',
          qty: 2,
          unitPrice: 15,
        },
      ]);

      expect(ctx.tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.objectContaining({
            part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
          }),
        }),
      );
    });

    it('does not rewrite part execution status for free-text lines', async () => {
      const ctx = {
        tx: {
          workshopTaskLineItem: {
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
            findMany: jest
              .fn()
              .mockResolvedValue([{ id: 'part-1', catalog_item_id: null }]),
          },
          partsReservation: { findMany: jest.fn().mockResolvedValue([]) },
        } as any,
        tenantId: 'ten-1',
        siteId: 'site-1',
        taskId: 'task-1',
      };

      await updateExistingTaskLineItems(ctx, [
        {
          id: 'part-1',
          type: WorkshopLineItemType.PART,
          itemNo: 'MISC',
          description: 'Consumable',
          qty: 1,
          unitPrice: 12,
        },
      ]);

      expect(ctx.tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith(
        expect.objectContaining({
          data: expect.not.objectContaining({
            part_execution_status: expect.anything(),
          }),
        }),
      );
    });
  });

  describe('lockWorkshopRows', () => {
    it('returns early when ids array is empty', async () => {
      const tx = { $queryRaw: jest.fn() } as any;
      await lockWorkshopRows({
        tx,
        tableName: 'workshop_tasks',
        tenantId: 'ten-1',
        ids: [],
      });
      expect(tx.$queryRaw).not.toHaveBeenCalled();
    });

    it('locks workshop_tasks with siteId via joined workshop_orders query', async () => {
      const tx = { $queryRaw: jest.fn().mockResolvedValue([]) } as any;
      await lockWorkshopRows({
        tx,
        tableName: 'workshop_tasks',
        tenantId: 'ten-1',
        ids: ['task-2', 'task-1'],
        siteId: 'site-1',
      });
      expect(tx.$queryRaw).toHaveBeenCalled();
    });

    it('locks generic table rows for parts_reservations', async () => {
      const tx = { $queryRaw: jest.fn().mockResolvedValue([]) } as any;
      await lockWorkshopRows({
        tx,
        tableName: 'parts_reservations',
        tenantId: 'ten-1',
        ids: ['res-1'],
      });
      expect(tx.$queryRaw).toHaveBeenCalled();
    });
  });

  describe('findLineReservationHistory', () => {
    it('returns empty array when existingItems is empty', async () => {
      const tx = {
        partsReservation: { findMany: jest.fn() },
      } as any;

      const result = await findLineReservationHistory(
        tx,
        'ten-1',
        'site-1',
        [],
      );

      expect(result).toEqual([]);
      expect(tx.partsReservation.findMany).not.toHaveBeenCalled();
    });

    it('queries partsReservation scoped to tenant and site', async () => {
      const tx = {
        partsReservation: {
          findMany: jest.fn().mockResolvedValue([{ id: 'res-1' }]),
        },
      } as any;

      const result = await findLineReservationHistory(tx, 'ten-1', 'site-1', [
        { id: 'line-1' },
      ]);

      expect(result).toEqual([{ id: 'res-1' }]);
      expect(tx.partsReservation.findMany).toHaveBeenCalledWith({
        where: {
          tenant_id: 'ten-1',
          workshop_task_line_item_id: { in: ['line-1'] },
          workshop_task_line_item: {
            workshop_task: { workshop_order: { site_id: 'site-1' } },
          },
        },
        select: {
          id: true,
          workshop_task_line_item_id: true,
          quantity: true,
          quantity_consumed: true,
          quantity_returned: true,
          quantity_staged: true,
          quantity_received: true,
          kind: true,
          status: true,
        },
      });
    });
  });

  describe('releaseDeletedLineReservations', () => {
    it('filters active reservations for deleted items and invokes releaseReservation', async () => {
      const releaseMock = jest.fn().mockResolvedValue(undefined);
      const ctx = {
        tx: {} as any,
        tenantId: 'ten-1',
        siteId: 'site-1',
        taskId: 'task-1',
        returnLocationId: 'loc-1',
        releaseReservation: releaseMock,
      };
      const reservations = [
        {
          id: 'res-1',
          workshop_task_line_item_id: 'line-1',
          quantity: 2,
          quantity_consumed: 0,
          quantity_returned: 0,
          quantity_staged: 2,
          status: PartsReservationStatus.STAGED,
        },
        {
          id: 'res-2',
          workshop_task_line_item_id: 'line-2', // not in deletedIds
          quantity: 2,
          quantity_consumed: 0,
          quantity_returned: 0,
          quantity_staged: 2,
          status: PartsReservationStatus.STAGED,
        },
        {
          id: 'res-3',
          workshop_task_line_item_id: 'line-1',
          quantity: 2,
          quantity_consumed: 0,
          quantity_returned: 2,
          quantity_staged: 0,
          status: PartsReservationStatus.CANCELLED, // inactive slice
        },
      ];

      const result = await releaseDeletedLineReservations(
        ctx,
        ['line-1'],
        reservations,
      );

      expect(result).toHaveLength(1);
      expect(result[0].id).toBe('res-1');
      expect(releaseMock).toHaveBeenCalledWith(
        'res-1',
        { returnLocationId: 'loc-1' },
        ctx.tx,
      );
    });
  });

  describe('executeLineDeletionsAndCancellations', () => {
    it('executes deleteMany and updateMany scoped to tenant and site', async () => {
      const ctx = {
        tx: {
          workshopTaskLineItem: {
            deleteMany: jest.fn().mockResolvedValue({ count: 1 }),
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          },
        } as any,
        tenantId: 'ten-1',
        siteId: 'site-1',
        taskId: 'task-1',
      };

      await executeLineDeletionsAndCancellations(ctx, ['hard-1'], ['cancel-1']);

      expect(ctx.tx.workshopTaskLineItem.deleteMany).toHaveBeenCalledWith({
        where: {
          tenant_id: 'ten-1',
          workshop_task_id: 'task-1',
          id: { in: ['hard-1'] },
          workshop_task: { workshop_order: { site_id: 'site-1' } },
        },
      });

      expect(ctx.tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith({
        where: {
          tenant_id: 'ten-1',
          workshop_task_id: 'task-1',
          id: { in: ['cancel-1'] },
          workshop_task: { workshop_order: { site_id: 'site-1' } },
        },
        data: {
          part_execution_status: WorkshopPartLineExecutionStatus.CANCELLED,
        },
      });
    });
  });

  describe('computePartItemExecutionStatus', () => {
    it('returns CONSUMED when consumed >= requested qty', () => {
      const status = computePartItemExecutionStatus(2, [
        {
          workshop_task_line_item_id: 'line-1',
          quantity_consumed: 2,
          quantity_staged: 0,
        },
      ]);
      expect(status).toBe(WorkshopPartLineExecutionStatus.CONSUMED);
    });

    it.each([
      [2, 0, 2, WorkshopPartLineExecutionStatus.STAGED],
      [2, 1, 1, WorkshopPartLineExecutionStatus.STAGED],
      [3, 0, 2, WorkshopPartLineExecutionStatus.PENDING_PICK],
      [3, 1, 1, WorkshopPartLineExecutionStatus.PENDING_PICK],
    ])(
      'qty %d with %d consumed and %d staged is %s',
      (qty, consumed, staged, expected) => {
        const status = computePartItemExecutionStatus(qty, [
          {
            workshop_task_line_item_id: 'line-1',
            quantity_consumed: consumed,
            quantity_staged: staged,
          },
        ]);
        expect(status).toBe(expected);
      },
    );

    it('returns PENDING_PICK when no quantity is staged or consumed', () => {
      const status = computePartItemExecutionStatus(2, [
        {
          workshop_task_line_item_id: 'line-1',
          quantity_consumed: 0,
          quantity_staged: 0,
        },
      ]);
      expect(status).toBe(WorkshopPartLineExecutionStatus.PENDING_PICK);
    });
  });

  describe('derivePartExecutionStatusMap', () => {
    it('derives execution status map for parts and ignores labor items', () => {
      const items = [
        {
          id: 'part-1',
          type: WorkshopLineItemType.PART,
          qty: 2,
          unitPrice: 10,
          itemNo: 'P-1',
          description: 'Part',
        },
        {
          id: 'labor-1',
          type: WorkshopLineItemType.LABOR,
          qty: 1,
          unitPrice: 50,
          itemNo: 'L-1',
          description: 'Labor',
        },
      ];
      const reservationsByLine = new Map([
        [
          'part-1',
          [
            {
              workshop_task_line_item_id: 'part-1',
              quantity_consumed: 2,
              quantity_staged: 0,
            },
          ],
        ],
      ]);

      const map = derivePartExecutionStatusMap(
        items,
        reservationsByLine,
        new Map([['part-1', 'catalog-1']]),
      );
      expect(map.get('part-1')).toBe(WorkshopPartLineExecutionStatus.CONSUMED);
      expect(map.has('labor-1')).toBe(false);
    });
  });

  describe('groupReservationsByLine and fetchPartLineReservations', () => {
    it('groups reservations by line item id', () => {
      const res1 = {
        workshop_task_line_item_id: 'line-1',
        quantity_consumed: 1,
        quantity_staged: 0,
      };
      const res2 = {
        workshop_task_line_item_id: 'line-1',
        quantity_consumed: 0,
        quantity_staged: 1,
      };
      const res3 = {
        workshop_task_line_item_id: 'line-2',
        quantity_consumed: 0,
        quantity_staged: 0,
      };

      const grouped = groupReservationsByLine([res1, res2, res3]);
      expect(grouped.get('line-1')).toEqual([res1, res2]);
      expect(grouped.get('line-2')).toEqual([res3]);
    });

    it('returns empty array when partLineIds is empty', async () => {
      const tx = { partsReservation: { findMany: jest.fn() } } as any;
      const res = await fetchPartLineReservations(tx, 'ten-1', []);
      expect(res).toEqual([]);
      expect(tx.partsReservation.findMany).not.toHaveBeenCalled();
    });
  });

  describe('executeExistingLineItemUpdates', () => {
    it('updates items with status from status map', async () => {
      const ctx = {
        tx: {
          workshopTaskLineItem: {
            updateMany: jest.fn().mockResolvedValue({ count: 1 }),
          },
        } as any,
        tenantId: 'ten-1',
        siteId: 'site-1',
        taskId: 'task-1',
      };
      const items = [
        {
          id: 'part-1',
          type: WorkshopLineItemType.PART,
          qty: 2,
          unitPrice: 10,
          itemNo: 'P-1',
          description: 'Part',
        },
      ];
      const statusMap = new Map([
        ['part-1', WorkshopPartLineExecutionStatus.CONSUMED],
      ]);

      await executeExistingLineItemUpdates(ctx, items, statusMap);

      expect(ctx.tx.workshopTaskLineItem.updateMany).toHaveBeenCalledWith({
        where: {
          id: 'part-1',
          tenant_id: 'ten-1',
          workshop_task_id: 'task-1',
          workshop_task: { workshop_order: { site_id: 'site-1' } },
        },
        data: expect.objectContaining({
          part_execution_status: WorkshopPartLineExecutionStatus.CONSUMED,
        }),
      });
    });
  });
});

describe('fixed-price line persistence (AUT-4352)', () => {
  const item = {
    type: 'LABOR' as const,
    itemNo: 'AU',
    description: 'Emissions test',
    qty: 1,
    unitPrice: 0,
    standardAw: 0.5,
  };

  it('stores the flag on a new and on an updated labor line', () => {
    expect(
      buildNewTaskLineItemRecord('ten-1', 'task-1', {
        ...item,
        isFixedPrice: true,
      }).is_fixed_price,
    ).toBe(true);
    expect(
      buildExistingLineItemUpdateData({
        ...item,
        id: 'line-1',
        isFixedPrice: true,
      }).is_fixed_price,
    ).toBe(true);
  });

  it('keeps the stored flag when it is not sent', () => {
    expect(
      buildExistingLineItemUpdateData({ ...item, id: 'line-1' }),
    ).not.toHaveProperty('is_fixed_price');
  });
});
