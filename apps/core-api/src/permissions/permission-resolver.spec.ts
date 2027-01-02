import { TenantMemberRole } from '@prisma/client';
import type { PermissionId } from './permission-catalogue.js';
import { describe, expect, it, jest } from '@jest/globals';
import { MCP_TOOL_TABLE, OPERATION_TABLE } from './operation-table.js';
import type { LegacyRole, ProtectedOperation } from './operation-types.js';
import {
  PermissionResolver,
  isMcpToolAllowed,
  isMemberAllowed,
  isOperationAllowed,
  isRestrictedRealtimeAccess,
  legacyAccess,
  memberAccess,
} from './permission-resolver.js';
import {
  resolveShadowAccess,
  shadowStateOfLegacyRole,
  type ShadowState,
} from './shadow-roles.js';
import { memberRow } from './member-row.spec.support.js';
import { systemRoleDefinitions } from './system-roles.js';

const PRINCIPAL = { userId: 'firebase-uid-1', tenantId: 'tenant-1' };

function resolverFor(membership: object | null) {
  const findFirst = jest
    .fn<(args: object) => Promise<object | null>>()
    .mockResolvedValue(membership);
  const resolver = new PermissionResolver({
    tenantMember: { findFirst },
  } as never);
  return { resolver, findFirst };
}

describe('permission resolver', () => {
  // Scenario 3: the DEMO mask is applied after the permission union.
  it('denies a DEMO member a write outside the permitted demo writes, also if the permission is mapped to ADMIN', () => {
    const removeLocation = OPERATION_TABLE[
      'LocationController.remove'
    ] as ProtectedOperation;
    const request = { method: 'DELETE', path: '/api/inventory/locations/x' };

    // DEMO holds stock.location.manage through the permitted create/update writes.
    expect(legacyAccess('DEMO').permissions.has('stock.location.manage')).toBe(
      true,
    );
    expect(
      isOperationAllowed(removeLocation, legacyAccess('ADMIN'), request),
    ).toBe(true);
    expect(
      isOperationAllowed(removeLocation, legacyAccess('DEMO'), request),
    ).toBe(false);
  });

  // Request-local snapshot: one membership query per request, none shared across requests.
  it('queries the membership once per request however many permission checks follow', async () => {
    const { resolver, findFirst } = resolverFor(memberRow('SALES'));
    const user = { ...PRINCIPAL, email: '', role: 'SALES' };

    const accesses = await Promise.all(
      Array.from({ length: 25 }, () => resolver.resolveUser(user)),
    );

    expect(findFirst).toHaveBeenCalledTimes(1);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          is_active: true,
        }) as object,
      }),
    );
    expect(
      accesses.every(
        (access) =>
          access?.role === 'SALES' && access.permissions.has('customer.read'),
      ),
    ).toBe(true);

    await resolver.resolveUser({ ...user });
    expect(findFirst).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['no active membership in the tenant', null],
    [
      'an expired demo membership',
      memberRow('DEMO', {
        demo_access_expires_at: new Date(Date.now() - 1000),
      }),
    ],
  ])('resolves no access for %s', async (_label, membership) => {
    const { resolver } = resolverFor(membership);

    await expect(resolver.resolve({}, PRINCIPAL)).resolves.toBeNull();
  });

  // Fail closed: nothing grants a permission outside the catalogue, and an unknown MCP tool is never allowed.
  it.each([
    [
      'an unknown permission identifier',
      () =>
        isOperationAllowed(
          {
            ...(OPERATION_TABLE[
              'CustomerController.findAll'
            ] as ProtectedOperation),
            permissions: ['customer.reed' as never],
          },
          legacyAccess('OWNER'),
          { method: 'GET', path: '/api/customers' },
        ),
    ],
    [
      'an unknown MCP tool name',
      () => isMcpToolAllowed('drop_all_tables', legacyAccess('OWNER')),
    ],
    [
      'an MCP tool without a member',
      () => isMcpToolAllowed('search_customers', null),
    ],
  ])('denies %s', (_label, decide) => {
    expect(decide()).toBe(false);
  });

  const PROTECTED_ENTRIES = [
    ...Object.entries(OPERATION_TABLE),
    ...Object.entries(MCP_TOOL_TABLE),
  ].flatMap(([id, entry]) =>
    entry.kind === 'protected' ? [[id, entry] as const] : [],
  );

  // One permission, one legacy role set: otherwise the role->permission union widens the narrower operation.
  // DEMO is left out: it is a baseline whose requests the mask decides.
  it('maps every permission to exactly one legacy role set', () => {
    // AUT-3896: these admit either subject permission and their handler checks the subject's own one, so
    // accounting (estimate read, no consent read) passes them for an estimate without being listed.
    const perSubject = new Set([
      'SignatureRequestController.detail',
      'SignatureRequestController.signedDocument',
    ]);
    const sets = new Map<string, Set<string>>();
    for (const [id, entry] of PROTECTED_ENTRIES) {
      if (perSubject.has(id)) continue;
      const roles = entry.legacy
        .filter((role) => role !== 'DEMO')
        .sort()
        .join(',');
      for (const permission of entry.permissions) {
        sets.set(permission, (sets.get(permission) ?? new Set()).add(roles));
      }
    }

    expect(
      [...sets]
        .filter(([, roles]) => roles.size > 1)
        .map(
          ([permission, roles]) => `${permission}: ${[...roles].join(' | ')}`,
        ),
    ).toEqual([]);
  });

  // The permission model must reproduce the recorded role set of every protected operation, DEMO mask aside.
  it('grants each role exactly the protected operations whose recorded legacy role set lists it', () => {
    const roles: LegacyRole[] = ['OWNER', 'ADMIN', 'TECH', 'SALES'];
    const mismatches = PROTECTED_ENTRIES.flatMap(([id, entry]) =>
      roles
        .filter(
          (role) =>
            isOperationAllowed(entry, legacyAccess(role), {
              method: 'GET',
              path: '/api/x',
            }) !== entry.legacy.includes(role),
        )
        .map((role) => `${role} on ${id}`),
    );

    expect(mismatches).toEqual([]);
  });

  it('never admits a member session on an API-key route, whatever the role (AUT-2421)', () => {
    const route = OPERATION_TABLE['PublicCustomersController.list'];
    const request = { method: 'GET', path: '/public/v1/customers' };

    expect(route.kind).toBe('api_key');
    expect(isMemberAllowed(route, legacyAccess('OWNER'), request)).toBe(false);
    expect(isMemberAllowed(route, legacyAccess('ADMIN'), request)).toBe(false);
  });
});

