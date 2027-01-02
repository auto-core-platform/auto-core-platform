import { describe, expect, it } from 'vitest';
import {
  deriveWorkshopOrderBlocker,
  type WorkshopOrderBlockerInput,
} from './workshop-order-blocker.js';

const NOW = new Date('2026-12-23T12:00:00.000Z');
const at = (hoursAgo: number) => new Date(NOW.getTime() - hoursAgo * 3_600_000);

const task = (
  status: WorkshopOrderBlockerInput['tasks'][number]['status'],
  extra: Partial<WorkshopOrderBlockerInput['tasks'][number]> = {},
): WorkshopOrderBlockerInput['tasks'][number] => ({
  status,
  mechanic_id: null,
  status_changed_at: at(1),
  line_items: [],
  ...extra,
});

const order = (
  extra: Partial<WorkshopOrderBlockerInput> = {},
): WorkshopOrderBlockerInput => ({
  status: 'IN_PROGRESS',
  createdAt: at(100),
  updatedAt: at(2),
  scheduled_start_at: null,
  pickup_promised_at: null,
  mechanic_id: 'm1',
  check_in: { status: 'COMPLETED', createdAt: at(90) },
  tasks: [task('IN_PROGRESS')],
  estimates: [],
  ...extra,
});

const estimate = (
  status: 'SENT' | 'APPROVED',
  extra: {
    valid_until?: Date | null;
    overruns?: Array<{ is_open: boolean; detected_at: Date }>;
  } = {},
): WorkshopOrderBlockerInput['estimates'] => [
  {
    versions: [
      {
        status,
        valid_until: extra.valid_until ?? null,
        sent_at: at(48),
        overruns: extra.overruns ?? [],
      },
    ],
  },
];

const reason = (extra: Partial<WorkshopOrderBlockerInput>) =>
  deriveWorkshopOrderBlocker(order(extra), NOW);

