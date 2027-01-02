import { describe, expect, it, vi } from 'vitest';
import { NotificationEventType } from '@prisma/client';
import { resolvePushRecipients } from './push-recipients.js';
import { memberRow } from '../permissions/member-row.spec.support.js';

function setup(options: {
  optedIn?: string[];
  /** Opted-in rows that are not a personal choice (the built-in mechanic seed). */
  inherited?: string[];
  roleDefaultRows?: Array<{ role: string; enabled_events: string[] }>;
  employees?: Array<string | null>;
  members?: string[];
  roleDefaults?: string[];
  customized?: string[];
}) {
  const tx = {
    pushPreference: {
      findMany: vi
        .fn()
        .mockResolvedValueOnce([
          ...(options.optedIn ?? []).map((user_id) => ({
            user_id,
            customized: true,
          })),
          ...(options.inherited ?? []).map((user_id) => ({
            user_id,
            customized: false,
          })),
        ])
        .mockResolvedValue(
          (options.customized ?? []).map((user_id) => ({ user_id })),
        ),
    },
    pushRoleDefault: {
      findMany: vi.fn().mockResolvedValue([
        ...(options.roleDefaults ?? []).map((role) => ({
          role,
          enabled_events: ['CUSTOMER_ESTIMATE_DECIDED'],
        })),
        ...(options.roleDefaultRows ?? []),
      ]),
    },
    employee: {
      findMany: vi
        .fn()
        .mockResolvedValue(
          (options.employees ?? []).map((user_id) => ({ user_id })),
        ),
    },
    siteMembership: {
      findMany: vi
        .fn()
        .mockResolvedValue(
          (options.members ?? []).map((user_id) => ({ user_id })),
        ),
    },
  };
  return tx;
}

const query = {
  tenantId: 'tenant-1',
  siteId: 'site-1',
  eventType: NotificationEventType.CUSTOMER_ESTIMATE_DECIDED,
};

describe('resolvePushRecipients', () => {
  it('stops at the first query when nobody switched the event on', async () => {
    const tx = setup({});

    await expect(resolvePushRecipients(tx as never, query)).resolves.toEqual(
      [],
    );

    expect(tx.pushPreference.findMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        enabled_events: {
          has: NotificationEventType.CUSTOMER_ESTIMATE_DECIDED,
        },
      },
      select: { user_id: true, customized: true },
    });
    expect(tx.employee.findMany).not.toHaveBeenCalled();
    expect(tx.siteMembership.findMany).not.toHaveBeenCalled();
  });

  it('takes advisors by role default, but not people who chose themselves (AUT-2214)', async () => {
    const tx = setup({
      roleDefaults: ['SERVICE_ADVISOR'],
      customized: ['u-off'],
      employees: ['u-new'],
      members: ['u-new'],
    });

    await expect(resolvePushRecipients(tx as never, query)).resolves.toEqual([
      'u-new',
    ]);

    expect(tx.pushPreference.findMany).toHaveBeenLastCalledWith({
      where: { tenant_id: 'tenant-1', customized: true },
      select: { user_id: true },
    });
    expect(tx.employee.findMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        OR: expect.arrayContaining([
          {
            role: { in: ['SERVICE_ADVISOR'] },
            user_id: { notIn: ['u-off'] },
            OR: [{ role: { in: ['SERVICE_ADVISOR'] } }, { id: { in: [] } }],
          },
        ]),
      }),
      select: { id: true, user_id: true, role: true },
    });
  });

  it('lets a role default without the event override a stored non-personal row, such as the mechanic seed (AUT-2214)', async () => {
    const tx = setup({
      inherited: ['u-mech'],
      roleDefaultRows: [{ role: 'MECHANIC', enabled_events: [] }],
    });

    await expect(
      resolvePushRecipients(tx as never, {
        ...query,
        extraEmployeeIds: ['mechanic-1'],
      }),
    ).resolves.toEqual([]);

    expect(tx.employee.findMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        OR: expect.arrayContaining([
          {
            user_id: { in: ['u-mech'] },
            role: { notIn: ['MECHANIC'] },
            OR: [
              { role: { in: ['SERVICE_ADVISOR'] } },
              { id: { in: ['mechanic-1'] } },
            ],
          },
        ]),
      }),
      select: { id: true, user_id: true, role: true },
    });
  });

  it('takes the active advisors and the extra employees among those who opted in', async () => {
    const tx = setup({
      optedIn: ['u1', 'u2'],
      employees: ['u1', 'u2'],
      members: ['u1', 'u2'],
    });

    await resolvePushRecipients(tx as never, {
      ...query,
      extraEmployeeIds: ['mechanic-1'],
    });

    expect(tx.employee.findMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        OR: expect.arrayContaining([
          {
            user_id: { in: ['u1', 'u2'] },
            OR: [
              { role: { in: ['SERVICE_ADVISOR'] } },
              { id: { in: ['mechanic-1'] } },
            ],
          },
        ]),
      }),
      select: { id: true, user_id: true, role: true },
    });
  });

  it('also takes the parts clerks for a part request', async () => {
    const tx = setup({
      optedIn: ['u1'],
      employees: ['u1'],
      members: ['u1'],
    });

    await resolvePushRecipients(tx as never, {
      ...query,
      eventType: NotificationEventType.WORKSHOP_PART_REQUESTED,
    });

    expect(tx.employee.findMany).toHaveBeenCalledWith({
      where: expect.objectContaining({
        OR: expect.arrayContaining([
          {
            user_id: { in: ['u1'] },
            OR: [
              { role: { in: ['SERVICE_ADVISOR', 'PARTS_CLERK'] } },
              { id: { in: [] } },
            ],
          },
        ]),
      }),
      select: { id: true, user_id: true, role: true },
    });
  });

  it('keeps only active members of the tenant and of the site of the order, without duplicates', async () => {
    const tx = setup({
      optedIn: ['u1', 'u2', 'u3'],
      employees: ['u1', 'u2', 'u3', null],
      members: ['u1', 'u1', 'u3'],
    });

    await expect(resolvePushRecipients(tx as never, query)).resolves.toEqual([
      'u1',
      'u3',
    ]);

    expect(tx.siteMembership.findMany).toHaveBeenCalledWith({
      where: {
        tenant_id: 'tenant-1',
        site_id: 'site-1',
        is_active: true,
        user_id: { in: ['u1', 'u2', 'u3'] },
        tenantMember: { is_active: true },
      },
      select: { user_id: true },
    });
  });

  it('does not look at memberships when no opted-in user is an employee', async () => {
    const tx = setup({ optedIn: ['u1'], employees: [null] });

    await expect(resolvePushRecipients(tx as never, query)).resolves.toEqual(
      [],
    );
    expect(tx.siteMembership.findMany).not.toHaveBeenCalled();
  });

  it.each([
    [NotificationEventType.STOCK_TRANSFER_CANCELLED, 'PARTS_CLERK'],
    [NotificationEventType.STOCK_TRANSFER_DISCREPANCY, 'PARTS_CLERK'],
    [NotificationEventType.STOCK_TRANSFER_RECEIVED, 'SERVICE_ADVISOR'],
  ])(
    'addresses %s to the role %s at the given site',
    async (eventType, role) => {
      const tx = setup({
        optedIn: ['u-1'],
        employees: ['u-1'],
        members: ['u-1'],
      });

      await expect(
        resolvePushRecipients(tx as never, { ...query, eventType }),
      ).resolves.toEqual(['u-1']);

      expect(JSON.stringify(tx.employee.findMany.mock.calls[0])).toContain(
        `{"role":{"in":["${role}"]}}`,
      );
      expect(tx.siteMembership.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-1',
            site_id: 'site-1',
          }),
        }),
      );
    },
  );
});

