import { describe, expect, it, vi } from 'vitest';
import { ForbiddenException } from '@nestjs/common';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import { assertBankReconciliationRole } from './bank-access.js';
import { loadBankAccess } from './bank-matching.query.js';

function contextFor(role: string): TenantContextService {
  return {
    getAuthenticatedUser: () => ({ role, userId: 'firebase-1' }),
  } as unknown as TenantContextService;
}

describe('bank reconciliation role access (AUT-1328)', () => {
  it.each(['OWNER', 'ADMIN', 'ACCOUNTING'])('%s may reconcile', (role) => {
    expect(() => assertBankReconciliationRole(contextFor(role))).not.toThrow();
  });

  it.each(['SALES', 'TECH', 'DEMO'])('%s gets 403', (role) => {
    expect(() => assertBankReconciliationRole(contextFor(role))).toThrow(
      ForbiddenException,
    );
  });

  it('loadBankAccess looks up an ACCOUNTING member within the tenant and rejects other roles', async () => {
    const findFirst = vi
      .fn()
      .mockResolvedValueOnce({ user_id: 'user-1' })
      .mockResolvedValueOnce(null);
    const db = {
      tenantMember: { findFirst },
      siteMembership: { findMany: vi.fn().mockResolvedValue([]) },
      site: { findMany: vi.fn().mockResolvedValue([]) },
    };
    const context = contextFor('ACCOUNTING');
    await expect(
      loadBankAccess(db as never, context, 'tenant-1'),
    ).resolves.toEqual({
      tenantId: 'tenant-1',
      userId: 'user-1',
      siteIds: [],
      legalEntityIds: [],
    });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          AND: [
            {
              OR: [
                { is_owner: true },
                {
                  roleAssignments: {
                    some: {
                      site_id: null,
                      role: {
                        system_key: { in: ['ADMIN', 'ACCOUNTING'] },
                        is_active: true,
                      },
                    },
                  },
                },
              ],
            },
            { is_demo: false },
          ],
        }),
      }),
    );
    await expect(
      loadBankAccess(db as never, context, 'tenant-1'),
    ).rejects.toThrow(ForbiddenException);
  });
});