describe('counter collective invoice (AUT-4526)', () => {
  const NEW_PERMISSIONS: PermissionId[] = [
    'customer.collective_billing.update',
    'invoice.collective.issue',
  ];
  const held = (role: LegacyRole, permissions: PermissionId[]) =>
    permissions.filter((id) => legacyAccess(role).permissions.has(id));

  it.each(['OWNER', 'ADMIN', 'ACCOUNTING'] as const)(
    '%s may change the setting and issue the collective invoice',
    (role) => {
      expect(held(role, NEW_PERMISSIONS)).toEqual(NEW_PERMISSIONS);
    },
  );

  it.each(['SALES', 'TECH', 'DEMO'] as const)('%s holds neither', (role) => {
    expect(held(role, NEW_PERMISSIONS)).toEqual([]);
  });

  it('gives accounting no general customer or invoice right', () => {
    expect(
      held('ACCOUNTING', [
        'customer.create',
        'customer.update',
        'invoice.issue',
      ]),
    ).toEqual([]);
  });

  it('is not reachable through an MCP tool', () => {
    const tools = Object.entries(MCP_TOOL_TABLE).filter(
      ([, entry]) =>
        entry.kind === 'protected' &&
        entry.permissions.some((id) => NEW_PERMISSIONS.includes(id)),
    );
    expect(tools.map(([name]) => name)).toEqual([]);
  });
});

describe('member payment grant (AUT-3326)', () => {
  const holds = (
    role: Parameters<typeof memberAccess>[0]['role'],
    can_collect_payment: boolean,
    permission: PermissionId,
  ) =>
    memberAccess({
      role,
      can_collect_payment,
      can_approve_dunning: false,
    }).permissions.has(permission);

  it('adds reading and recording a settlement to a sales member only when granted', () => {
    expect(holds('SALES', true, 'invoice.settlement.record')).toBe(true);
    expect(holds('SALES', true, 'invoice.settlement.read')).toBe(true);
    expect(holds('SALES', false, 'invoice.settlement.record')).toBe(false);
    expect(holds('SALES', false, 'invoice.settlement.read')).toBe(false);
  });

  it('never grants a reversal, transfer or reconciliation', () => {
    expect(holds('SALES', true, 'fiscal_receipt.cancel')).toBe(false);
    expect(holds('SALES', true, 'invoice.transfer.record')).toBe(false);
    expect(holds('SALES', true, 'invoice.transfer.reverse')).toBe(false);
    expect(holds('SALES', true, 'invoice.settlement.reconcile')).toBe(false);
  });

  it('ignores the grant on every other role', () => {
    expect(holds('TECH', true, 'invoice.settlement.record')).toBe(false);
    expect(holds('ACCOUNTING', true, 'invoice.settlement.record')).toBe(false);
    expect(holds('DEMO', true, 'invoice.settlement.record')).toBe(false);
  });

  it('leaves the shared role set untouched', () => {
    memberAccess({
      role: 'SALES',
      can_collect_payment: true,
      can_approve_dunning: false,
    });
    expect(
      legacyAccess('SALES').permissions.has('invoice.settlement.record'),
    ).toBe(false);
  });
});

