import { describe, expect, it } from 'vitest';
import { LoanerClaimRule } from '@prisma/client';
import {
  loanerClaimDueOn,
  loanerClaimReminderOn,
  loanerClaimRule,
  loanerClaimTaskText,
  syncLoanerDamageClaim,
} from './loaner-claim.helpers.js';
import { memberRow } from '../permissions/member-row.spec.support.js';

const day = (value: Date) => value.toISOString().slice(0, 10);

describe('loaner damage claim deadline (AUT-3992)', () => {
  it.each([
    ['AT', null, LoanerClaimRule.AT_NOTIFY_30_DAYS],
    ['AT', 0, LoanerClaimRule.AT_NOTIFY_30_DAYS],
    ['AT', 3900, LoanerClaimRule.AT_COURT_1_YEAR],
    ['DE', null, LoanerClaimRule.DE_6_MONTHS],
    ['DE', 3900, LoanerClaimRule.DE_6_MONTHS],
  ] as const)('picks the rule for %s with rate %s', (country, rate, rule) => {
    expect(loanerClaimRule(country, rate)).toBe(rule);
  });

  it('counts 30 days, one year and six months from the return day', () => {
    expect(
      day(loanerClaimDueOn(LoanerClaimRule.AT_NOTIFY_30_DAYS, '2027-01-15')),
    ).toBe('2027-02-14');
    expect(
      day(loanerClaimDueOn(LoanerClaimRule.AT_COURT_1_YEAR, '2028-02-29')),
    ).toBe('2029-02-28');
    expect(
      day(loanerClaimDueOn(LoanerClaimRule.DE_6_MONTHS, '2027-08-31')),
    ).toBe('2028-02-29');
  });

  it('reminds a week before 30 days and a month before the long ones', () => {
    const due = new Date('2027-06-30T00:00:00.000Z');
    expect(
      day(loanerClaimReminderOn(LoanerClaimRule.AT_NOTIFY_30_DAYS, due)),
    ).toBe('2027-06-23');
    expect(day(loanerClaimReminderOn(LoanerClaimRule.DE_6_MONTHS, due))).toBe(
      '2027-05-31',
    );
  });

  it('writes the task in the tenant language', () => {
    const due = new Date('2027-02-14T00:00:00.000Z');
    expect(loanerClaimTaskText('de', 'AT_NOTIFY_30_DAYS', 'W-1', due)).toBe(
      'Schaden am Ersatzwagen W-1: dem Kunden schriftlich melden bis 14.02.2027',
    );
    expect(loanerClaimTaskText('en', 'AT_COURT_1_YEAR', 'W-1', due)).toBe(
      'Loaner damage W-1: file the claim in court by 2027-02-14',
    );
  });
});

