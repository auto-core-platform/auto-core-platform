import { describe, expect, it, vi } from 'vitest';
import { HrLeaveYearEndService } from './hr-leave-year-end.service.js';
import { loadOpenReminder } from './hr-leave-ledger.js';
import { allSitesScope } from './hr-site-scope.spec.support.js';

type Row = Record<string, any>;

function matches(row: Row, where: Row = {}): boolean {
  return Object.entries(where).every(([key, want]) => {
    // Prisma ignores a filter that is undefined.
    if (want === undefined) return true;
    const value = row[key];
    if (want === null || typeof want !== 'object') return value === want;
    if ('in' in want) return (want.in as unknown[]).includes(value);
    return value >= want.gte && value < want.lt;
  });
}

function apply(row: Row, data: Row): void {
  for (const [key, next] of Object.entries(data)) {
    if (next?.increment !== undefined) row[key] += next.increment;
    else if (next?.decrement !== undefined) row[key] -= next.decrement;
    else row[key] = next;
  }
}

/** Just enough of a Prisma delegate, over an array. */
function table(rows: Row[] = []) {
  let next = 0;
  const create = (data: Row) => {
    const id = ++next;
    // The database defaults the services rely on; later rows are sent later.
    const row = {
      id: `row-${id}`,
      reverted_at: null,
      sent_at: new Date(Date.UTC(2000, 0, id)),
      ...data,
    };
    rows.push(row);
    return row;
  };
  return {
    rows,
    findMany: async (args: Row = {}) => {
      const found = rows.filter((row) => matches(row, args.where));
      if (!args.distinct) return found;
      // Newest first, one per employee.
      return [...found]
        .sort((a, b) => b.sent_at.getTime() - a.sent_at.getTime())
        .filter(
          (row, i, all) =>
            all.findIndex((o) => o.employee_id === row.employee_id) === i,
        );
    },
    findFirst: async (args: Row) =>
      rows
        .filter((row) => matches(row, args.where))
        .sort((a, b) => (b.sent_at ?? 0) - (a.sent_at ?? 0))[0] ?? null,
    create: async ({ data }: Row) => create(data),
    upsert: async (args: Row) => {
      const key = args.where.tenant_id_employee_id_year as Row;
      const row = rows.find((entry) => matches(entry, key));
      if (row) apply(row, args.update);
      else create(args.create);
    },
    updateMany: async (args: Row) => {
      const found = rows.filter((row) => matches(row, args.where));
      found.forEach((row) => apply(row, args.data));
      return { count: found.length };
    },
  };
}

// Every year derives from the running one.
const NOW = Number(
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna' })
    .format(new Date())
    .slice(0, 4),
);
const LAST = NOW - 1;
const DAY = 480;
const EMPLOYEE = {
  id: 'e1',
  tenant_id: 't1',
  name: 'Anna',
  user_id: null,
  is_active: true,
  hired_on: null,
  annual_leave_minutes: 10 * DAY,
};

const balance = (year: number, allowance: number, extra: Row = {}) => ({
  tenant_id: 't1',
  employee_id: 'e1',
  year,
  allowance_minutes: allowance,
  carryover_minutes: 0,
  next_year_factor: 1,
  ...extra,
});