describe('member dunning approval grant (AUT-1085)', () => {
  const holds = (
    role: Parameters<typeof memberAccess>[0]['role'],
    can_approve_dunning: boolean,
  ) =>
    memberAccess({
      role,
      can_collect_payment: false,
      can_approve_dunning,
    }).permissions.has('finance.dunning.approve');

  it('gives the approval only to an accounting member the business chose', () => {
    expect(holds('ACCOUNTING', false)).toBe(false);
    expect(holds('ACCOUNTING', true)).toBe(true);
    expect(holds('SALES', true)).toBe(false);
    expect(holds('TECH', true)).toBe(false);
  });
});

describe('shadow of the legacy roles (AUT-4916)', () => {
  const roles = Object.values(TenantMemberRole);
  const NO_GRANTS = { can_collect_payment: false, can_approve_dunning: false };

  /** Resolves a member whose shadow was written from the legacy role, the way the sync and the backfill write it. */
  async function shadowAccessOf(
    role: TenantMemberRole,
    grants = NO_GRANTS,
    employees: object[] = [],
  ) {
    const state = shadowStateOfLegacyRole(role);
    const shadow = await resolveShadowAccess(
      {
        tenantMember: {
          findFirst: () =>
            Promise.resolve({
              is_active: true,
              is_owner: state.isOwner,
              is_demo: state.isDemo,
              ...grants,
              user: { employees },
              roleAssignments: systemRoleDefinitions()
                .filter(({ key }) => state.roleKeys.includes(key))
                .map(({ key, permissions }) => ({
                  role: {
                    is_active: true,
                    system_key: key,
                    permission_ids: [...permissions],
                  },
                })),
            }),
        },
      } as never,
      'tenant-1',
      'member-1',
    );
    const flag = shadow!.isOwner ? 'OWNER' : shadow!.isDemo ? 'DEMO' : null;
    return {
      role: flag ?? (shadow!.roleKeys[0] as LegacyRole),
      permissions: shadow!.permissions,
    };
  }

  /** Legacy roles that lead to no flag and to no defined system role. */
  function unmappedRoles(values: readonly string[]): string[] {
    const defined = systemRoleDefinitions().map(({ key }) => key);
    return values.filter((value) => {
      const state = shadowStateOfLegacyRole(value as TenantMemberRole) as
        ShadowState | undefined;
      return !(
        state?.isOwner ||
        state?.isDemo ||
        state?.roleKeys.some((key) => defined.includes(key))
      );
    });
  }

  it('maps every legacy role to a flag or a system role, and reports one that is added without a mapping', () => {
    expect(unmappedRoles(roles)).toEqual([]);
    expect(unmappedRoles([...roles, 'NEW_ROLE'])).toEqual(['NEW_ROLE']);
  });

  it.each(roles)(
    'decides every operation and MCP tool for %s from the shadow as from the legacy role',
    async (role) => {
      const legacy = legacyAccess(role);
      const shadow = await shadowAccessOf(role);
      const request = { method: 'POST', path: '/api/sample' };
      const decisions = (access: typeof legacy) => ({
        operations: Object.entries(OPERATION_TABLE)
          .filter(([, operation]) =>
            isMemberAllowed(operation, access, request),
          )
          .map(([id]) => id),
        tools: Object.keys(MCP_TOOL_TABLE).filter((tool) =>
          isMcpToolAllowed(tool, access),
        ),
      });

      expect([...shadow.permissions].sort()).toEqual(
        [...legacy.permissions].sort(),
      );
      expect(shadow.role).toBe(legacy.role);
      expect(decisions(shadow)).toEqual(decisions(legacy));
    },
  );

  it.each(roles)(
    'keeps the personal grants of a %s member in the shadow',
    async (role) => {
      const grants = { can_collect_payment: true, can_approve_dunning: true };
      const shadow = await shadowAccessOf(role, grants, [{ id: 'employee-1' }]);

      expect([...shadow.permissions].sort()).toEqual(
        [
          ...memberAccess({ role, ...grants, is_parts_clerk: true })
            .permissions,
        ].sort(),
      );
    },
  );
});

