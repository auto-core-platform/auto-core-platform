import { describe, expect, it } from 'vitest';
import {
  PartsReservationStatus,
  Prisma,
  WorkshopLineItemType,
  WorkshopOrderStatus,
  WorkshopPartLineExecutionStatus,
  WorkshopTaskStatus,
} from '@prisma/client';
import type { MechanicQueueItemDto } from './dto/mechanic-queue-item.dto.js';
import {
  ACTIVE_OR_BLOCKED_STATUSES,
  buildScheduledDateFilter,
  mapToMechanicQueueItem,
  putActiveSiteFirst,
  mapToMechanicTaskDetail,
  type RawQueueTaskRecord,
  type RawTaskDetailRecord,
  sortMechanicQueueItems,
} from './mechanic-queue.mapper.js';

describe('mechanic-queue.mapper', () => {
  it('builds scheduled date filter correctly', () => {
    const today = new Date('2026-09-10T00:00:00Z');
    const filter = buildScheduledDateFilter(today, ACTIVE_OR_BLOCKED_STATUSES);
    expect(filter.OR).toEqual([
      { scheduled_date: null },
      { scheduled_date: today },
      {
        scheduled_date: { lt: today },
        status: { in: ACTIVE_OR_BLOCKED_STATUSES },
      },
    ]);
  });

  it('maps queue item correctly', () => {
    const raw = {
      id: 'task-1',
      title: 'Brake inspection',
      status: WorkshopTaskStatus.NOT_STARTED,
      sequence: 1,
      scheduled_date: new Date('2026-09-10T00:00:00Z'),
      updatedAt: new Date('2026-09-10T08:00:00Z'),
      workshop_order: {
        id: 'order-1',
        order_number: 'WO-101',
        reported_issue: 'Squeaking sound',
        scheduled_start_at: new Date('2026-09-10T08:00:00Z'),
        scheduled_end_at: null,
        stagingLocation: { code: 'ZZ-TOTE-W1' },
        vehicle: {
          id: 'v-1',
          make: 'Audi',
          model: 'A4',
          year: 2021,
          plate: 'W-1234',
        },
      },
      bay: { id: 'bay-1', name: 'Bay 1' },
      line_items: [
        {
          id: 'li-1',
          description: 'Brake pads',
          quantity: 2,
          part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
          catalog_item_id: 'cat-1',
          parts_reservations: [],
        },
        {
          id: 'li-text',
          description: 'Motoröl 5W-30',
          quantity: 1,
          part_execution_status: null,
          catalog_item_id: null,
          parts_reservations: [],
        },
        {
          id: 'li-req',
          description: 'Wischer',
          quantity: 1,
          part_execution_status: WorkshopPartLineExecutionStatus.REQUESTED,
          catalog_item_id: null,
          parts_reservations: [],
        },
      ],
    };

    const mapped = mapToMechanicQueueItem(raw);
    expect(mapped).toEqual({
      taskId: 'task-1',
      taskTitle: 'Brake inspection',
      taskStatus: WorkshopTaskStatus.NOT_STARTED,
      orderId: 'order-1',
      orderNumber: 'WO-101',
      siteName: null,
      reportedComplaint: 'Squeaking sound',
      hasWorkshopNote: false,
      vehicle: {
        id: 'v-1',
        make: 'Audi',
        model: 'A4',
        year: 2021,
        plate: 'W-1234',
      },
      bay: { id: 'bay-1', name: 'Bay 1' },
      stagingToteCode: 'ZZ-TOTE-W1',
      sequence: 1,
      scheduledDate: '2026-09-10',
      orderScheduledStartAt: '2026-09-10T08:00:00.000Z',
      orderScheduledEndAt: null,
      priority: null,
      pickupPromisedAt: null,
      hasOpenLaborEntry: false,
      laborStartedAt: null,
      partLines: [
        {
          id: 'li-1',
          description: 'Brake pads',
          qty: 2,
          partExecutionStatus: WorkshopPartLineExecutionStatus.PENDING_PICK,
          blocksCompletion: true,
        },
        {
          id: 'li-text',
          description: 'Motoröl 5W-30',
          qty: 1,
          partExecutionStatus: null,
          blocksCompletion: false,
        },
        {
          id: 'li-req',
          description: 'Wischer',
          qty: 1,
          partExecutionStatus: WorkshopPartLineExecutionStatus.REQUESTED,
          blocksCompletion: true,
        },
      ],
      updatedAt: raw.updatedAt,
    });
  });

  it('maps task detail correctly', () => {
    const raw = {
      id: 'task-1',
      title: 'Oil service',
      status: WorkshopTaskStatus.IN_PROGRESS,
      mechanic_notes: 'Done oil filter replacement',
      sequence: 2,
      scheduled_date: null,
      createdAt: new Date('2026-09-10T07:00:00Z'),
      updatedAt: new Date('2026-09-10T08:00:00Z'),
      workshop_order: {
        id: 'order-1',
        order_number: 'WO-102',
        reported_issue: 'Routine maintenance',
        odometer: 45000,
        mechanic_id: 'tech-1',
        bay_id: null,
        stagingLocation: null,
        vehicle: {
          id: 'v-2',
          make: 'BMW',
          model: '320d',
          year: 2022,
          vin: 'WBA123',
          plate: 'W-5678',
        },
      },
      bay: null,
      mechanic_id: 'tech-1',
      line_items: [
        {
          id: 'li-2',
          type: WorkshopLineItemType.LABOR,
          item_no: 'ENG-001',
          description: 'Oil drain and fill',
          requested_text: 'Ölwechsel komplett',
          quantity: 1,
          part_execution_status: null,
        },
      ],
    };

    const mapped = mapToMechanicTaskDetail(raw, true);
    // AUT-4352: a fixed-price line counts units; its hours are stored per unit.
    const fixed = mapToMechanicTaskDetail(
      {
        ...raw,
        line_items: [
          {
            ...raw.line_items[0],
            quantity: 2,
            is_fixed_price: true,
            standard_aw: new Prisma.Decimal('2.5'),
          },
        ],
      },
      true,
    );
    expect(fixed.lineItems[0]).toMatchObject({ qty: 2, plannedHours: 5 });
    expect(mapped).toEqual({
      taskId: 'task-1',
      taskTitle: 'Oil service',
      taskStatus: WorkshopTaskStatus.IN_PROGRESS,
      hasOpenLaborEntry: true,
      laborStartedAt: null,
      laborMinutesTotal: 0,
      runningTask: null,
      mechanicNotes: 'Done oil filter replacement',
      orderId: 'order-1',
      orderNumber: 'WO-102',
      siteName: null,
      reportedComplaint: 'Routine maintenance',
      workshopNote: null,
      odometer: 45000,
      priority: null,
      vehicle: {
        id: 'v-2',
        make: 'BMW',
        model: '320d',
        year: 2022,
        vin: 'WBA123',
        plate: 'W-5678',
      },
      bay: null,
      stagingToteCode: null,
      sequence: 2,
      scheduledDate: null,
      blockedByParts: false,
      hasPickerlChecklist: false,
      isPickerlTask: false,
      lineItems: [
        {
          id: 'li-2',
          type: WorkshopLineItemType.LABOR,
          itemNo: 'ENG-001',
          description: 'Oil drain and fill',
          requestedText: 'Ölwechsel komplett',
          qty: 1,
          plannedHours: 1,
          partExecutionStatus: null,
          blocksCompletion: false,
        },
      ],
      latestFinding: null,
      createdAt: raw.createdAt,
      updatedAt: raw.updatedAt,
    });
  });

  it('flags open part lines and blockedByParts', () => {
    const raw = {
      id: 'task-1',
      title: 'Oil service',
      status: WorkshopTaskStatus.IN_PROGRESS,
      mechanic_notes: null,
      mechanic_id: null,
      sequence: 1,
      scheduled_date: null,
      createdAt: new Date('2026-01-01T00:00:00Z'),
      updatedAt: new Date('2026-01-01T00:00:00Z'),
      workshop_order: {
        id: 'order-1',
        order_number: 'WO-102',
        reported_issue: null,
        odometer: 1,
        mechanic_id: null,
        bay_id: null,
        vehicle: {
          id: 'v-2',
          make: 'BMW',
          model: '320d',
          year: 2022,
          vin: null,
          plate: null,
        },
      },
      bay: null,
      line_items: [
        {
          id: 'li-open',
          type: WorkshopLineItemType.PART,
          item_no: 'OF-1',
          description: 'Oil Filter',
          quantity: 2,
          part_execution_status: 'PENDING_PICK' as const,
        },
        {
          id: 'li-done',
          type: WorkshopLineItemType.PART,
          item_no: 'OIL-1',
          description: 'Engine oil',
          quantity: 1,
          part_execution_status: 'CONSUMED' as const,
        },
      ],
    };

    const mapped = mapToMechanicTaskDetail(raw, true, new Set(['li-open']));
    expect(mapped.blockedByParts).toBe(true);
    expect(mapped.lineItems.map((li) => li.blocksCompletion)).toEqual([
      true,
      false,
    ]);
  });

  it.each([
    ['Radschloss im Handschuhfach', 'Radschloss im Handschuhfach', true],
    ['   ', null, false],
    [null, null, false],
  ])(
    'AUT-3207: maps the workshop note %j to task text and card flag',
    (workshop_note, text, flag) => {
      const task = {
        id: 't',
        title: 'T',
        status: WorkshopTaskStatus.NOT_STARTED,
        mechanic_notes: null,
        sequence: 1,
        scheduled_date: null,
        createdAt: new Date(),
        updatedAt: new Date(),
        workshop_order: {
          id: 'o',
          order_number: 'WO-1',
          reported_issue: null,
          workshop_note,
          notes: 'office only',
          odometer: null,
          mechanic_id: null,
          bay_id: null,
          vehicle: {
            id: 'v',
            make: 'VW',
            model: 'Golf',
            year: 2020,
            vin: null,
            plate: null,
          },
        },
        bay: null,
        mechanic_id: null,
        line_items: [],
      };
      const detail = mapToMechanicTaskDetail(task, false);
      const card = mapToMechanicQueueItem(task);

      expect(detail.workshopNote).toBe(text);
      expect(card.hasWorkshopNote).toBe(flag);
      expect(JSON.stringify([detail, card])).not.toContain('office only');
    },
  );

  describe('bay precedence (AUT-1857)', () => {
    const orderBay = { id: 'bay-order', name: 'Achsmessstand' };
    const taskBay = { id: 'bay-task', name: 'Bühne 2' };
    const vehicle = {
      id: 'v-1',
      make: 'Audi',
      model: 'A4',
      year: 2021,
      vin: null,
      plate: 'W-1234',
    };
    const queueRaw = (bay: typeof taskBay | null) => ({
      id: 'task-1',
      title: 'Achsvermessung',
      status: WorkshopTaskStatus.NOT_STARTED,
      sequence: 1,
      scheduled_date: null,
      updatedAt: new Date('2026-09-10T08:00:00Z'),
      workshop_order: {
        id: 'order-1',
        order_number: 'WO-2026-0004',
        reported_issue: null,
        bay: orderBay,
        vehicle,
      },
      bay,
      line_items: [],
    });
    const detailRaw = (bay: typeof taskBay | null) => ({
      id: 'task-1',
      title: 'Achsvermessung',
      status: WorkshopTaskStatus.NOT_STARTED,
      mechanic_notes: null,
      sequence: 1,
      scheduled_date: null,
      createdAt: new Date('2026-09-10T07:00:00Z'),
      updatedAt: new Date('2026-09-10T08:00:00Z'),
      workshop_order: {
        id: 'order-1',
        order_number: 'WO-2026-0004',
        reported_issue: null,
        odometer: 1000,
        mechanic_id: 'tech-1',
        bay_id: orderBay.id,
        bay: orderBay,
        vehicle,
      },
      bay,
      mechanic_id: null,
      line_items: [],
    });

    it('queue falls back to the order bay when the task has none', () => {
      expect(mapToMechanicQueueItem(queueRaw(null)).bay).toEqual(orderBay);
    });

    it('queue keeps the task bay when set', () => {
      expect(mapToMechanicQueueItem(queueRaw(taskBay)).bay).toEqual(taskBay);
    });

    it('detail falls back to the order bay when the task has none', () => {
      expect(mapToMechanicTaskDetail(detailRaw(null), false).bay).toEqual(
        orderBay,
      );
    });

    it('detail keeps the task bay when set', () => {
      expect(mapToMechanicTaskDetail(detailRaw(taskBay), false).bay).toEqual(
        taskBay,
      );
    });
  });

  describe('sortMechanicQueueItems', () => {
    const item = (
      id: string,
      orderId: string,
      sequence: number,
      taskStatus: WorkshopTaskStatus,
      extra: Partial<MechanicQueueItemDto> = {},
    ): MechanicQueueItemDto => ({
      taskId: id,
      taskTitle: id,
      taskStatus,
      orderId,
      orderNumber: orderId,
      hasWorkshopNote: false,
      vehicle: { id: 'v', make: 'Audi', model: 'A4', year: 2020, plate: null },
      sequence,
      hasOpenLaborEntry: false,
      laborStartedAt: null,
      partLines: [],
      updatedAt: new Date('2026-09-10T08:00:00Z'),
      ...extra,
    });
    const ids = (items: MechanicQueueItemDto[]) => items.map((i) => i.taskId);

    const NS = WorkshopTaskStatus.NOT_STARTED;
    const IP = WorkshopTaskStatus.IN_PROGRESS;
    const running = {
      hasOpenLaborEntry: true,
      laborStartedAt: new Date('2026-09-10T08:12:00Z'),
    };

    it.each<[string, MechanicQueueItemDto[], string[]]>([
      [
        'running task first even if it is sequence 2',
        [
          item('a1', 'A', 1, NS),
          item('b1', 'B', 1, NS),
          item('a2', 'A', 2, IP, running),
        ],
        ['a2', 'a1', 'b1'],
      ],
      [
        'tasks of the same order grouped',
        [
          item('a1', 'A', 1, NS),
          item('b1', 'B', 1, NS),
          item('a2', 'A', 2, NS),
        ],
        ['a1', 'a2', 'b1'],
      ],
      [
        'interrupted before open',
        [
          item('a1', 'A', 1, NS),
          item('b1', 'B', 1, IP),
          item('c1', 'C', 1, WorkshopTaskStatus.WAITING_PARTS),
        ],
        ['b1', 'c1', 'a1'],
      ],
      [
        'open orders by planned date, unscheduled last',
        [
          item('a1', 'A', 1, NS),
          item('b1', 'B', 1, NS, { scheduledDate: '2026-09-11' }),
          item('c1', 'C', 1, NS, { scheduledDate: '2026-09-10' }),
        ],
        ['c1', 'b1', 'a1'],
      ],
      [
        'order of the running task stays together before interrupted orders (seed)',
        [
          item('wo3-1', 'WO3', 1, IP, running),
          item('wo4-1', 'WO4', 1, IP),
          item('wo9-1', 'WO9', 1, NS),
          item('wo3-2', 'WO3', 2, NS),
          item('wo4-2', 'WO4', 2, NS),
        ],
        ['wo3-1', 'wo3-2', 'wo4-1', 'wo4-2', 'wo9-1'],
      ],
    ])('%s', (_name, input, expected) => {
      expect(ids(sortMechanicQueueItems(input))).toEqual(expected);
    });

    // AUT-3195: fixed clock, so the dates never depend on the real day.
    const now = new Date('2026-09-10T10:00:00Z');
    const sorted = (input: MechanicQueueItemDto[]) =>
      ids(sortMechanicQueueItems(input, now));
    const urgent = { priority: 'URGENT' as const };

    it('orders running, urgent, overdue, by date, without date', () => {
      expect(
        sorted([
          item('none', 'N', 1, NS),
          item('dated', 'D', 1, NS, { scheduledDate: '2026-09-11' }),
          item('overdue', 'O', 1, NS, { scheduledDate: '2026-09-09' }),
          item('urgent', 'U', 1, NS, urgent),
          item('run', 'R', 1, IP, running),
        ]),
      ).toEqual(['run', 'urgent', 'overdue', 'dated', 'none']);
    });

    it('puts an urgent order before the rest of the running order', () => {
      expect(
        sorted([
          item('run', 'R', 1, IP, running),
          item('next', 'R', 2, NS),
          item('urgent', 'U', 1, NS, urgent),
        ]),
      ).toEqual(['run', 'urgent', 'next']);
    });

    it('does not move a HIGH order ahead of its date', () => {
      expect(
        sorted([
          item('high', 'H', 1, NS, { priority: 'HIGH' }),
          item('dated', 'D', 1, NS, { scheduledDate: '2026-09-11' }),
        ]),
      ).toEqual(['dated', 'high']);
    });

    it('counts a passed pickup promise as overdue and a later one as its date', () => {
      expect(
        sorted([
          item('tomorrow', 'T', 1, NS, { scheduledDate: '2026-09-11' }),
          item('later', 'L', 1, NS, {
            pickupPromisedAt: '2026-09-10T15:00:00.000Z',
          }),
          item('sooner', 'S', 1, NS, {
            pickupPromisedAt: '2026-09-10T12:00:00.000Z',
          }),
          item('today', 'D', 1, NS, { scheduledDate: '2026-09-10' }),
          item('late', 'P', 1, NS, {
            scheduledDate: '2026-09-10',
            pickupPromisedAt: '2026-09-10T09:00:00.000Z',
          }),
        ]),
      ).toEqual(['late', 'sooner', 'later', 'today', 'tomorrow']);
    });

    it('takes the appointment day in Vienna when there is no task date', () => {
      expect(
        sorted([
          item('b', 'B', 1, NS, { scheduledDate: '2026-09-12' }),
          // 22:30 UTC on the 10th is the 11th in Vienna.
          item('a', 'A', 1, NS, {
            orderScheduledStartAt: '2026-09-10T22:30:00.000Z',
          }),
          item('c', 'C', 1, NS, { scheduledDate: '2026-09-10' }),
        ]),
      ).toEqual(['c', 'a', 'b']);
    });
  });

  describe('priority and pickup promise (AUT-3195)', () => {
    const raw = (order: object) =>
      ({
        id: 't',
        title: 't',
        status: WorkshopTaskStatus.NOT_STARTED,
        sequence: 1,
        scheduled_date: null,
        updatedAt: new Date('2026-09-10T08:00:00Z'),
        bay: null,
        line_items: [],
        workshop_order: {
          id: 'o',
          order_number: 'WO-1',
          reported_issue: null,
          vehicle: { id: 'v', make: 'A', model: 'B', year: 2020, plate: null },
          ...order,
        },
      }) as unknown as RawQueueTaskRecord;

    it('returns both, and null when unset', () => {
      expect(
        mapToMechanicQueueItem(
          raw({
            priority: 'URGENT',
            pickup_promised_at: new Date('2026-09-10T14:00:00Z'),
          }),
        ),
      ).toMatchObject({
        priority: 'URGENT',
        pickupPromisedAt: '2026-09-10T14:00:00.000Z',
      });
      expect(mapToMechanicQueueItem(raw({}))).toMatchObject({
        priority: null,
        pickupPromisedAt: null,
      });
    });

    it('returns the priority on the task detail', () => {
      const detail = mapToMechanicTaskDetail(
        {
          ...raw({ priority: 'HIGH', odometer: null }),
          line_items: [],
        } as unknown as RawTaskDetailRecord,
        false,
      );
      expect(detail.priority).toBe('HIGH');
    });
  });
});

