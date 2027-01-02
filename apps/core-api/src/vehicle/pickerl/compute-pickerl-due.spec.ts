import { describe, expect, it } from 'vitest';
import { computePickerlDue } from './compute-pickerl-due.js';

describe('computePickerlDue', () => {
  const firstRegVehicle = {
    first_registration_date: '2020-03-15',
  };

  it.each([
    {
      name: 'missing first registration',
      vehicle: { first_registration_date: null },
      records: [],
      onDate: '2026-06-01',
      expected: {
        status: 'UNKNOWN',
        due_month: null,
        warningCode: 'FIRST_REGISTRATION_MISSING',
      },
    },
    {
      name: 'legacy first due month (3 years after Erstzulassung)',
      vehicle: firstRegVehicle,
      records: [],
      onDate: '2022-12-01',
      expected: {
        status: 'OK',
        due_month: '2023-03',
        rule_id: 'm1-legacy-pre-2027',
      },
    },
    {
      name: 'legacy due soon inside -1 month window',
      vehicle: firstRegVehicle,
      records: [],
      onDate: '2023-02-15',
      expected: {
        status: 'DUE_SOON',
        due_month: '2023-03',
      },
    },
    {
      name: 'no records after first-interval window → UNKNOWN',
      vehicle: { first_registration_date: '2010-04-01' },
      records: [],
      onDate: '2026-10-02',
      expected: {
        status: 'UNKNOWN',
        due_month: null,
        warningCode: 'NO_INSPECTION_RECORDS',
      },
    },
    {
      name: 'legacy overdue without records → UNKNOWN (not fabricated OVERDUE)',
      vehicle: firstRegVehicle,
      records: [],
      onDate: '2023-08-01',
      expected: {
        status: 'UNKNOWN',
        due_month: null,
        warningCode: 'NO_INSPECTION_RECORDS',
      },
    },
    {
      name: 'uses latest plakette due month from records',
      vehicle: firstRegVehicle,
      records: [
        {
          inspected_on: '2023-03-10',
          plaketten_valid_until_year: 2025,
          plaketten_valid_until_month: 3,
        },
      ],
      onDate: '2024-01-01',
      expected: {
        status: 'OK',
        due_month: '2025-03',
      },
    },
    {
      name: 'KFG42 rule set from 2027-05-19 (4 year first interval)',
      vehicle: { first_registration_date: '2023-05-20' },
      records: [],
      onDate: '2026-12-01',
      ruleSetVersion: 'm1-kfg42-from-2027-05-19',
      expected: {
        status: 'OK',
        due_month: '2027-05',
        rule_id: 'm1-kfg42-from-2027-05-19',
      },
    },
    {
      name: 'KFG42 no records past first window → UNKNOWN',
      vehicle: { first_registration_date: '2023-01-10' },
      records: [],
      onDate: '2027-06-01',
      ruleSetVersion: 'm1-kfg42-from-2027-05-19',
      expected: {
        status: 'UNKNOWN',
        due_month: null,
        warningCode: 'NO_INSPECTION_RECORDS',
      },
    },
    {
      name: 'KFG42 due soon with -4 month early window',
      vehicle: { first_registration_date: '2023-11-01' },
      records: [],
      onDate: '2027-07-15',
      ruleSetVersion: 'm1-kfg42-from-2027-05-19',
      expected: {
        status: 'DUE_SOON',
        due_month: '2027-11',
      },
    },
    {
      name: 'auto-selects KFG42 on 2027-05-19 boundary',
      vehicle: { first_registration_date: '2020-01-31' },
      records: [],
      onDate: '2027-05-19',
      expected: {
        rule_id: 'm1-kfg42-from-2027-05-19',
      },
    },
    {
      name: 'month-end Erstzulassung anniversary',
      vehicle: { first_registration_date: '2020-01-31' },
      records: [],
      onDate: '2023-01-15',
      expected: {
        due_month: '2023-01',
      },
    },
    {
      name: '2027-10 transition: still IN_GRACE on 2027-11-30',
      vehicle: firstRegVehicle,
      records: [
        {
          inspected_on: '2026-03-01',
          plaketten_valid_until_year: 2027,
          plaketten_valid_until_month: 10,
        },
      ],
      onDate: '2027-11-30',
      expected: {
        status: 'IN_GRACE',
        due_month: '2027-10',
      },
    },
    {
      name: '2027-10 transition: OVERDUE on 2027-12-01',
      vehicle: firstRegVehicle,
      records: [
        {
          inspected_on: '2026-03-01',
          plaketten_valid_until_year: 2027,
          plaketten_valid_until_month: 10,
        },
      ],
      onDate: '2027-12-01',
      expected: {
        status: 'OVERDUE',
        due_month: '2027-10',
      },
    },
    {
      name: '2027-06 transition: IN_GRACE on 2027-10-31',
      vehicle: firstRegVehicle,
      records: [
        {
          inspected_on: '2026-03-01',
          plaketten_valid_until_year: 2027,
          plaketten_valid_until_month: 6,
        },
      ],
      onDate: '2027-10-31',
      expected: {
        status: 'IN_GRACE',
        due_month: '2027-06',
      },
    },
  ] as const)(
    '$name',
    ({ vehicle, records, onDate, ruleSetVersion, expected }) => {
      const result = computePickerlDue(
        vehicle,
        [...records],
        new Date(`${onDate}T12:00:00.000Z`),
        ruleSetVersion ?? null,
      );

      if ('status' in expected) {
        expect(result.status).toBe(expected.status);
      }
      if ('due_month' in expected) {
        expect(result.due_month).toBe(expected.due_month);
      }
      if ('rule_id' in expected) {
        expect(result.rule_id).toBe(expected.rule_id);
      }
      if ('warningCode' in expected) {
        expect(
          result.warnings.some((warning) => warning.code === expected.warningCode),
        ).toBe(true);
      }
      expect(result.warnings.some((w) => w.code === 'VEHICLE_CLASS_ASSUMED_M1')).toBe(
        true,
      );
      expect(
        result.warnings.some((w) => w.code === 'WKO_GUIDANCE_NOT_RIS_VERIFIED'),
      ).toBe(true);
    },
  );

  it('emits transition warning for 2027 due months', () => {
    const result = computePickerlDue(
      { first_registration_date: '2020-04-01' },
      [
        {
          inspected_on: '2026-04-01',
          plaketten_valid_until_year: 2027,
          plaketten_valid_until_month: 4,
        },
      ],
      new Date('2027-06-01T12:00:00.000Z'),
      'm1-kfg42-from-2027-05-19',
    );

    expect(result.warnings.some((w) => w.code === 'TRANSITION_2027_TOLERANCE')).toBe(
      true,
    );
  });

  describe('Austauschplakette hint (AUT-4238)', () => {
    const inspected = (on: string, year: number, month: number) => [
      {
        inspected_on: on,
        plaketten_valid_until_year: year,
        plaketten_valid_until_month: month,
      },
    ];
    const hint = (
      firstRegistration: string | null,
      records: ReturnType<typeof inspected>,
      on: string,
    ) =>
      computePickerlDue(
        { first_registration_date: firstRegistration },
        records,
        new Date(`${on}T12:00:00.000Z`),
      ).warnings.find(
        (warning) => warning.code === 'AUSTAUSCHPLAKETTE_NOT_TRACKED',
      )?.message;

    it('names two years after the last inspection when that is longer', () => {
      expect(
        hint('2019-09-10', inspected('2026-09-15', 2027, 9), '2027-06-01'),
      ).toContain('2028-09');
    });

    it('stops at the tenth year after first registration', () => {
      expect(
        hint('2018-09-10', inspected('2026-12-15', 2027, 9), '2027-06-01'),
      ).toContain('2028-09');
    });

    it('is not shown for a car older than ten years (due month stays yearly)', () => {
      const result = computePickerlDue(
        { first_registration_date: '2010-10-05' },
        inspected('2026-10-10', 2027, 10),
        new Date('2027-06-01T12:00:00.000Z'),
      );

      expect(result.due_month).toBe('2027-10');
      expect(result.warnings.map((warning) => warning.code)).not.toContain(
        'AUSTAUSCHPLAKETTE_NOT_TRACKED',
      );
    });

    it('is not shown when the old plaque already runs as long', () => {
      expect(
        hint('2019-09-10', inspected('2026-09-15', 2028, 9), '2027-06-01'),
      ).toBeUndefined();
    });

    it('is not shown for a plaque issued from 19.05.2027', () => {
      expect(
        hint('2019-09-10', inspected('2027-05-19', 2028, 5), '2027-06-01'),
      ).toBeUndefined();
      expect(
        hint('2019-09-10', inspected('2027-05-18', 2028, 5), '2027-06-01'),
      ).toContain('2029-05');
    });

    it('is not shown before 19.05.2027', () => {
      const records = inspected('2026-09-15', 2027, 9);
      expect(hint('2019-09-10', records, '2027-05-18')).toBeUndefined();
      expect(hint('2019-09-10', records, '2027-05-19')).toContain('2028-09');
    });

    it('names the 4 year plaque without a record only while it is not over', () => {
      expect(hint('2024-04-01', [], '2027-06-01')).toContain('2028-04');
      expect(hint('2020-04-01', [], '2027-06-01')).toBeUndefined();
      expect(hint('2027-06-01', [], '2027-07-01')).toBeUndefined();
      expect(hint(null, [], '2027-06-01')).toBeUndefined();
    });

    it('keeps the two years when the Erstzulassung is unknown', () => {
      expect(
        hint(null, inspected('2026-09-15', 2027, 9), '2027-06-01'),
      ).toContain('2028-09');
    });

    it('does not move the due month on either side of 19.05.2027', () => {
      for (const day of ['2027-05-18', '2027-05-19']) {
        expect(
          computePickerlDue(
            { first_registration_date: '2019-09-10' },
            inspected('2026-09-15', 2027, 9),
            new Date(`${day}T12:00:00.000Z`),
          ).due_month,
        ).toBe('2027-09');
      }
    });
  });

  it('computes the due month from the latest inspection without Erstzulassung', () => {
    const result = computePickerlDue(
      { first_registration_date: null },
      [
        {
          inspected_on: '2025-05-10',
          plaketten_valid_until_year: 2026,
          plaketten_valid_until_month: 5,
        },
      ],
      new Date('2026-01-15T12:00:00.000Z'),
    );

    expect(result.due_month).toBe('2026-05');
    expect(result.status).toBe('OK');
    expect(
      result.warnings.some((w) => w.code === 'FIRST_REGISTRATION_MISSING'),
    ).toBe(false);
  });

  it('marks a vehicle without Erstzulassung overdue past the tolerance window', () => {
    const result = computePickerlDue(
      { first_registration_date: undefined },
      [
        {
          inspected_on: '2023-05-10',
          plaketten_valid_until_year: 2024,
          plaketten_valid_until_month: 5,
        },
      ],
      new Date('2026-01-15T12:00:00.000Z'),
    );

    expect(result.due_month).toBe('2024-05');
    expect(result.status).toBe('OVERDUE');
  });

  describe('grace period (AUT-1809)', () => {
    const record = (year: number, month: number) => [
      {
        inspected_on: '2025-01-10',
        plaketten_valid_until_year: year,
        plaketten_valid_until_month: month,
      },
    ];
    const on = (date: string) => new Date(`${date}T10:00:00.000Z`);

    it('shows a 08/2026 sticker on 2026-12-06 as IN_GRACE until 2026-12-31 with 25 days left', () => {
      const result = computePickerlDue({}, record(2026, 8), on('2026-12-06'));

      expect(result.status).toBe('IN_GRACE');
      expect(result.latest_valid_until).toBe('2026-12-31');
      expect(result.days_remaining).toBe(25);
    });

    it('keeps a 01/2027 sticker on 2026-12-06 as DUE_SOON (due month not yet over)', () => {
      const result = computePickerlDue({}, record(2027, 1), on('2026-12-06'));

      expect(result.status).toBe('DUE_SOON');
      expect(result.latest_valid_until).toBe('2027-05-31');
      expect(result.days_remaining).toBe(176);
    });

    it('marks a 07/2026 sticker on 2026-12-06 as OVERDUE without remaining days', () => {
      const result = computePickerlDue({}, record(2026, 7), on('2026-12-06'));

      expect(result.status).toBe('OVERDUE');
      expect(result.latest_valid_until).toBe('2026-11-30');
      expect(result.days_remaining).toBeNull();
    });

    it('counts the last tolerated day as 0 days left and the day after as OVERDUE', () => {
      const lastDay = computePickerlDue({}, record(2026, 8), on('2026-12-31'));
      const dayAfter = computePickerlDue({}, record(2026, 8), on('2027-01-01'));

      expect(lastDay.status).toBe('IN_GRACE');
      expect(lastDay.days_remaining).toBe(0);
      expect(dayAfter.status).toBe('OVERDUE');
    });

    it('caps the end of the grace period at 2027-11-30 for 2027 due months', () => {
      const result = computePickerlDue({}, record(2027, 10), on('2027-11-15'));

      expect(result.status).toBe('IN_GRACE');
      expect(result.latest_valid_until).toBe('2027-11-30');
      expect(result.days_remaining).toBe(15);
    });

    it('has no remaining days for OK and UNKNOWN results', () => {
      const ok = computePickerlDue({}, record(2028, 6), on('2026-12-06'));
      const unknown = computePickerlDue({}, [], on('2026-12-06'));

      expect(ok.status).toBe('OK');
      expect(ok.days_remaining).toBeNull();
      expect(unknown.status).toBe('UNKNOWN');
      expect(unknown.latest_valid_until).toBeNull();
      expect(unknown.days_remaining).toBeNull();
    });
  });
});
