import { NotificationEventType } from '@prisma/client';
import { resolvePushRecipients } from './push-recipients.js';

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
      findMany: jest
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
      findMany: jest.fn().mockResolvedValue([
        ...(options.roleDefaults ?? []).map((role) => ({
          role,
          enabled_events: ['CUSTOMER_ESTIMATE_DECIDED'],
        })),
        ...(options.roleDefaultRows ?? []),
      ]),
    },
    employee: {
      findMany: jest
        .fn()
        .mockResolvedValue(
          (options.employees ?? []).map((user_id) => ({ user_id })),
        ),
    },
    siteMembership: {
      findMany: jest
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
      select: { user_id: true },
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
      select: { user_id: true },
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
      select: { user_id: true },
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
      select: { user_id: true },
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
