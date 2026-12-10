import { computePickerlDue } from './pickerl/compute-pickerl-due.js';
import { VehiclePickerlQueryBuilder } from './vehicle-pickerl-query.builder.js';

describe('VehiclePickerlQueryBuilder', () => {
  const tenantId = 'tenant-1';
  const today = new Date('2026-10-13T12:00:00.000Z');

  describe('search (AUT-1804)', () => {
    it('adds no search clause for blank input', () => {
      expect(VehiclePickerlQueryBuilder.buildSearchWhere('   ')).toBeNull();
      const { where } = VehiclePickerlQueryBuilder.buildCustomerWhere(
        tenantId,
        { search: '' },
        today,
      );
      expect(where.AND).toBeUndefined();
    });

    it('normalises the plate and keeps the tenant scope and window OR intact', () => {
      const { where } = VehiclePickerlQueryBuilder.buildCustomerWhere(
        tenantId,
        { window: 30, search: 'w pk 20' },
        today,
      );
      expect(where.tenant_id).toBe(tenantId);
      const withoutSearch = VehiclePickerlQueryBuilder.buildCustomerWhere(
        tenantId,
        { window: 30 },
        today,
      ).where;
      expect(where.OR).toEqual(withoutSearch.OR);
      expect(JSON.stringify(where.AND)).toContain(
        '"plate_normalized":{"contains":"WPK20"}',
      );
    });

    it('requires every name word to hit a customer name column', () => {
      const where = VehiclePickerlQueryBuilder.buildSearchWhere('Mustermann Max');
      const json = JSON.stringify(where);
      expect(json).toContain('"contains":"Mustermann"');
      expect(json).toContain('"contains":"Max"');
      expect(json).not.toContain('phone_digits');
    });

    it('requires every word to hit make or model ("VW Golf")', () => {
      const json = JSON.stringify(
        VehiclePickerlQueryBuilder.buildSearchWhere('VW Golf'),
      );
      expect(json).toContain('{"make":{"contains":"VW","mode":"insensitive"}}');
      expect(json).toContain('{"model":{"contains":"Golf","mode":"insensitive"}}');
    });

    it('skips the phone branch for short digit input', () => {
      const json = JSON.stringify(
        VehiclePickerlQueryBuilder.buildSearchWhere('4312'),
      );
      expect(json).not.toContain('phone_digits');
    });

    it('searches phone digits only for phone-like input', () => {
      const where = VehiclePickerlQueryBuilder.buildSearchWhere('+43 1 234 56');
      expect(JSON.stringify(where)).toContain('"phone_digits":{"contains":"0123456"}');
    });
  });

  describe('buildCustomerWhere', () => {
    it('scopes customer vehicles to the tenant without a window', () => {
      const { where, windowEndDate } = VehiclePickerlQueryBuilder.buildCustomerWhere(
        tenantId,
        {},
        today,
      );

      expect(where).toEqual({ tenant_id: tenantId, inventory_role: 'CUSTOMER' });
      expect(windowEndDate).toBeNull();
    });

    it('limits the window to inspections valid on or before the window end month', () => {
      const { where, windowEndDate } = VehiclePickerlQueryBuilder.buildCustomerWhere(
        tenantId,
        { window: 30 },
        today,
      );

      expect(windowEndDate).toEqual(new Date('2026-11-12T23:59:59.999Z'));
      expect(where.OR).toEqual([
        {
          inspection_records: {
            some: {
              OR: [
                { plaketten_valid_until_year: { lt: 2026 } },
                {
                  AND: [
                    { plaketten_valid_until_year: 2026 },
                    { plaketten_valid_until_month: { lt: 10 } },
                  ],
                },
              ],
            },
          },
        },
        {
          inspection_records: {
            some: {
              OR: [
                { plaketten_valid_until_year: { lt: 2026 } },
                {
                  AND: [
                    { plaketten_valid_until_year: 2026 },
                    { plaketten_valid_until_month: { lte: 11 } },
                  ],
                },
              ],
            },
          },
        },
        {
          inspection_records: { none: {} },
          first_registration_date: {
            gte: new Date('2022-06-01T00:00:00.000Z'),
            lte: new Date('2023-11-30T23:59:59.999Z'),
          },
        },
      ]);
    });

    it.each<[30 | 60 | 90, string]>([
      [30, '2023-11-30T23:59:59.999Z'],
      [60, '2023-12-31T23:59:59.999Z'],
      [90, '2024-01-31T23:59:59.999Z'],
    ])(
      'keeps tenant scope and bounds first-Pickerl candidates for window %i',
      (window, upper) => {
        const { where } = VehiclePickerlQueryBuilder.buildCustomerWhere(
          tenantId,
          { window },
          today,
        );

        expect(where.tenant_id).toBe(tenantId);
        expect(where.OR).toContainEqual({
          inspection_records: { none: {} },
          first_registration_date: {
            gte: new Date('2022-06-01T00:00:00.000Z'),
            lte: new Date(upper),
          },
        });
      },
    );

    it('also matches vehicles without any inspection record when filtering UNKNOWN', () => {
      const { where } = VehiclePickerlQueryBuilder.buildCustomerWhere(
        tenantId,
        { window: 60, status: 'UNKNOWN' },
        today,
      );

      expect(where.OR).toHaveLength(4);
      expect(where.OR?.[3]).toEqual({ inspection_records: { none: {} } });
    });
  });

  describe('first Pickerl without inspection record', () => {
    it.each([30, 60, 90] as const)(
      'keeps a vehicle with EZ 3 years and 1 month ago inside the %i-day window',
      (window) => {
        const registration = new Date(Date.UTC(2023, 8, 10));
        const due = computePickerlDue(
          { first_registration_date: registration },
          [],
          today,
        );
        const { where, windowEndDate } =
          VehiclePickerlQueryBuilder.buildCustomerWhere(
            tenantId,
            { window },
            today,
          );
        const branch = where.OR?.find(
          (candidate) => candidate.first_registration_date !== undefined,
        )?.first_registration_date as { gte: Date; lte: Date };

        expect(due.status).toBe('IN_GRACE');
        expect(registration.getTime()).toBeGreaterThanOrEqual(
          branch.gte.getTime(),
        );
        expect(registration.getTime()).toBeLessThanOrEqual(
          branch.lte.getTime(),
        );
        expect(
          VehiclePickerlQueryBuilder.isWithinWindow(
            due,
            { window },
            windowEndDate,
          ),
        ).toBe(true);
      },
    );

    it('leaves vehicles without registration date to the UNKNOWN status', () => {
      expect(
        VehiclePickerlQueryBuilder.isWithinWindow(
          { status: 'UNKNOWN', due_month: null },
          { window: 30 },
          new Date('2026-11-12T23:59:59.999Z'),
        ),
      ).toBe(false);
    });
  });

  describe('isWithinWindow', () => {
    const windowEndDate = new Date('2026-11-12T23:59:59.999Z');

    it('rejects rows whose status differs from the requested status', () => {
      expect(
        VehiclePickerlQueryBuilder.isWithinWindow(
          { status: 'OK', due_month: '2026-10' },
          { status: 'DUE_SOON' },
          null,
        ),
      ).toBe(false);
    });

    it('keeps every row when no window is requested', () => {
      expect(
        VehiclePickerlQueryBuilder.isWithinWindow(
          { status: 'OK', due_month: '2030-01' },
          {},
          null,
        ),
      ).toBe(true);
    });

    it('always keeps OVERDUE rows inside a window', () => {
      expect(
        VehiclePickerlQueryBuilder.isWithinWindow(
          { status: 'OVERDUE', due_month: '2024-01' },
          { window: 30 },
          windowEndDate,
        ),
      ).toBe(true);
    });

    it('always keeps IN_GRACE rows inside a window and filters them by status', () => {
      const row = { status: 'IN_GRACE', due_month: '2026-08' };
      expect(
        VehiclePickerlQueryBuilder.isWithinWindow(row, { window: 30 }, windowEndDate),
      ).toBe(true);
      expect(
        VehiclePickerlQueryBuilder.isWithinWindow(
          row,
          { window: 30, status: 'IN_GRACE' },
          windowEndDate,
        ),
      ).toBe(true);
      expect(
        VehiclePickerlQueryBuilder.isWithinWindow(
          row,
          { window: 30, status: 'DUE_SOON' },
          windowEndDate,
        ),
      ).toBe(false);
    });

    it('keeps rows that are due on or before the window end month', () => {
      expect(
        VehiclePickerlQueryBuilder.isWithinWindow(
          { status: 'OK', due_month: '2026-10' },
          { window: 30 },
          windowEndDate,
        ),
      ).toBe(true);
      expect(
        VehiclePickerlQueryBuilder.isWithinWindow(
          { status: 'DUE_SOON', due_month: '2026-11' },
          { window: 30 },
          windowEndDate,
        ),
      ).toBe(false);
    });

    it.each([
      [{ exclude_unknown: 'true' as const }, false],
      [{ exclude_unknown: 'true' as const, status: 'UNKNOWN' as const }, true],
      [{}, true],
    ])('without a window, %j keeps UNKNOWN rows: %s', (query, expected) => {
      expect(
        VehiclePickerlQueryBuilder.isWithinWindow(
          { status: 'UNKNOWN', due_month: null },
          query,
          null,
        ),
      ).toBe(expected);
    });

    it('keeps rows without a due month only for an explicit UNKNOWN status', () => {
      expect(
        VehiclePickerlQueryBuilder.isWithinWindow(
          { status: 'UNKNOWN', due_month: null },
          { window: 30 },
          windowEndDate,
        ),
      ).toBe(false);
      expect(
        VehiclePickerlQueryBuilder.isWithinWindow(
          { status: 'UNKNOWN', due_month: null },
          { window: 30, status: 'UNKNOWN' },
          windowEndDate,
        ),
      ).toBe(true);
    });
  });

  describe('compareRows', () => {
    it('orders IN_GRACE between OVERDUE and DUE_SOON, soonest grace end first', () => {
      const rows = [
        { pickerl_due: { status: 'DUE_SOON', due_month: '2027-01' } },
        {
          pickerl_due: {
            status: 'IN_GRACE',
            due_month: '2026-09',
            latest_valid_until: '2027-01-31',
          },
        },
        {
          pickerl_due: {
            status: 'IN_GRACE',
            due_month: '2026-08',
            latest_valid_until: '2026-12-31',
          },
        },
        { pickerl_due: { status: 'OVERDUE', due_month: '2026-07' } },
      ];

      const sorted = [...rows].sort((left, right) =>
        VehiclePickerlQueryBuilder.compareRows(left, right),
      );

      expect(sorted.map((row) => row.pickerl_due.status)).toEqual([
        'OVERDUE',
        'IN_GRACE',
        'IN_GRACE',
        'DUE_SOON',
      ]);
      expect(sorted[1].pickerl_due.latest_valid_until).toBe('2026-12-31');
    });

    it('orders OVERDUE, DUE_SOON, OK and then UNKNOWN, using due month within a status', () => {
      const rows = [
        { pickerl_due: { status: 'OK', due_month: '2026-03' } },
        { pickerl_due: { status: 'UNKNOWN', due_month: null } },
        { pickerl_due: { status: 'OVERDUE', due_month: '2025-05' } },
        { pickerl_due: { status: 'DUE_SOON', due_month: '2026-11' } },
        { pickerl_due: { status: 'OVERDUE', due_month: '2025-02' } },
      ];

      const sorted = [...rows].sort((left, right) =>
        VehiclePickerlQueryBuilder.compareRows(left, right),
      );

      expect(sorted.map((row) => row.pickerl_due)).toEqual([
        { status: 'OVERDUE', due_month: '2025-02' },
        { status: 'OVERDUE', due_month: '2025-05' },
        { status: 'DUE_SOON', due_month: '2026-11' },
        { status: 'OK', due_month: '2026-03' },
        { status: 'UNKNOWN', due_month: null },
      ]);
    });
  });

  describe('resolvePage', () => {
    it('defaults to the first page of 25 rows', () => {
      expect(VehiclePickerlQueryBuilder.resolvePage({})).toEqual({
        page: 1,
        pageSize: 25,
        skip: 0,
      });
    });

    it('computes the skip offset from a requested page and size', () => {
      expect(VehiclePickerlQueryBuilder.resolvePage({ page: 3, pageSize: 10 })).toEqual({
        page: 3,
        pageSize: 10,
        skip: 20,
      });
    });

    it('clamps a larger page size to 50 and offsets by the clamped size (AUT-807)', () => {
      expect(VehiclePickerlQueryBuilder.resolvePage({ page: 2, pageSize: 200 })).toEqual({
        page: 2,
        pageSize: 50,
        skip: 50,
      });
    });

    it('falls back to defaults for non-positive page and size values', () => {
      expect(VehiclePickerlQueryBuilder.resolvePage({ page: 0, pageSize: -1 })).toEqual({
        page: 1,
        pageSize: 25,
        skip: 0,
      });
    });
  });

  describe('matchesContactedFilter outcome', () => {
    const today = new Date('2026-11-24T12:00:00.000Z');
    it.each([
      ['no_answer', 'NO_ANSWER', true],
      ['no_answer', 'DECLINED', false],
      ['no_answer', null, false],
      ['declined', 'DECLINED', true],
      ['declined', 'NO_ANSWER', false],
    ] as const)('filter=%s outcome=%s returns %s', (contacted, outcome, expected) => {
      expect(
        VehiclePickerlQueryBuilder.matchesContactedFilter(
          '2026-11-20T10:00:00.000Z',
          { contacted },
          today,
          outcome,
        ),
      ).toBe(expected);
    });
  });

  describe('matchesContactedFilter', () => {
    const today = new Date('2026-11-24T12:00:00.000Z');

    it.each([
      ['yes', '2026-11-20T10:00:00.000Z', undefined, true],
      ['yes', null, undefined, false],
      ['no', null, undefined, true],
      ['no', '2026-11-20T10:00:00.000Z', undefined, false],
      ['older_than', '2026-11-01T10:00:00.000Z', 14, true],
      ['older_than', '2026-11-20T10:00:00.000Z', 14, false],
      ['older_than', null, 14, false],
    ] as const)(
      'filter=%s with lastContactedAt=%s (days=%s) returns %s',
      (contacted, lastContactedAt, contactedDays, expected) => {
        expect(
          VehiclePickerlQueryBuilder.matchesContactedFilter(
            lastContactedAt,
            { contacted, contactedDays },
            today,
          ),
        ).toBe(expected);
      },
    );
  });
});
