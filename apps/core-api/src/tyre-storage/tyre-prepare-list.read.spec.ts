import {
  loadPrepareRows,
  localMidnightUtc,
  mountedSeasonOn,
} from './tyre-prepare-list.read.js';

const SWAP = {
  summer_swap_month: 3,
  summer_swap_day: 1,
  winter_swap_month: 10,
  winter_swap_day: 1,
};

describe('mountedSeasonOn', () => {
  it.each([
    ['2026-12-07', 'WINTER'],
    ['2026-02-28', 'WINTER'],
    ['2026-03-01', 'SUMMER'],
    ['2026-09-30', 'SUMMER'],
    ['2026-10-01', 'WINTER'],
  ] as const)('%s mounts %s', (date, season) => {
    expect(mountedSeasonOn(date, SWAP)).toBe(season);
  });
});

describe('localMidnightUtc', () => {
  it('maps Vienna midnight to the previous UTC evening in winter and summer', () => {
    expect(localMidnightUtc('Europe/Vienna', '2026-12-07').toISOString()).toBe(
      '2026-12-06T23:00:00.000Z',
    );
    expect(localMidnightUtc('Europe/Vienna', '2026-07-07').toISOString()).toBe(
      '2026-07-06T22:00:00.000Z',
    );
  });
});

describe('loadPrepareRows customer name (AUT-2493)', () => {
  const prisma = {
    workshopOrder: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'order-1',
          order_number: 'WO-1',
          vehicle_id: 'veh-1',
          scheduled_start_at: new Date('2030-03-05T08:00:00Z'),
          bay: { name: 'Bay 1' },
          customer: {
            first_name: 'Test',
            last_name: 'Kunde',
            company_name: null,
          },
          vehicle: { plate: 'W-TEST1' },
        },
      ]),
    },
    tyreSet: {
      findMany: jest.fn().mockResolvedValue([
        {
          id: 'set-1',
          vehicle_id: 'veh-1',
          label: 'Winter',
          season: 'WINTER',
          bin_label: 'A1',
          location: { code: 'R1' },
        },
      ]),
    },
    tyreSetEvent: { findMany: jest.fn().mockResolvedValue([]) },
    tyreSetOutboundAssignment: { findMany: jest.fn().mockResolvedValue([]) },
    tyreSetPreparation: { findMany: jest.fn().mockResolvedValue([]) },
    tyreMeasurement: {
      groupBy: jest.fn().mockResolvedValue([]),
      findMany: jest.fn().mockResolvedValue([]),
    },
    workshopAppointmentType: { findFirst: jest.fn().mockResolvedValue(null) },
  };
  const swap = {
    summer_swap_month: 3,
    summer_swap_day: 15,
    winter_swap_month: 10,
    winter_swap_day: 15,
  };

  it.each([
    ['Karin', 'Leitner', 'Leitner Bau GmbH (Karin Leitner)'],
    ['', '', 'Leitner Bau GmbH'],
  ])(
    'names the company first, contact "%s %s" (AUT-4177)',
    async (first_name, last_name, expected) => {
      const [order] = await prisma.workshopOrder.findMany();
      prisma.workshopOrder.findMany.mockResolvedValueOnce([
        {
          ...order,
          customer: {
            type: 'COMPANY',
            company_name: 'Leitner Bau GmbH',
            first_name,
            last_name,
          },
        },
      ]);

      const rows = await load(true);

      expect(rows.items[0]).toMatchObject({ customerName: expected });
    },
  );

  function load(canReadCustomer: boolean) {
    return loadPrepareRows(
      prisma as never,
      { tenantId: 't1', siteId: 's1' },
      {
        targetDate: '2030-03-05',
        timeZone: 'Europe/Vienna',
        swap: swap,
        canReadCustomer,
      },
    );
  }

  it('keeps the customer name for readers', async () => {
    const rows = await load(true);
    expect(rows.items[0]).toMatchObject({ customerName: 'Test Kunde' });
  });

  it('omits the customer name (key absent) without customer.read and keeps plate, order and set label', async () => {
    const rows = await load(false);
    expect(rows.items).toHaveLength(1);
    expect(Object.hasOwn(rows.items[0], 'customerName')).toBe(false);
    expect(JSON.stringify(rows)).not.toContain('Kunde');
    expect(rows.items[0]).toMatchObject({
      plate: 'W-TEST1',
      orderNumber: 'WO-1',
      setLabel: 'Winter',
    });
  });
});