type Person = { id: string; role: string; away?: boolean; device?: boolean };

const OTHER: Person = { id: 'other', role: 'SERVICE_ADVISOR' };
const MECHANIC: Person = { id: 'mechanic', role: 'MECHANIC' };
const CLERK: Person = { id: 'clerk', role: 'PARTS_CLERK' };

/** The people of one site around an order; the user of employee `x` is `u-x`. */
function orderTx(options: {
  advisor: Person | null;
  optedIn: Person[];
  roleDefaults?: string[];
}) {
  const { advisor, optedIn, roleDefaults = [] } = options;
  const people = [...(advisor ? [advisor] : []), OTHER, MECHANIC, CLERK];
  const userOf = (person: Person) => `u-${person.id}`;
  const byUser = (userIds: string[]) =>
    people.filter((person) => userIds.includes(userOf(person)));
  const has = (
    rule: { in?: string[]; notIn?: string[] } | undefined,
    value: string,
  ) => (rule?.in?.includes(value) ?? true) && !rule?.notIn?.includes(value);
  return {
    pushPreference: {
      findMany: vi.fn(async ({ where }) =>
        where.customized && roleDefaults.length === 0
          ? []
          : optedIn.map((person) => ({
              user_id: userOf(person),
              customized: true,
            })),
      ),
    },
    pushRoleDefault: {
      findMany: vi.fn(async () =>
        roleDefaults.map((role) => ({
          role,
          enabled_events: [NotificationEventType.CUSTOMER_ESTIMATE_DECIDED],
        })),
      ),
    },
    workshopOrder: {
      findFirst: vi.fn(async () => ({
        service_advisor_id: advisor?.id ?? null,
        site: { timezone: 'Europe/Vienna' },
      })),
    },
    employee: {
      findFirst: vi.fn(async ({ where }) => ({ user_id: `u-${where.id}` })),
      findMany: vi.fn(async ({ where }) =>
        where.OR
          ? people
              .filter((person) =>
                where.OR.some(
                  (rule: {
                    user_id?: { in?: string[]; notIn?: string[] };
                    role?: { in?: string[]; notIn?: string[] };
                    OR: [{ role: { in: string[] } }, { id: { in: string[] } }];
                  }) =>
                    has(rule.user_id, userOf(person)) &&
                    has(rule.role, person.role) &&
                    (rule.OR[0].role.in.includes(person.role) ||
                      rule.OR[1].id.in.includes(person.id)),
                ),
              )
              .map((person) => ({
                id: person.id,
                user_id: userOf(person),
                role: person.role,
              }))
          : byUser(where.user_id.in).map((person) => ({
              user_id: userOf(person),
              is_active: true,
              leaveRequests: person.away ? [{ id: 'leave-1' }] : [],
            })),
      ),
    },
    tenantMember: {
      findFirst: vi.fn(async ({ where }) =>
        memberRow('SALES', { id: `m-${where.user_id}` }),
      ),
      findMany: vi.fn(async ({ where }) =>
        where.id.in.map((id: string) =>
          memberRow('SALES', {
            id,
            user_id: id.slice('m-'.length),
            is_active: true,
            user: { firstName: null, lastName: null, email: id },
          }),
        ),
      ),
    },
    siteMembership: {
      findMany: vi.fn(async ({ where }) =>
        byUser(where.user_id.in).map((person) => ({
          user_id: userOf(person),
          site_id: 'site-1',
        })),
      ),
    },
    pushDevice: {
      findFirst: vi.fn(async ({ where }) => {
        const [person] = byUser([where.user_id]);
        return person && person.device !== false ? { id: 'device-1' } : null;
      }),
    },
  };
}

