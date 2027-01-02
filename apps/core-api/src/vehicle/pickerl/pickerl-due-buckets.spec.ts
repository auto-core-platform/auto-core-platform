import { describe, expect, it } from 'vitest';
import {
  buildPickerlDueBuckets,
  monthIndex,
  parseDueMonthIndex,
  pickerlDueColumn,
  pickerlDueOrderBy,
} from './pickerl-due-buckets.js';
import { PICKERL_RULE_SETS } from './pickerl-rule-sets.js';

describe('pickerl due buckets (AUT-1820)', () => {
  const tenantId = 'tenant-1';
  const today = new Date(Date.UTC(2026, 11, 9, 12));
  const todayIdx = monthIndex({ year: 2026, month: 12 });

  const ids = (filter: Parameters<typeof buildPickerlDueBuckets>[1]) =>
    buildPickerlDueBuckets(tenantId, filter).map((bucket) => bucket.id);
  const where = (
    id: string,
    filter: Parameters<typeof buildPickerlDueBuckets>[1],
  ) =>
    JSON.stringify(
      buildPickerlDueBuckets(tenantId, filter).find(
        (bucket) => bucket.id === id,
      )?.where,
    );

  it('keeps the persisted registration-based due columns in step with the rule sets', () => {
    // The migration persists EZ + 36 and EZ + 48 months; a changed first interval needs a new migration.
    expect(PICKERL_RULE_SETS.map((set) => set.intervalYears[0])).toEqual([
      3, 4,
    ]);
  });

  it('reads the legacy column before the KFG 42 date and the KFG 42 column from it', () => {
    expect(pickerlDueColumn(today)).toBe('pickerl_due_idx_legacy');
    expect(pickerlDueColumn(new Date(Date.UTC(2027, 4, 18, 12)))).toBe(
      'pickerl_due_idx_legacy',
    );
    expect(pickerlDueColumn(new Date(Date.UTC(2027, 4, 19, 12)))).toBe(
      'pickerl_due_idx_kfg42',
    );
  });

  it('lists the buckets in list order', () => {
    expect(ids({ today, windowEndDate: null })).toEqual([
      'OVERDUE',
      'IN_GRACE',
      'DUE_SOON',
      'OK',
      'UNKNOWN_DUE',
      'UNKNOWN_NULL',
    ]);
  });

  it.each([
    ['OVERDUE', ['OVERDUE']],
    ['IN_GRACE', ['IN_GRACE']],
    ['DUE_SOON', ['DUE_SOON']],
    ['OK', ['OK']],
    ['UNKNOWN', ['UNKNOWN_DUE', 'UNKNOWN_NULL']],
  ])('keeps only the %s buckets for that status filter', (status, expected) => {
    expect(ids({ today, windowEndDate: null, status })).toEqual(expected);
  });

  it('leaves rows without a due month out of a window unless UNKNOWN is asked for', () => {
    const windowEndDate = new Date(Date.UTC(2027, 0, 11, 23, 59, 59, 999));

    expect(ids({ today, windowEndDate })).not.toContain('UNKNOWN_NULL');
    expect(ids({ today, windowEndDate, status: 'UNKNOWN' })).toContain(
      'UNKNOWN_NULL',
    );
  });

  it('leaves every UNKNOWN bucket out with excludeUnknown unless a status is asked for (AUT-1811)', () => {
    const open = ids({ today, windowEndDate: null, excludeUnknown: true });
    expect(open).toEqual(['OVERDUE', 'IN_GRACE', 'DUE_SOON', 'OK']);
    expect(
      ids({
        today,
        windowEndDate: null,
        excludeUnknown: true,
        status: 'UNKNOWN',
      }),
    ).toEqual(['UNKNOWN_DUE', 'UNKNOWN_NULL']);
  });

  it('leaves the UNKNOWN buckets out of a window with excludeUnknown (AUT-1811)', () => {
    const windowEndDate = new Date(Date.UTC(2027, 0, 11, 23, 59, 59, 999));

    expect(ids({ today, windowEndDate, excludeUnknown: true })).not.toContain(
      'UNKNOWN_DUE',
    );
    expect(ids({ today, windowEndDate })).toContain('UNKNOWN_DUE');
  });

  it('splits the legacy tolerance (−1/+4 months) into status intervals around today', () => {
    const filter = { today, windowEndDate: null };

    // Due month d is OK while today < d − 1, OVERDUE once today > d + 4.
    expect(where('OVERDUE', filter)).toContain(
      `{"pickerl_due_idx_legacy":{"lte":${todayIdx - 5}}}`,
    );
    // The due month is over but the tolerance runs: IN_GRACE (AUT-1809), then DUE_SOON up to one month ahead.
    expect(where('IN_GRACE', filter)).toContain(
      `{"pickerl_due_idx_legacy":{"gte":${todayIdx - 4},"lte":${todayIdx - 1}}}`,
    );
    expect(where('DUE_SOON', filter)).toContain(
      `{"pickerl_due_idx_legacy":{"gte":${todayIdx},"lte":${todayIdx + 1}}}`,
    );
    expect(where('OK', filter)).toContain(
      `{"pickerl_due_idx_legacy":{"gte":${todayIdx + 2}}}`,
    );
  });

  it('applies the 4 month early window of the KFG 42 rule set from its start date', () => {
    const kfgToday = new Date(Date.UTC(2028, 0, 31, 12));
    const kfgIdx = monthIndex({ year: 2028, month: 1 });

    // KFG 42: DUE_SOON from four months before the due month up to the due month itself.
    expect(
      where('DUE_SOON', { today: kfgToday, windowEndDate: null }),
    ).toContain(
      `{"pickerl_due_idx_kfg42":{"gte":${kfgIdx},"lte":${kfgIdx + 4}}}`,
    );
  });

  it('bounds the windowed buckets by the last due month that ends inside the window', () => {
    // Window end 2026-12-31 contains December 2026 completely, 2026-12-30 only up to November.
    const full = new Date(Date.UTC(2026, 11, 31, 23, 59, 59, 999));
    const partial = new Date(Date.UTC(2026, 11, 30, 23, 59, 59, 999));

    expect(where('OK', { today, windowEndDate: full })).toContain(
      `{"pickerl_due_idx_legacy":{"lte":${todayIdx}}}`,
    );
    expect(where('OK', { today, windowEndDate: partial })).toContain(
      `{"pickerl_due_idx_legacy":{"lte":${todayIdx - 1}}}`,
    );
    expect(where('OVERDUE', { today, windowEndDate: full })).not.toContain(
      `"lte":${todayIdx}}}`,
    );
  });

  it('matches a contact on the due month of the vehicle itself', () => {
    const filter = {
      today,
      windowEndDate: null,
      contacted: 'yes' as const,
      contactedDueMonths: ['2026-12', '2027-03'],
    };

    expect(where('DUE_SOON', filter)).toContain(
      `{"pickerl_due_idx_legacy":${parseDueMonthIndex('2026-12')},"pickerl_contact_logs":{"some":{"due_month":"2026-12","former_keeper":false}}}`,
    );
    expect(where('UNKNOWN_NULL', filter)).toContain(
      '{"pickerl_contact_logs":{"some":{"due_month":null,"former_keeper":false}}}',
    );
  });

  it('keeps IN_GRACE in every window like OVERDUE', () => {
    const windowEndDate = new Date(Date.UTC(2026, 11, 31, 23, 59, 59, 999));

    expect(where('IN_GRACE', { today, windowEndDate })).not.toContain(
      `"lte":${todayIdx}}}`,
    );
  });

  it('matches the latest contact outcome for no_answer and declined', () => {
    const filter = {
      today,
      windowEndDate: null,
      contacted: 'no_answer' as const,
      contactedOutcomeMatches: [
        { vehicleId: 'v-1', dueMonth: '2026-12' },
        { vehicleId: 'v-2', dueMonth: null },
      ],
    };

    expect(where('DUE_SOON', filter)).toContain(
      `{"OR":[{"id":"v-1","pickerl_due_idx_legacy":${parseDueMonthIndex('2026-12')}}]}`,
    );
    expect(where('UNKNOWN_NULL', filter)).toContain('{"id":{"in":["v-2"]}}');
  });

  it('keeps only vehicles whose latest contact has a due follow-up (AUT-1813)', () => {
    const filter = {
      today,
      windowEndDate: null,
      followUpDue: true,
      followUpDueMatches: [
        { vehicleId: 'v-1', dueMonth: '2026-12' },
        { vehicleId: 'v-2', dueMonth: null },
      ],
    };

    expect(where('DUE_SOON', filter)).toContain(
      `{"OR":[{"id":"v-1","pickerl_due_idx_legacy":${parseDueMonthIndex('2026-12')}}]}`,
    );
    expect(where('UNKNOWN_NULL', filter)).toContain('{"id":{"in":["v-2"]}}');
    expect(where('UNKNOWN_NULL', { today, windowEndDate: null })).not.toContain(
      '"v-2"',
    );
  });

  it('filters by phone consent of the vehicle (AUT-1819, AUT-4700)', () => {
    const base = {
      today,
      windowEndDate: null,
      phoneConsentVehicleIds: ['v-9'],
    };

    expect(where('OK', { ...base, phoneConsent: 'yes' as const })).toContain(
      '{"id":{"in":["v-9"]}}',
    );
    expect(where('OK', { ...base, phoneConsent: 'no' as const })).toContain(
      '{"NOT":{"id":{"in":["v-9"]}}}',
    );
    expect(where('OK', base)).not.toContain('"v-9"');
  });

  it('leaves vehicles with a still effective hide out and lists only them for hidden=only', () => {
    const base = {
      today,
      windowEndDate: null,
      hiddenVehicles: [
        { vehicleId: 'v-1', dueMonth: '2026-12', customerId: 'c-1' },
        { vehicleId: 'v-2', dueMonth: null, customerId: null },
      ],
    };

    expect(where('OK', base)).toContain(
      `{"NOT":{"OR":[{"id":"v-1","AND":[{"customer_id":{"not":null}},{"customer_id":"c-1"}],"pickerl_due_idx_legacy":${parseDueMonthIndex('2026-12')}}]}}`,
    );
    expect(where('UNKNOWN_NULL', base)).toContain(
      '{"NOT":{"OR":[{"id":"v-2","customer_id":null}]}}',
    );
    expect(where('OK', { ...base, onlyHidden: true })).toContain(
      `{"OR":[{"id":"v-1","AND":[{"customer_id":{"not":null}},{"customer_id":"c-1"}],"pickerl_due_idx_legacy":${parseDueMonthIndex('2026-12')}}]}`,
    );
    expect(
      where('OK', { today, windowEndDate: null, onlyHidden: true }),
    ).toContain('{"id":{"in":[]}}');
  });

  it('negates the contact match for contacted=no and keeps older_than to contacts before the cutoff', () => {
    const base = {
      today,
      windowEndDate: null,
      contactedDueMonths: ['2026-12'],
    };

    expect(where('OK', { ...base, contacted: 'no' })).toContain('"NOT":{"OR"');
    const cutoff = new Date(today.getTime() - 30 * 86_400_000).toISOString();
    expect(
      where('OK', { ...base, contacted: 'older_than', contactedDays: 30 }),
    ).toContain(`"contacted_at":{"gte":"${cutoff}"}`);
  });

  it('orders by due month and id, and the rows without a due month by id', () => {
    const buckets = buildPickerlDueBuckets(tenantId, {
      today,
      windowEndDate: null,
    });

    expect(pickerlDueOrderBy(buckets[0])).toEqual([
      { pickerl_due_idx_legacy: 'asc' },
      { id: 'asc' },
    ]);
    expect(pickerlDueOrderBy(buckets[5])).toEqual([{ id: 'asc' }]);
  });

  it('excludes former keepers inside each due month clause, without id lists (AUT-3671)', () => {
    const months = ['2026-10', '2026-11', '2026-12'];

    for (const contacted of ['yes', 'no', 'older_than'] as const) {
      const json = JSON.stringify(
        buildPickerlDueBuckets(tenantId, {
          today,
          windowEndDate: null,
          contacted,
          contactedDueMonths: months,
        }).map((bucket) => bucket.where),
      );

      for (const month of months) {
        expect(json).toContain(
          `{"some":{"due_month":"${month}","former_keeper":false`,
        );
      }
      expect(json).not.toContain('notIn":["');
      expect(json.match(/"some":\{"due_month":/g)).toHaveLength(
        json.match(/"former_keeper":false/g)?.length ?? 0,
      );
    }
  });
});