/** 10 days a year, 5 of last year's used; `balances` and this year's booked days override. */
function setup(
  balances: Row[] = [balance(LAST, 10 * DAY)],
  bookedThisYear = 0,
) {
  const db = {
    employee: table([{ ...EMPLOYEE }]),
    employeeLeaveBalance: table(balances),
    employeeLeaveCarryover: table(),
    employeeLeaveForfeiture: table(),
    employeeLeaveReminder: table(),
    employeeWorkSchedule: table(),
    leaveRequest: {
      groupBy: async (args: Row) => [
        {
          employee_id: 'e1',
          _sum: {
            minutes_charged:
              args.where.start_on.gte.getUTCFullYear() === LAST
                ? 5 * DAY
                : bookedThisYear * DAY,
          },
        },
      ],
    },
    site: table(),
    user: table(),
    $transaction: async (work: (tx: unknown) => Promise<unknown>) => work(db),
  };
  const service = new HrLeaveYearEndService(
    db as never,
    {
      getTenantId: async () => 't1',
      getAuthenticatedUser: () => undefined,
    } as never,
    { assertOwnerAdmin: vi.fn() } as never,
    {
      loadTenantCalendar: async () => ({ timezone: 'Europe/Vienna' }),
    } as never,
    allSitesScope(),
  );
  const carry = (minutes?: number) =>
    service.applyCarryover({
      fromYear: LAST,
      items: [{ employeeId: 'e1', minutes }],
    });
  const row = async () => (await service.getOverview(LAST)).employees[0];
  const stored = () =>
    db.employeeLeaveBalance.rows.find((entry) => entry.year === NOW)
      ?.carryover_minutes;
  const openLots = async () =>
    (await row()).lots.map((lot) => [lot.originYear, lot.minutes]);
  return { db, service, carry, row, stored, openLots };
}