describe('resolvePushRecipients with a service advisor on the order (AUT-4906)', () => {
  const eva: Person = { id: 'eva', role: 'SERVICE_ADVISOR' };
  const resolve = (
    tx: ReturnType<typeof orderTx>,
    overrides: { eventType?: NotificationEventType } = {},
  ) =>
    resolvePushRecipients(tx as never, {
      ...query,
      workshopOrderId: 'order-1',
      extraEmployeeIds: ['mechanic'],
      ...overrides,
    });

  it('tells the advisor instead of the other advisors and keeps mechanic and clerks', async () => {
    const tx = orderTx({
      advisor: eva,
      optedIn: [eva, OTHER, MECHANIC, CLERK],
    });

    await expect(
      resolve(tx, { eventType: NotificationEventType.WORKSHOP_PART_REQUESTED }),
    ).resolves.toEqual(['u-eva', 'u-mechanic', 'u-clerk']);

    expect(tx.workshopOrder.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'order-1', tenant_id: 'tenant-1', site_id: 'site-1' },
      }),
    );
    expect(tx.pushDevice.findFirst).toHaveBeenCalledWith({
      where: { tenant_id: 'tenant-1', user_id: 'u-eva', revoked_at: null },
      select: { id: true },
    });
  });

  it('tells an advisor of another function who switched the event on', async () => {
    const manager: Person = { id: 'max', role: 'WORKSHOP_MANAGER' };
    const tx = orderTx({ advisor: manager, optedIn: [manager, OTHER] });

    await expect(resolve(tx)).resolves.toEqual(['u-max']);
  });

  it('keeps another advisor who is the assigned employee of the task', async () => {
    const tx = orderTx({ advisor: eva, optedIn: [eva, OTHER] });

    await expect(
      resolvePushRecipients(tx as never, {
        ...query,
        workshopOrderId: 'order-1',
        extraEmployeeIds: ['other'],
      }),
    ).resolves.toEqual(['u-eva', 'u-other']);
  });

  it('tells all advisors when the order has none', async () => {
    const tx = orderTx({ advisor: null, optedIn: [OTHER] });

    await expect(resolve(tx)).resolves.toEqual(['u-other']);
  });

  it('tells all advisors when the one of the order is on leave', async () => {
    const away = { ...eva, away: true };
    const tx = orderTx({ advisor: away, optedIn: [away, OTHER] });

    await expect(resolve(tx)).resolves.toEqual(['u-eva', 'u-other']);
  });

  it('tells the other advisors when the one of the order switched the event off', async () => {
    const tx = orderTx({ advisor: eva, optedIn: [OTHER] });

    await expect(resolve(tx)).resolves.toEqual(['u-other']);
  });

  it('tells all advisors when the event is on by role default but the advisor has no device', async () => {
    const withoutDevice = { ...eva, device: false };
    const tx = orderTx({
      advisor: withoutDevice,
      optedIn: [],
      roleDefaults: ['SERVICE_ADVISOR'],
    });

    await expect(resolve(tx)).resolves.toEqual(['u-eva', 'u-other']);
  });

  it('does not read the order for an event that goes to parts clerks only', async () => {
    const tx = orderTx({ advisor: eva, optedIn: [eva, CLERK] });

    await expect(
      resolve(tx, {
        eventType: NotificationEventType.STOCK_TRANSFER_CANCELLED,
      }),
    ).resolves.toEqual(['u-clerk']);
    expect(tx.workshopOrder.findFirst).not.toHaveBeenCalled();
  });
});
