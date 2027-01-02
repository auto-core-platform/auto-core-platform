import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { describe, expect, it, jest } from '@jest/globals';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { InvoicesController } from '../invoices/invoices.controller.js';
import { FinanceController } from '../finance/finance.controller.js';
import { WorkshopOrdersController } from '../workshop/workshop-orders.controller.js';
import { memberRow } from './member-row.spec.support.js';
import { loadSiteAccess, PermissionResolver } from './permission-resolver.js';
import { PermissionGuard } from './permission.guard.js';

type Handler = (...args: never[]) => unknown;

const assignment = (key: string, siteId: string | null) => ({
  site_id: siteId,
  role: {
    id: `role-${key}-${siteId}`,
    system_key: null,
    is_active: true,
    version: 1,
    permission_ids:
      key === 'manager'
        ? ['invoice.issue', 'workshop.order.create']
        : ['invoice.read'],
  },
});

/** Manager at site-a, adviser at site-b and at a site without membership; nothing without a site. */
function siteMember(
  sites: string[] = ['site-a', 'site-b'],
  extra: object = {},
) {
  return memberRow(null, {
    roleAssignments: [
      assignment('manager', 'site-a'),
      assignment('adviser', 'site-b'),
      assignment('manager', 'site-left'),
    ],
    user: {
      employees: [],
      siteMemberships: sites.map((site_id) => ({ site_id })),
    },
    ...extra,
  });
}

/** Answers the global read without site assignments, as the `site_id: null` filter does. */
function database(member: ReturnType<typeof siteMember>) {
  return {
    tenantMember: {
      findFirst: jest.fn(
        async (args: { select: { roleAssignments: { where?: unknown } } }) =>
          args.select.roleAssignments.where
            ? {
                ...member,
                roleAssignments: member.roleAssignments.filter(
                  (a) => !(a as { site_id?: string | null }).site_id,
                ),
              }
            : member,
      ),
    },
  } as never;
}

async function guardDecision(
  member: ReturnType<typeof siteMember>,
  controller: { prototype: object; name: string },
  method: string,
) {
  const guard = new PermissionGuard(new PermissionResolver(database(member)));
  const context = {
    getClass: () => controller,
    getHandler: () => (controller.prototype as Record<string, Handler>)[method],
    switchToHttp: () => ({
      getRequest: () => ({
        user: { userId: 'uid-1', tenantId: 'tenant-1', role: '' },
        method: 'PATCH',
        path: '/api/x',
      }),
    }),
  } as unknown as ExecutionContext;
  return TenantContextStorage.run(async () => {
    TenantContextStorage.setUser({
      userId: 'uid-1',
      email: '',
      tenantId: 'tenant-1',
      role: '',
    });
    const admitted = await guard.canActivate(context);
    return {
      admitted,
      permitted: ['site-a', 'site-b', 'site-left'].filter((id) =>
        TenantContextStorage.isSitePermitted(id),
      ),
      additional: TenantContextStorage.getMemberPermissions(),
    };
  });
}

describe('permission guard with site-bound assignments (AUT-4917)', () => {
  it('opens a listed operation for the sites whose assignments allow it', async () => {
    const decision = await guardDecision(
      siteMember(),
      InvoicesController,
      'updateDiscounts',
    );

    expect(decision.permitted).toEqual(['site-a']);
    // Checks inside the operation see only the assignments without a site.
    expect([...decision.additional!]).toEqual([]);
  });

  it('ignores an assignment at a site without membership', async () => {
    await expect(
      guardDecision(
        siteMember(['site-b']),
        InvoicesController,
        'updateDiscounts',
      ),
    ).rejects.toThrow(ForbiddenException);
  });

  it('refuses an operation that is not listed, although a site role holds its permission', async () => {
    await expect(
      guardDecision(siteMember(), InvoicesController, 'issue'),
    ).rejects.toThrow(ForbiddenException);
    await expect(
      guardDecision(siteMember(), FinanceController, 'updateSettings'),
    ).rejects.toThrow(ForbiddenException);
  });

  it('refuses the payer proposal, which reads master data without a site', async () => {
    await expect(
      guardDecision(siteMember(), WorkshopOrdersController, 'payerProposal'),
    ).rejects.toThrow(ForbiddenException);
  });

  it('does not narrow or read site assignments when the role without a site allows it', async () => {
    const decision = await guardDecision(
      memberRow('ADMIN'),
      InvoicesController,
      'updateDiscounts',
    );

    expect(decision.permitted).toEqual(['site-a', 'site-b', 'site-left']);
  });

  it('gives no site access to an expired or empty membership', async () => {
    const expired = siteMember(['site-a'], {
      demo_access_expires_at: new Date(Date.now() - 60_000),
    });

    await expect(
      loadSiteAccess(database(expired), {
        userId: 'uid-1',
        tenantId: 'tenant-1',
      }),
    ).resolves.toEqual(new Map());
  });
});