describe('putActiveSiteFirst (AUT-3193)', () => {
  const item = (taskId: string, orderId: string, running = false) =>
    ({
      taskId,
      orderId,
      hasOpenLaborEntry: running,
    }) as Parameters<typeof putActiveSiteFirst>[0][number];

  it('keeps running tasks on top, then the active site, each in the given order', () => {
    const sorted = putActiveSiteFirst(
      [
        item('running-other', 'o1', true),
        item('other-1', 'o2'),
        item('active-1', 'o3'),
        item('other-2', 'o2'),
        item('active-2', 'o4'),
      ],
      new Set(['o3', 'o4']),
    );

    expect(sorted.map((i) => i.taskId)).toEqual([
      'running-other',
      'active-1',
      'active-2',
      'other-1',
      'other-2',
    ]);
  });
});

describe('appointment day of a task (AUT-3194)', () => {
  const task = (
    taskId: string,
    orderId: string,
    sequence: number,
    start: string | null,
    stored: string | null,
    timezone = 'Europe/Vienna',
  ): RawQueueTaskRecord => ({
    id: taskId,
    title: taskId,
    status: WorkshopTaskStatus.NOT_STARTED,
    sequence,
    scheduled_date: stored ? new Date(`${stored}T00:00:00.000Z`) : null,
    updatedAt: new Date('2026-12-01T08:00:00.000Z'),
    workshop_order: {
      id: orderId,
      order_number: orderId,
      reported_issue: null,
      scheduled_start_at: start ? new Date(start) : null,
      site: { timezone },
      vehicle: {
        id: 'v',
        make: 'VW',
        model: 'Golf',
        year: 2020,
        plate: null,
      },
    },
    bay: null,
    line_items: [],
  });
  const days = (records: RawQueueTaskRecord[]) =>
    records.map((r) => mapToMechanicQueueItem(r).scheduledDate);

  it('gives every task of a moved order the new day, also already diverged data', () => {
    const moved = '2026-12-24T09:00:00.000Z';
    expect(
      days([
        task('a1', 'A', 1, moved, '2026-12-22'),
        task('a2', 'A', 2, moved, null),
      ]),
    ).toEqual(['2026-12-24', '2026-12-24']);
  });

  it('takes the day in the site time zone', () => {
    const lateEvening = '2026-12-23T23:30:00.000Z';
    expect(
      days([
        task('a', 'A', 1, lateEvening, null),
        task('b', 'B', 1, lateEvening, null, 'Europe/London'),
      ]),
    ).toEqual(['2026-12-24', '2026-12-23']);
  });

  it('shows no date once the order has no appointment', () => {
    expect(days([task('a', 'A', 1, null, '2026-12-22')])).toEqual([null]);
  });

  it('sorts by the new appointment, not by the stored task date', () => {
    const items = [
      task('a1', 'A', 1, '2026-12-24T09:00:00.000Z', '2026-12-22'),
      task('b1', 'B', 1, '2026-12-23T09:00:00.000Z', '2026-12-23'),
    ].map(mapToMechanicQueueItem);

    expect(sortMechanicQueueItems(items).map((i) => i.taskId)).toEqual([
      'b1',
      'a1',
    ]);
  });
});