describe('loadPrepareRows outgoing set (AUT-4162)', () => {
  const set = (id: string, season = 'WINTER') => ({
    id,
    vehicle_id: 'veh-1',
    label: id,
    season,
    bin_label: null,
    location: null,
  });

  async function load(input: {
    stored: ReturnType<typeof set>[];
    assigned?: string;
    /** Newest status-changing event of a set that left storage. */
    gone?: {
      setId: string;
      event: 'CHECK_OUT' | 'DISPOSED';
      orderId?: string;
    };
    purpose?: string;
  }) {
    const prisma = {
      workshopOrder: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'order-1',
            order_number: 'WO-1',
            vehicle_id: 'veh-1',
            purpose: input.purpose ?? 'CUSTOMER_REPAIR',
            scheduled_start_at: new Date('2030-12-05T08:00:00Z'),
            bay: null,
            customer: null,
            vehicle: null,
          },
        ]),
      },
      tyreSet: { findMany: jest.fn().mockResolvedValue(input.stored) },
      tyreSetOutboundAssignment: {
        findMany: jest
          .fn()
          .mockResolvedValue(
            input.assigned
              ? [{ workshop_order_id: 'order-1', tyre_set_id: input.assigned }]
              : [],
          ),
      },
      tyreSetEvent: {
        findMany: jest.fn(async ({ where }) =>
          where.event_type && input.gone
            ? [
                {
                  tyre_set_id: input.gone.setId,
                  event_type: input.gone.event,
                  workshop_order_id: input.gone.orderId ?? null,
                },
              ]
            : [],
        ),
      },
      tyreSetPreparation: { findMany: jest.fn().mockResolvedValue([]) },
      tyreMeasurement: {
        groupBy: jest.fn().mockResolvedValue([]),
        findMany: jest.fn().mockResolvedValue([]),
      },
      workshopAppointmentType: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const rows = await loadPrepareRows(
      prisma as never,
      { tenantId: 't1', siteId: 's1' },
      {
        targetDate: '2030-12-05',
        timeZone: 'Europe/Vienna',
        swap: SWAP,
        canReadCustomer: false,
      },
    );
    expect(prisma.tyreSetOutboundAssignment.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: 't1', site_id: 's1' }),
      }),
    );
    return rows.items.map((item) => [
      item.tyreSetId,
      item.setSource,
      item.needsSetChoice,
    ]);
  }

  it('lists only the assigned set, also outside the season', async () => {
    await expect(
      load({
        stored: [set('old'), set('new'), set('summer', 'SUMMER')],
        assigned: 'summer',
      }),
    ).resolves.toEqual([['summer', 'ASSIGNED', false]]);
  });

  it('marks several candidates without an assignment', async () => {
    await expect(load({ stored: [set('old'), set('new')] })).resolves.toEqual([
      ['old', 'SEASON', true],
      ['new', 'SEASON', true],
    ]);
  });

  it('does not mark a single candidate', async () => {
    await expect(load({ stored: [set('old')] })).resolves.toEqual([
      ['old', 'SEASON', false],
    ]);
  });

  it('lists nothing once the assigned set was checked out for the order', async () => {
    await expect(
      load({
        stored: [set('old')],
        assigned: 'new',
        gone: { setId: 'new', event: 'CHECK_OUT', orderId: 'order-1' },
      }),
    ).resolves.toEqual([]);
  });

  it('lists nothing once another set went out for the order (assignment released)', async () => {
    await expect(
      load({
        stored: [set('new')],
        gone: { setId: 'old', event: 'CHECK_OUT', orderId: 'order-1' },
      }),
    ).resolves.toEqual([]);
  });

  it('keeps the order when the set was checked out, returned and then disposed of', async () => {
    await expect(
      load({
        stored: [set('old')],
        assigned: 'new',
        gone: { setId: 'new', event: 'DISPOSED' },
      }),
    ).resolves.toEqual([['old', 'SEASON', true]]);
  });

  it('asks for clarification when the assigned set left storage otherwise', async () => {
    await expect(
      load({ stored: [set('old')], assigned: 'new' }),
    ).resolves.toEqual([['old', 'SEASON', true]]);
  });
});