/** A transaction over one booking and its tasks, as far as the claim sync reads and writes them. */
function fakeClaimTx(advisorId: string | null = null) {
  const booking: Record<string, unknown> = {
    customer_id: 'c1',
    workshop_order_id: advisorId && 'order-1',
    workshop_order: advisorId ? { service_advisor_id: advisorId } : null,
    returned_at: new Date('2027-03-20T10:00:00.000Z'),
    damage_notes_in: 'Kratzer',
    damage_claim_due_on: null,
    damage_claim_rule: null,
    damage_claim_task_id: null,
    agreed_daily_rate_cents: null,
    loaner_vehicle: {
      display_name: 'Pool',
      site_id: 's1',
      vehicle: { plate: 'W-1' },
      site: { timezone: 'Europe/Vienna', legal_entity: { country_iso: 'AT' } },
    },
  };
  const tasks: Record<string, unknown>[] = [];
  const people = ['advisor', 'actor'].map((name) =>
    memberRow('SALES', {
      id: `m-${name}`,
      user_id: `u-${name}`,
      is_active: true,
      user: { firstName: null, lastName: null, email: `${name}@example.at` },
    }),
  );
  const tx = {
    loanerBooking: {
      findFirstOrThrow: async () => ({ ...booking }),
      updateMany: async ({ data }: { data: object }) =>
        Object.assign(booking, data),
    },
    loanerVehicleDamage: { count: async () => 0 },
    tenant: { findFirst: async () => ({ default_locale: 'de' }) },
    tenantMember: {
      findFirst: async ({ where }: { where: { user_id: string } }) =>
        people.find((person) => person.user_id === where.user_id) ?? null,
      findMany: async () => people,
    },
    employee: {
      findFirst: async () => ({ user_id: 'u-advisor' }),
      findMany: async () => [
        { user_id: 'u-advisor', is_active: true, leaveRequests: [] },
      ],
    },
    siteMembership: {
      findMany: async () => [{ user_id: 'u-advisor', site_id: 's1' }],
    },
    staffTask: {
      create: async ({ data }: { data: object }) => {
        const task = { id: `t${tasks.length + 1}`, status: 'OPEN', ...data };
        tasks.push(task);
        return task;
      },
      updateMany: async (args: {
        where: { id: string; status?: string };
        data: object;
      }) => {
        const hit = tasks.filter(
          (task) =>
            task.id === args.where.id &&
            (!args.where.status || task.status === args.where.status),
        );
        hit.forEach((task) => Object.assign(task, args.data));
        return { count: hit.length };
      },
    },
  };
  const sync = (actorUserId: string | null = null) =>
    syncLoanerDamageClaim(tx as never, {
      tenantId: 't',
      bookingId: 'b1',
      actorUserId,
    });
  return { booking, tasks, sync };
}

describe('who gets the claim reminder (AUT-4906)', () => {
  it('goes to the service advisor of the order, else to whoever recorded the return', async () => {
    const withAdvisor = fakeClaimTx('e-advisor');
    await withAdvisor.sync('u-actor');
    expect(withAdvisor.tasks[0]).toMatchObject({
      assignee_member_id: 'm-advisor',
      workshop_order_id: 'order-1',
    });

    const withoutOrder = fakeClaimTx();
    await withoutOrder.sync('u-actor');
    expect(withoutOrder.tasks[0]).toMatchObject({
      assignee_member_id: 'm-actor',
    });
  });

  it.each([
    [
      'the advisor of an order someone else recorded',
      'e-advisor',
      'u-actor',
      ['m-advisor'],
    ],
    [
      'nobody when the advisor recorded the return',
      'e-advisor',
      'u-advisor',
      [],
    ],
    ['nobody when the task stays with who recorded it', null, 'u-actor', []],
  ])('gives the notice to %s', async (_who, advisorId, actor, unread) => {
    const claim = fakeClaimTx(advisorId);
    await claim.sync(actor);
    expect(claim.tasks[0]?.unread_member_ids).toEqual(unread);
  });
});

describe('claim reminder after a return correction (AUT-3992)', () => {
  it('moves the text and date of the task with an earlier return', async () => {
    const { booking, tasks, sync } = fakeClaimTx();
    await sync();
    booking.returned_at = new Date('2027-03-10T10:00:00.000Z');
    await sync();

    expect(tasks).toHaveLength(1);
    expect(tasks[0]?.text).toContain('09.04.2027');
    expect(day(tasks[0]?.due_on as Date)).toBe('2027-04-02');
  });

  it('closes the task when the damage is removed and reopens it when added again', async () => {
    const { booking, tasks, sync } = fakeClaimTx();
    await sync();
    booking.damage_notes_in = '';
    await sync();
    expect(booking.damage_claim_due_on).toBeNull();
    expect(tasks[0]?.status).toBe('DONE');

    booking.damage_notes_in = 'Kratzer';
    await sync();
    expect(tasks).toHaveLength(1);
    expect(tasks[0]).toMatchObject({ status: 'OPEN', completed_at: null });
  });
});