describe('deriveWorkshopOrderBlocker (AUT-4022)', () => {
  it('names an open check-in first, like the next step of the order', () => {
    expect(
      reason({ check_in: null, estimates: estimate('SENT') }),
    ).toMatchObject({ kind: 'CHECK_IN_OPEN', since: at(100) });
  });

  it('waits on the customer since the estimate was sent', () => {
    expect(reason({ estimates: estimate('SENT') })).toEqual({
      kind: 'AWAITING_APPROVAL',
      since: at(48),
    });
  });

  it('ignores an expired estimate as an open question', () => {
    expect(
      reason({ estimates: estimate('SENT', { valid_until: at(1) }) })?.kind,
    ).toBe('WORK_RUNNING');
  });

  it('names extra costs above the approval since they were detected', () => {
    expect(
      reason({
        estimates: estimate('APPROVED', {
          overruns: [{ is_open: true, detected_at: at(5) }],
        }),
      }),
    ).toEqual({ kind: 'OVER_APPROVAL', since: at(5) });
  });

  it('names waiting tasks before missing part lines', () => {
    expect(
      reason({ tasks: [task('WAITING_PARTS', { status_changed_at: at(20) })] }),
    ).toEqual({ kind: 'WAITING_PARTS', since: at(20) });
    expect(reason({ tasks: [task('WAITING_CUSTOMER')] })?.kind).toBe(
      'WAITING_CUSTOMER',
    );
  });

  it('counts missing parts of tasks that are not done', () => {
    const line = (createdAt: Date) => ({
      type: 'PART',
      part_execution_status: 'REQUESTED' as const,
      createdAt,
    });
    expect(
      reason({
        tasks: [
          task('IN_PROGRESS', { line_items: [line(at(3)), line(at(9))] }),
        ],
      }),
    ).toEqual({ kind: 'PARTS_MISSING', since: at(9), count: 2 });
  });

  it.each([
    ['all parts are on the shelf', [], 'PARTS_TO_PICK', 2],
    ['one of two is missing', ['a'], 'PARTS_MISSING', 1],
  ])('when %s: %s', (_name, missing, kind, count) => {
    const line = (id: string) => ({
      id,
      type: 'PART',
      part_execution_status: 'PENDING_PICK' as const,
      createdAt: at(9),
    });
    expect(
      reason({
        tasks: [task('IN_PROGRESS', { line_items: [line('a'), line('b')] })],
        missingPartLineIds: new Set(missing),
      }),
    ).toEqual({ kind, since: at(9), count });
  });

  it('calls the customer of an absent car when the parts are on the shelf', () => {
    const tasks = [
      task('IN_PROGRESS', {
        line_items: [
          {
            id: 'a',
            type: 'PART',
            part_execution_status: 'PENDING_PICK',
            createdAt: at(9),
          },
        ],
      }),
    ];
    const away = { car_with_customer_since: at(4), tasks };
    expect(reason({ ...away, missingPartLineIds: new Set() })?.kind).toBe(
      'CALL_CUSTOMER',
    );
    expect(reason({ ...away, missingPartLineIds: new Set(['a']) })?.kind).toBe(
      'CAR_WITH_CUSTOMER',
    );
  });

  it('is ready for billing once all tasks are done, also when completed', () => {
    expect(reason({ tasks: [task('DONE')] })?.kind).toBe('READY_FOR_BILLING');
    expect(reason({ status: 'COMPLETED', tasks: [] })).toEqual({
      kind: 'READY_FOR_BILLING',
      since: at(2),
    });
  });

  it('names the broken pickup promise when nothing else explains the wait', () => {
    expect(reason({ pickup_promised_at: at(18) })).toEqual({
      kind: 'PICKUP_OVERDUE',
      since: at(18),
    });
    expect(reason({ pickup_promised_at: at(-5) })?.kind).toBe('WORK_RUNNING');
  });

  it('names a missing mechanic unless a task has one', () => {
    expect(reason({ mechanic_id: null })).toEqual({
      kind: 'NO_MECHANIC',
      since: at(100),
    });
    expect(
      reason({
        mechanic_id: null,
        tasks: [task('IN_PROGRESS', { mechanic_id: 'm2' })],
      })?.kind,
    ).toBe('WORK_RUNNING');
  });

  it('falls back to the progress of the order', () => {
    expect(reason({ status: 'SCHEDULED', scheduled_start_at: at(30) })).toEqual(
      { kind: 'WAITING_FOR_ARRIVAL', since: at(30) },
    );
    expect(reason({ status: 'INTAKE' })?.kind).toBe('WAITING_TO_START');
    expect(reason({ tasks: [] })?.kind).toBe('NO_TASKS');
    expect(reason({})).toMatchObject({ count: 0, total: 1 });
  });

  it('counts no wait before a future appointment', () => {
    const booking = {
      status: 'SCHEDULED',
      scheduled_start_at: at(-24),
    } as const;
    expect(reason(booking)).toEqual({
      kind: 'WAITING_FOR_ARRIVAL',
      since: null,
    });
    expect(reason({ ...booking, mechanic_id: null })).toEqual({
      kind: 'NO_MECHANIC',
      since: null,
    });
  });

  const plannedPart = (createdAt: Date) =>
    task('NOT_STARTED', {
      line_items: [
        { type: 'PART', part_execution_status: 'PENDING_PICK', createdAt },
      ],
    });

  it('counts no wait for planned parts of a future booking', () => {
    expect(
      reason({
        status: 'SCHEDULED',
        scheduled_start_at: at(-24),
        tasks: [plannedPart(at(500))],
      }),
    ).toEqual({ kind: 'PARTS_MISSING', since: null, count: 1 });
  });

  it('counts missing parts from the later of the passed appointment and the line', () => {
    const passed = {
      status: 'SCHEDULED',
      scheduled_start_at: at(30),
    } as const;
    expect(reason({ ...passed, tasks: [plannedPart(at(500))] })?.since).toEqual(
      at(30),
    );
    expect(reason({ ...passed, tasks: [plannedPart(at(3))] })?.since).toEqual(
      at(3),
    );
  });

  it('counts a missing mechanic from the passed appointment', () => {
    expect(
      reason({
        status: 'SCHEDULED',
        scheduled_start_at: at(30),
        mechanic_id: null,
      }),
    ).toEqual({ kind: 'NO_MECHANIC', since: at(30) });
  });

  it('has no reason for invoiced and cancelled orders', () => {
    expect(reason({ status: 'INVOICED' })).toBeNull();
    expect(reason({ status: 'CANCELLED' })).toBeNull();
  });
});

describe('order whose car is with the customer (AUT-4621)', () => {
  const away = { car_with_customer_since: at(5) };

  it('asks to call the customer when no visit is planned and no part is missing', () => {
    expect(reason(away)).toEqual({ kind: 'CALL_CUSTOMER', since: at(5) });
  });

  it('only names the absent car while a part is missing or a visit is planned', () => {
    const missing = task('NOT_STARTED', {
      line_items: [
        { type: 'PART', part_execution_status: 'REQUESTED', createdAt: at(6) },
      ],
    });
    expect(reason({ ...away, tasks: [missing] })?.kind).toBe(
      'CAR_WITH_CUSTOMER',
    );
    expect(reason({ ...away, scheduled_start_at: at(-24) })?.kind).toBe(
      'CAR_WITH_CUSTOMER',
    );
  });

  it('does not ask for a check-in of a car that is not there', () => {
    expect(reason({ ...away, check_in: null })?.kind).toBe('CALL_CUSTOMER');
  });
});