describe('loadPrepareRows main list or maybe (AUT-4163)', () => {
  async function load(input: {
    issue?: string;
    taskTitles?: string[];
    assigned?: boolean;
    linked?: boolean;
    prepared?: boolean;
  }) {
    const prisma = {
      workshopOrder: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'order-1',
            order_number: 'WO-1',
            vehicle_id: 'veh-1',
            scheduled_start_at: new Date('2030-12-05T08:00:00Z'),
            bay: null,
            customer: null,
            vehicle: null,
            reported_issue: input.issue ?? null,
            tasks: (input.taskTitles ?? []).map((title) => ({
              title,
              customer_declined_at: null,
            })),
          },
        ]),
      },
      tyreSet: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'set-1',
            vehicle_id: 'veh-1',
            label: 'Sommer',
            season: 'SUMMER',
            bin_label: null,
            location: null,
          },
        ]),
      },
      tyreSetOutboundAssignment: {
        findMany: jest
          .fn()
          .mockResolvedValue(
            input.assigned
              ? [{ workshop_order_id: 'order-1', tyre_set_id: 'set-1' }]
              : [],
          ),
      },
      tyreSetEvent: {
        findMany: jest.fn(async ({ where }) =>
          !where.event_type && input.linked
            ? [{ workshop_order_id: 'order-1', tyre_set_id: 'set-1' }]
            : [],
        ),
      },
      tyreSetPreparation: {
        findMany: jest.fn().mockResolvedValue(
          input.prepared
            ? [
                {
                  workshop_order_id: 'order-1',
                  tyre_set_id: 'set-1',
                  prepared_at: new Date(0),
                },
              ]
            : [],
        ),
      },
      tyreMeasurement: {
        groupBy: jest.fn().mockResolvedValue([]),
        findMany: jest.fn().mockResolvedValue([]),
      },
      workshopAppointmentType: {
        findFirst: jest.fn().mockResolvedValue({ name: 'Saisonwechsel' }),
      },
    };
    const rows = await loadPrepareRows(
      prisma as never,
      { tenantId: 't1', siteId: 's1' },
      {
        targetDate: '2030-12-05',
        timeZone: 'Europe/Vienna',
        swap: SWAP,
        canReadCustomer: false,
      },
    );
    expect(prisma.workshopAppointmentType.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 't1', seed_key: 'tyre_change' },
      }),
    );
    return rows.items.map(({ maybe, occasion }) => ({ maybe, occasion }));
  }

  it('WHEN only an oil service is booked THEN the set is a maybe and the row names the occasion', async () => {
    await expect(load({ issue: 'Ölservice' })).resolves.toEqual([
      { maybe: true, occasion: 'Ölservice' },
    ]);
  });

  it.each([
    ['the tyre change type', { taskTitles: ['Saisonwechsel'] }],
    ['a free-text wheel change', { issue: 'Radwechsel' }],
    ['an assigned set', { issue: 'Ölservice', assigned: true }],
    ['a set linked to the order', { issue: 'Ölservice', linked: true }],
    ['an already prepared set', { issue: 'Ölservice', prepared: true }],
  ])('keeps %s in the main list', async (_case, input) => {
    await expect(load(input)).resolves.toMatchObject([{ maybe: false }]);
  });
});

describe('loadPrepareRows set number and size (AUT-4202)', () => {
  const wheel = (position: string, size: string | null) => ({
    position,
    size,
    evaluation: { status: 'GOOD', reasonCodes: [] },
  });

  async function load(
    dimension: string | null,
    wheels: ReturnType<typeof wheel>[],
  ) {
    const measuredAt = new Date('2030-01-01T08:00:00Z');
    const prisma = {
      workshopOrder: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'order-1',
            order_number: 'WO-1',
            vehicle_id: 'veh-1',
            scheduled_start_at: new Date('2030-12-05T08:00:00Z'),
            bay: null,
            customer: null,
            vehicle: null,
          },
        ]),
      },
      tyreSet: {
        findMany: jest.fn().mockResolvedValue([
          {
            id: 'set-1',
            number: 'TS-000036',
            dimension,
            vehicle_id: 'veh-1',
            label: 'Winter',
            season: 'WINTER',
            bin_label: null,
            location: null,
          },
        ]),
      },
      tyreSetOutboundAssignment: { findMany: jest.fn().mockResolvedValue([]) },
      tyreSetEvent: { findMany: jest.fn().mockResolvedValue([]) },
      tyreSetPreparation: { findMany: jest.fn().mockResolvedValue([]) },
      tyreMeasurement: {
        groupBy: jest
          .fn()
          .mockResolvedValue(
            wheels.length
              ? [{ tyre_set_id: 'set-1', _max: { measured_at: measuredAt } }]
              : [],
          ),
        findMany: jest
          .fn()
          .mockResolvedValue([{ tyre_set_id: 'set-1', wheels }]),
      },
      workshopAppointmentType: { findFirst: jest.fn().mockResolvedValue(null) },
    };
    const rows = await loadPrepareRows(
      prisma as never,
      { tenantId: 't1', siteId: 's1' },
      {
        targetDate: '2030-12-05',
        timeZone: 'Europe/Vienna',
        swap: SWAP,
        canReadCustomer: false,
      },
    );
    expect(prisma.tyreSet.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: 't1', site_id: 's1' }),
      }),
    );
    return rows.items[0];
  }

  it('returns the TS number and the set dimension', async () => {
    await expect(load('205/55 R16', [])).resolves.toMatchObject({
      setNumber: 'TS-000036',
      sizes: ['205/55 R16'],
    });
  });

  it('returns both sizes of mixed fitment, front first, without the spare', async () => {
    await expect(
      load('225/45 R17', [
        wheel('RL', '255/40 R17'),
        wheel('RR', '255/40 R17'),
        wheel('FL', '225/45 R17'),
        wheel('FR', '225/45R17'),
        wheel('SPARE', '125/80 R17'),
      ]),
    ).resolves.toMatchObject({ sizes: ['225/45 R17', '255/40 R17'] });
  });

  it('prefers the corrected set dimension over one measured size', async () => {
    await expect(
      load('205/55 R16', [wheel('FL', '195/65 R15')]),
    ).resolves.toMatchObject({ sizes: ['205/55 R16'] });
  });

  it('falls back to the measured size when the set has none', async () => {
    await expect(
      load(null, [wheel('FL', '205/55 R16')]),
    ).resolves.toMatchObject({ sizes: ['205/55 R16'] });
  });

  it('returns no size when none is known', async () => {
    await expect(load(null, [wheel('FL', null)])).resolves.toMatchObject({
      sizes: [],
    });
  });
});
