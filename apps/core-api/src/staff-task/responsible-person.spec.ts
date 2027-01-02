import { describe, expect, it, vi } from 'vitest';
import {
  resolveResponsibleMember,
  resolveTaskAssignee,
} from './responsible-person.js';
import { memberRow } from '../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../permissions/operation-types.js';

const DAY = new Date('2027-02-10T00:00:00.000Z');

type Leave = { day_part: 'FULL' | 'MORNING' };

/** One advisor with a login, and a second member who sent or recorded something. */
function peopleDb(
  overrides: {
    userId?: string | null;
    employeeActive?: boolean;
    memberActive?: boolean;
    memberFound?: boolean;
    role?: string;
    siteIds?: string[];
    leave?: Leave;
  } = {},
) {
  const {
    userId = 'user-advisor',
    employeeActive = true,
    memberActive = true,
    memberFound = true,
    role = 'SALES',
    siteIds = ['site-1'],
    leave,
  } = overrides;
  const members = [
    memberRow(role as LegacyRole, {
      id: 'member-advisor',
      user_id: userId,
      is_active: memberActive,
    }),
    memberRow('SALES', {
      id: 'member-sender',
      user_id: 'user-sender',
      is_active: true,
    }),
  ];
  return {
    employee: {
      findFirst: vi.fn(async ({ where }) =>
        where.id === 'employee-advisor' && where.is_active === employeeActive
          ? { user_id: userId }
          : null,
      ),
      findMany: vi.fn(async ({ select }) => {
        const wanted = select.leaveRequests.where;
        const booked =
          leave?.day_part === wanted.day_part &&
          wanted.start_on.lte.getTime() === DAY.getTime();
        return [
          {
            user_id: userId,
            is_active: employeeActive,
            leaveRequests: booked ? [{ id: 'leave-1' }] : [],
          },
        ];
      }),
    },
    tenantMember: {
      findFirst: vi.fn(
        async ({ where }) =>
          members.find(
            (member) => member.user_id === where.user_id && member.is_active,
          ) ?? null,
      ),
      findMany: vi.fn(async ({ where }) =>
        memberFound
          ? members
              .filter((member) => where.id.in.includes(member.id))
              .map((member) => ({
                ...member,
                user: { firstName: 'Eva', lastName: 'Berger', email: 'e@b.at' },
              }))
          : [],
      ),
    },
    siteMembership: {
      findMany: vi.fn(async () =>
        siteIds.map((site_id) => ({ user_id: userId, site_id })),
      ),
    },
  };
}

const person = {
  tenantId: 'tenant-1',
  siteId: 'site-1',
  timeZone: 'Europe/Vienna',
  employeeId: 'employee-advisor',
  // Already the next day at the site.
  now: new Date('2027-02-09T23:30:00.000Z'),
};

const resolve = (db: ReturnType<typeof peopleDb>, input = {}) =>
  resolveResponsibleMember(db as never, { ...person, ...input });

describe('resolveResponsibleMember (AUT-4906)', () => {
  it('finds the login of a person who is there', async () => {
    await expect(resolve(peopleDb())).resolves.toEqual({
      memberId: 'member-advisor',
      userId: 'user-advisor',
      role: 'SALES',
    });
  });

  it('reads nothing when nobody is named', async () => {
    const db = peopleDb();

    await expect(resolve(db, { employeeId: null })).resolves.toBeNull();
    expect(db.employee.findFirst).not.toHaveBeenCalled();
  });

  it.each([
    ['has no login', { userId: null }],
    ['left as an employee', { employeeActive: false }],
    ['lost the membership', { memberActive: false }],
    ['has no access to the site', { siteIds: ['site-2'] }],
    [
      'is on leave for the whole day at the site',
      { leave: { day_part: 'FULL' as const } },
    ],
    ['has no known state', { memberFound: false }],
  ])('finds nobody when the person %s', async (_case, overrides) => {
    await expect(resolve(peopleDb(overrides))).resolves.toBeNull();
  });

  it('still counts on a person who is away for half a day', async () => {
    await expect(
      resolve(peopleDb({ leave: { day_part: 'MORNING' } })),
    ).resolves.toMatchObject({ memberId: 'member-advisor' });
  });
});

describe('resolveTaskAssignee (AUT-4906)', () => {
  const assignee = (
    db: ReturnType<typeof peopleDb>,
    fallbackUserId: string | null = 'user-sender',
  ) => resolveTaskAssignee(db as never, { ...person, fallbackUserId });

  it('gives the task to the responsible person first', async () => {
    await expect(assignee(peopleDb())).resolves.toEqual({
      memberId: 'member-advisor',
      userId: 'user-advisor',
    });
  });

  it('falls back to the other member for a role without tasks and for an absent person', async () => {
    const sender = { memberId: 'member-sender', userId: 'user-sender' };
    await expect(assignee(peopleDb({ role: 'TECH' }))).resolves.toEqual(sender);
    await expect(
      assignee(peopleDb({ leave: { day_part: 'FULL' } })),
    ).resolves.toEqual(sender);
  });

  it('names nobody when the fallback is missing too', async () => {
    const absent = peopleDb({ leave: { day_part: 'FULL' } });

    await expect(assignee(absent, null)).resolves.toBeNull();
    await expect(assignee(absent, 'user-gone')).resolves.toBeNull();
  });
});