describe('role assignments and flags as the only source (AUT-869)', () => {
  const resolve = async (membership: object) =>
    (await resolverFor(membership).resolver.resolve({}, PRINCIPAL))!;
  const removeLocation = OPERATION_TABLE[
    'LocationController.remove'
  ] as ProtectedOperation;
  const deletion = { method: 'DELETE', path: '/api/inventory/locations/x' };
  const decides = (access: Awaited<ReturnType<typeof resolve>>, id: string) =>
    isMemberAllowed(OPERATION_TABLE[id], access, {
      method: 'GET',
      path: '/api/x',
    });

  // Scenario 2
  it('applies the DEMO mask after the union of a DEMO flag and an ADMIN assignment', async () => {
    const access = await resolve(
      memberRow('DEMO', {
        roleAssignments: memberRow('ADMIN').roleAssignments,
      }),
    );

    expect(access.roles).toEqual(['DEMO', 'ADMIN']);
    expect(access.permissions.has('stock.location.manage')).toBe(true);
    expect(isOperationAllowed(removeLocation, access, deletion)).toBe(false);
    expect(isMcpToolAllowed('search_customers', access)).toBe(false);
  });

  // Scenario 3
  it('gives a member with two roles the union of both', async () => {
    const access = await resolve(
      memberRow('SALES', {
        roleAssignments: [
          ...memberRow('SALES').roleAssignments,
          ...memberRow('ACCOUNTING').roleAssignments,
        ],
      }),
    );

    expect([...access.permissions].sort()).toEqual(
      [
        ...new Set([
          ...legacyAccess('SALES').permissions,
          ...legacyAccess('ACCOUNTING').permissions,
        ]),
      ].sort(),
    );
    // One right of each role, which the other role does not hold.
    expect(access.permissions.has('customer.create')).toBe(true);
    expect(access.permissions.has('finance.closing.post')).toBe(true);
    // ACCOUNTING reaches no MCP tool, which does not take SALES' tools away.
    expect(isMcpToolAllowed('search_customers', access)).toBe(true);
  });

  // Scenario 4
  it('gives a member without any assignment no domain access, only the own-session and context routes', async () => {
    const access = await resolve(memberRow(null));

    expect(access).toMatchObject({ role: null, roles: [] });
    expect(access.permissions.size).toBe(0);
    const allowed = Object.keys(OPERATION_TABLE).filter((id) =>
      decides(access, id),
    );
    expect(allowed).toEqual(
      Object.entries(OPERATION_TABLE).flatMap(([id, operation]) =>
        operation.kind === 'session' && operation.withoutRole ? [id] : [],
      ),
    );
    expect(allowed).toContain('AuthController.getMe');
    expect(isRestrictedRealtimeAccess(access)).toBe(true);
  });

  // Scenario 5
  it('ignores the legacy column: changing only it changes no authorization', async () => {
    const before = await resolve(memberRow('TECH'));
    const { resolver, findFirst } = resolverFor(
      memberRow('TECH', { role: 'OWNER' }),
    );
    const after = (await resolver.resolve({}, PRINCIPAL))!;

    expect(after).toEqual(before);
    const [query] = findFirst.mock.calls[0] as [{ select: object }];
    expect(query.select).not.toHaveProperty('role');
  });

  it('requires an active tenant when resolving access and recipients (S28)', async () => {
    const { resolver, findFirst } = resolverFor(null);
    await expect(resolver.resolve({}, PRINCIPAL)).resolves.toBeNull();
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          is_active: true,
          tenant: { is_active: true },
        }) as object,
      }),
    );

    const findMany = jest
      .fn<(args: object) => Promise<object[]>>()
      .mockResolvedValue([]);
    const recipientsResolver = new PermissionResolver({
      tenantMember: { findMany },
    } as never);
    await expect(
      recipientsResolver.resolveRecipients(
        'tenant-1',
        ['firebase-uid-1'],
        'invoice.read.all_sites',
      ),
    ).resolves.toEqual(new Set());
    expect(findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          is_active: true,
          tenant: { is_active: true },
        }) as object,
      }),
    );

    findFirst.mockClear();
    findFirst.mockResolvedValueOnce(null);
    await expect(
      resolver.resolveSiteAccess({
        ...PRINCIPAL,
        email: '',
        role: 'SALES',
      }),
    ).resolves.toEqual(new Map());
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          is_active: true,
          tenant: { is_active: true },
        }) as object,
      }),
    );
  });
});
