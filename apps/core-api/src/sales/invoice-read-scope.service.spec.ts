import { describe, expect, it } from 'vitest';
import { legacyAccessOfRole } from '../permissions/permission-resolver.js';
import { InvoiceReadScopeService } from './invoice-read-scope.service.js';

describe('InvoiceReadScopeService (AUT-2547)', () => {
  function scopeFor(role: string) {
    return new InvoiceReadScopeService(
      {
        getAuthenticatedUser: () => ({ userId: 'u1', role }),
        getTenantId: () => Promise.resolve('tenant-1'),
      } as never,
      {
        listAuthorizedSiteIds: () => Promise.resolve(['site-a']),
      } as never,
      { resolve: () => Promise.resolve(legacyAccessOfRole(role)) } as never,
    );
  }

  it.each([
    ['OWNER', {}],
    ['ADMIN', {}],
    ['ACCOUNTING', {}],
    ['SALES', { site_id: { in: ['site-a'] } }],
    ['TECH', { site_id: { in: ['site-a'] } }],
  ])('%s reads the site condition %j', async (role, expected) => {
    await expect(scopeFor(role).siteWhere()).resolves.toEqual(expected);
  });
});