describe('HrLeaveYearEndService (AUT-3093)', () => {
  it('carries the same days after the working week was halved', async () => {
    // The schedule changed this year: the new year is in halved minutes, last year is not.
    const { carry, row, stored } = setup([
      balance(LAST, 10 * DAY, { next_year_factor: 0.5 }),
      balance(NOW, 5 * DAY),
    ]);

    expect(await row()).toMatchObject({
      restMinutes: 2.5 * DAY,
      proposedMinutes: 2.5 * DAY,
      status: 'OPEN',
    });
    await carry();

    expect(stored()).toBe(2.5 * DAY);
    expect(await row()).toMatchObject({ status: 'DONE' });
  });

  it('never replaces a hand-entered carryover without a value', async () => {
    const { carry, row, stored } = setup([
      balance(LAST, 10 * DAY),
      balance(NOW, 10 * DAY, { carryover_minutes: 3 * DAY }),
    ]);
    expect(await row()).toMatchObject({
      status: 'MANUAL',
      carryoverMinutes: 3 * DAY,
      proposedMinutes: 5 * DAY,
    });

    await carry();
    expect(stored()).toBe(3 * DAY);

    await carry(4 * DAY);
    expect(stored()).toBe(4 * DAY);
    expect(await row()).toMatchObject({ status: 'DONE' });
  });

  it('takes an edited value as net of strikes, with lots that add up to it', async () => {
    const { db, service, carry, stored, openLots } = setup([
      // 2 days from two years ago stay open next to last year's 8.
      balance(LAST, 8 * DAY, { carryover_minutes: 7 * DAY }),
      balance(NOW, 10 * DAY),
    ]);
    await carry();
    expect(stored()).toBe(10 * DAY);
    await service.forfeit('e1', {
      originYear: NOW - 2,
      minutes: 2 * DAY,
      reason: 'checked',
    });

    await carry(7.5 * DAY);

    expect(stored()).toBe(7.5 * DAY);
    expect(await openLots()).toEqual([
      [LAST, 7.5 * DAY],
      [NOW, 10 * DAY],
    ]);

    await service.revertForfeiture(db.employeeLeaveForfeiture.rows[0].id);
    expect(stored()).toBe(9.5 * DAY);
    expect(await openLots()).toEqual([
      [NOW - 2, 2 * DAY],
      [LAST, 7.5 * DAY],
      [NOW, 10 * DAY],
    ]);
  });

  it('lists and reminds about last year while its carry-over is unconfirmed', async () => {
    const { db, service, row } = setup();
    db.site.rows.push({
      tenant_id: 't1',
      code: 'MAIN',
      is_active: true,
      legal_entity: { country_iso: 'DE' },
    });

    expect((await row()).lots).toEqual([
      // Germany: the hint date is 31 March of the following year, flagged six months before.
      expect.objectContaining({
        originYear: LAST,
        minutes: 5 * DAY,
        expiresOn: `${NOW}-03-31`,
        expiring: true,
        strikable: false,
      }),
      expect.objectContaining({ originYear: NOW, minutes: 10 * DAY }),
    ]);

    await service.sendReminder('e1');

    expect(db.employeeLeaveReminder.rows[0]).toMatchObject({
      minutes: 15 * DAY,
      expires_on: new Date(Date.UTC(NOW, 2, 31)),
    });
  });

  it.each([
    // Days booked this year, days left open: the old 5 are used up before this year's 10.
    [7, 8],
    [12, 3],
  ])(
    'takes %s days booked before the carry-over from the oldest leave',
    async (booked, open) => {
      const { db, service, openLots } = setup(
        [balance(LAST, 10 * DAY)],
        booked,
      );

      expect(await openLots()).toEqual([[NOW, open * DAY]]);

      await service.sendReminder('e1');
      expect(db.employeeLeaveReminder.rows[0]).toMatchObject({
        minutes: open * DAY,
        // Austria: two years after this year's leave, not after last year's.
        expires_on: new Date(Date.UTC(NOW + 2, 11, 31)),
      });
    },
  );

  it('does not bring a fully struck hand-entered carry-over back', async () => {
    const { db, service, carry, row, stored, openLots } = setup([
      balance(LAST, 10 * DAY),
      balance(NOW, 10 * DAY, { carryover_minutes: 3 * DAY }),
    ]);
    await service.sendReminder('e1');
    const mine = () => loadOpenReminder(db as never, 't1', EMPLOYEE, NOW, 'AT');

    await service.forfeit('e1', {
      originYear: LAST,
      minutes: 3 * DAY,
      reason: 'checked',
    });

    expect(await openLots()).toEqual([[NOW, 10 * DAY]]);
    expect(await mine()).toBeNull();
    // Still HR's value: one click adds nothing.
    expect(await row()).toMatchObject({ status: 'MANUAL' });
    await carry();
    expect(stored()).toBe(0);
    await service.sendReminder('e1');
    expect(db.employeeLeaveReminder.rows[1]).toMatchObject({
      minutes: 10 * DAY,
    });

    await service.revertForfeiture(db.employeeLeaveForfeiture.rows[0].id);
    expect(await openLots()).toEqual([
      [LAST, 3 * DAY],
      [NOW, 10 * DAY],
    ]);
    expect(await mine()).not.toBeNull();
  });

  it('keeps a strike and a reminder of last year after 1 January', async () => {
    const { db, service, carry, row } = setup();
    await carry();
    db.employeeLeaveForfeiture.rows.push({
      id: 'f1',
      ...balance(LAST, 0),
      origin_year: NOW - 3,
      minutes: DAY,
      reason: 'checked',
      reverted_at: null,
    });
    const reminder = {
      tenant_id: 't1',
      employee_id: 'e1',
      year: LAST,
      minutes: DAY,
      expires_on: new Date(Date.UTC(NOW, 2, 31)),
      sent_at: new Date(Date.UTC(LAST, 10, 1)),
    };
    db.employeeLeaveReminder.rows.push(reminder);

    expect(await row()).toMatchObject({
      forfeitures: [expect.objectContaining({ id: 'f1', minutes: DAY })],
      lastReminderAt: reminder.sent_at,
    });
    const mine = () => loadOpenReminder(db as never, 't1', EMPLOYEE, NOW, 'DE');
    expect(await mine()).toMatchObject({ year: LAST });
    // Once the reminded leave is used up, the employee no longer sees it.
    db.employeeLeaveBalance.rows.find(
      (e) => e.year === NOW,
    )!.carryover_minutes = 0;
    expect(await mine()).toBeNull();

    // Undoing changes last year's rest, so the carry-over is outdated.
    await service.revertForfeiture('f1');
    expect(await row()).toMatchObject({ status: 'OUTDATED' });
  });
});