describe('mapToMechanicTaskDetail handover quantities (AUT-4106)', () => {
  const line = (id: string) => ({
    id,
    type: WorkshopLineItemType.PART,
    item_no: 'BP-1',
    description: 'Brake pads',
    quantity: 3,
    part_execution_status: WorkshopPartLineExecutionStatus.PENDING_PICK,
    catalog_item: { unit: 'pcs' },
  });
  const slice = (
    status: PartsReservationStatus,
    staged: number,
    consumed: number,
    lineItemId = 'l1',
  ) => ({
    workshop_task_line_item_id: lineItemId,
    status,
    quantity: new Prisma.Decimal(3),
    quantity_staged: new Prisma.Decimal(staged),
    quantity_consumed: new Prisma.Decimal(consumed),
    quantity_returned: new Prisma.Decimal(0),
  });
  const task = {
    id: 'task-1',
    title: 'Brakes',
    status: WorkshopTaskStatus.IN_PROGRESS,
    mechanic_notes: null,
    sequence: 1,
    scheduled_date: null,
    createdAt: new Date(),
    updatedAt: new Date(),
    bay: null,
    mechanic_id: null,
    workshop_order: {
      id: 'o1',
      order_number: 'WO-1',
      reported_issue: null,
      odometer: null,
      mechanic_id: null,
      bay_id: null,
      vehicle: {
        id: 'v1',
        make: 'VW',
        model: 'Golf',
        year: 2020,
        vin: null,
        plate: null,
      },
    },
    line_items: [line('l1'), line('l2')],
  };

  it('sums staged and issued per line, ignores cancelled slices and omits zeros', () => {
    const [first, second] = mapToMechanicTaskDetail(
      task,
      false,
      new Set(['l1']),
      undefined,
      null,
      null,
      [
        slice(PartsReservationStatus.OPEN, 0.5, 1),
        slice(PartsReservationStatus.STAGED, 0.5, 0),
        slice(PartsReservationStatus.CANCELLED, 3, 3),
        slice(PartsReservationStatus.OPEN, 0, 0, 'l2'),
      ],
    ).lineItems;

    expect(first).toMatchObject({ unit: 'pcs', stagedQty: 1, consumedQty: 1 });
    expect(second).not.toHaveProperty('stagedQty');
    expect(second).not.toHaveProperty('consumedQty');
  });
});
