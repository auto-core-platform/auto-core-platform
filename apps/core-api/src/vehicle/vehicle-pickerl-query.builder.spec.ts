import { describe, expect, it } from 'vitest';
import { computePickerlDue } from './pickerl/compute-pickerl-due.js';
import { VehiclePickerlQueryBuilder } from './vehicle-pickerl-query.builder.js';

describe('VehiclePickerlQueryBuilder', () => {
  const today = new Date('2026-10-13T12:00:00.000Z');

  describe('search (AUT-1804)', () => {
    it('adds no search clause for blank input', () => {
      expect(VehiclePickerlQueryBuilder.buildSearchWhere('   ')).toBeNull();
      expect(VehiclePickerlQueryBuilder.buildSearchWhere(undefined)).toBeNull();
    });

    it.each(['%', '_', 'Muster%ann'])(
      'matches %s literally (AUT-1800)',
      (search) => {
        const json = JSON.stringify(
          VehiclePickerlQueryBuilder.buildSearchWhere(search),
        );
        const escaped = search.replace(/[\\%_]/g, '\\\\$&');

        expect(json).toContain(`"contains":"${escaped}"`);
        expect(json).not.toContain(`"contains":"${search}"`);
      },
    );

    it('normalises the plate ("w pk 20" finds W-PK20)', () => {
      expect(
        JSON.stringify(VehiclePickerlQueryBuilder.buildSearchWhere('w pk 20')),
      ).toContain('"plate_normalized":{"contains":"WPK20"}');
    });

    it('requires every name word to hit a customer name column', () => {
      const where =
        VehiclePickerlQueryBuilder.buildSearchWhere('Mustermann Max');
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
      expect(json).toContain(
        '{"model":{"contains":"Golf","mode":"insensitive"}}',
      );
    });

    it('skips the phone branch for short digit input', () => {
      const json = JSON.stringify(
        VehiclePickerlQueryBuilder.buildSearchWhere('4312'),
      );
      expect(json).not.toContain('phone_digits');
    });

    it('searches phone digits only for phone-like input', () => {
      const where = VehiclePickerlQueryBuilder.buildSearchWhere('+43 1 234 56');
      expect(JSON.stringify(where)).toContain(
        '"phone_digits":{"contains":"0123456"}',
      );
      expect(JSON.stringify(where)).toContain(
        '"further_phone_digits":{"contains":"0123456"}',
      );
    });
  });

  describe('resolveWindowEnd', () => {
    it.each<[30 | 60 | 90, string]>([
      [30, '2026-11-12T23:59:59.999Z'],
      [60, '2026-12-12T23:59:59.999Z'],
      [90, '2027-01-11T23:59:59.999Z'],
    ])(
      'ends the %i-day window on the last millisecond of the day',
      (window, end) => {
        expect(
          VehiclePickerlQueryBuilder.resolveWindowEnd({ window }, today),
        ).toEqual(new Date(end));
      },
    );

    it('has no window end without a window', () => {
      expect(VehiclePickerlQueryBuilder.resolveWindowEnd({}, today)).toBeNull();
    });
  });

  describe('first Pickerl without inspection record', () => {
    it.each([30, 60, 90] as const)(
      'keeps a vehicle with EZ 3 years and 1 month ago inside the %i-day window',
      (window) => {
        const due = computePickerlDue(
          { first_registration_date: new Date(Date.UTC(2023, 8, 10)) },
          [],
          today,
        );

        expect(due.status).toBe('IN_GRACE');
        expect(
          VehiclePickerlQueryBuilder.isWithinWindow(
            due,
            { window },
            VehiclePickerlQueryBuilder.resolveWindowEnd({ window }, today),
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
        VehiclePickerlQueryBuilder.isWithinWindow(
          row,
          { window: 30 },
          windowEndDate,
        ),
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
      expect(
        VehiclePickerlQueryBuilder.resolvePage({ page: 3, pageSize: 10 }),
      ).toEqual({
        page: 3,
        pageSize: 10,
        skip: 20,
      });
    });

    it('clamps a larger page size to 50 and offsets by the clamped size (AUT-807)', () => {
      expect(
        VehiclePickerlQueryBuilder.resolvePage({ page: 2, pageSize: 200 }),
      ).toEqual({
        page: 2,
        pageSize: 50,
        skip: 50,
      });
    });

    it('falls back to defaults for non-positive page and size values', () => {
      expect(
        VehiclePickerlQueryBuilder.resolvePage({ page: 0, pageSize: -1 }),
      ).toEqual({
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
    ] as const)(
      'filter=%s outcome=%s returns %s',
      (contacted, outcome, expected) => {
        expect(
          VehiclePickerlQueryBuilder.matchesContactedFilter(
            '2026-11-20T10:00:00.000Z',
            { contacted },
            today,
            outcome,
          ),
        ).toBe(expected);
      },
    );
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
