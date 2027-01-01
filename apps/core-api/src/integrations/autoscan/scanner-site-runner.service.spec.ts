import { describe, expect, it, jest } from '@jest/globals';
import { getExplicitSiteId } from '../../common/services/explicit-site.storage.js';
import { TenantContextService } from '../../common/services/tenant-context.service.js';
import { TenantContextStorage } from '../../common/services/tenant-context.storage.js';
import type { PrismaService } from '../../prisma/prisma.service.js';
import { ScannerError } from './scanner-errors.js';
import {
  createLogContext,
  type ScannerPrincipal,
} from './scanner-principal.js';
import { ScannerSiteRunner } from './scanner-site-runner.service.js';
import { memberRow } from '../../permissions/member-row.spec.support.js';

type Finder = jest.Mock<(args: unknown) => Promise<unknown>>;

function setup() {
  const mapping: Finder = jest.fn();
  const user: Finder = jest.fn();
  const membership: Finder = jest.fn();
  const prisma = {
    scannerStorageMapping: { findFirst: mapping },
    user: { findFirst: user },
    siteMembership: { findFirst: membership },
  } as unknown as PrismaService;
  const tenantContext = new TenantContextService();
  const principal: ScannerPrincipal = {
    integrationId: 'int-1',
    tenantId: 'tenant-1',
    enabledModules: [],
    anonymousReads: false,
    requestBudgetPerMinute: 120,
    startedAt: 0,
    log: createLogContext(),
  };
  const context = {
    installationRowId: 'inst-1',
    userLinkId: 'link-1',
    tenantUserId: 'user-1',
    access: null,
  };
  mapping.mockResolvedValue({
    site_id: 'site-b',
    warehouse_location_id: 'wh-1',
    receiving_bin_id: null,
  });
  user.mockResolvedValue({ firebaseUid: 'fb-1', email: 'u@example.com' });
  membership.mockResolvedValue({ tenantMember: memberRow('TECH') });
  return {
    runner: new ScannerSiteRunner(prisma, tenantContext),
    principal,
    context,
    mapping,
    membership,
  };
}

describe('ScannerSiteRunner', () => {
  it('runs in the mapped site as the linked user and logs the site', async () => {
    const { runner, principal, context } = setup();

    const seen = await TenantContextStorage.run(() =>
      runner.runInStorageSite(
        principal,
        context,
        ' SITE-B ',
        async (target) => ({
          target,
          explicit: getExplicitSiteId(),
          userId: TenantContextStorage.getUser()?.userId,
        }),
      ),
    );

    expect(seen).toEqual({
      target: {
        siteId: 'site-b',
        warehouseLocationId: 'wh-1',
        receivingBinId: null,
      },
      explicit: 'site-b',
      userId: 'fb-1',
    });
    expect(principal.log.siteId).toBe('site-b');
    expect(getExplicitSiteId()).toBeUndefined();
  });

  it.each([undefined, '', '   '])(
    'refuses the empty storage code %j without a lookup',
    async (code) => {
      const { runner, principal, context, mapping } = setup();
      const fn = jest.fn<() => Promise<void>>();

      await expect(
        runner.runInStorageSite(principal, context, code, fn),
      ).rejects.toMatchObject({ code: 'SCANNER_STORAGE_UNKNOWN' });
      expect(mapping).not.toHaveBeenCalled();
      expect(fn).not.toHaveBeenCalled();
    },
  );

  it('refuses an unmapped storage code', async () => {
    const { runner, principal, context, mapping } = setup();
    mapping.mockResolvedValue(null);
    const fn = jest.fn<() => Promise<void>>();

    const error = await runner
      .runInStorageSite(principal, context, 'NOPE', fn)
      .catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(ScannerError);
    expect(principal.log.reason).toBe('SCANNER_STORAGE_UNKNOWN');
    expect(fn).not.toHaveBeenCalled();
  });

  it('refuses a user without an active membership on the mapped site', async () => {
    const { runner, principal, context, membership } = setup();
    membership.mockResolvedValue(null);
    const fn = jest.fn<() => Promise<void>>();

    await expect(
      runner.runInStorageSite(principal, context, 'SITE-B', fn),
    ).rejects.toMatchObject({
      code: 'SCANNER_SITE_NOT_ALLOWED',
      soapStatusCode: 'A30906',
    });
    expect(fn).not.toHaveBeenCalled();
  });

  it('refuses an anonymous read context: no user, no site', async () => {
    const { runner, principal, context } = setup();

    await expect(
      runner.runInStorageSite(
        principal,
        { ...context, tenantUserId: null },
        'SITE-B',
        jest.fn<() => Promise<void>>(),
      ),
    ).rejects.toMatchObject({ code: 'SCANNER_USER_NOT_LINKED' });
  });
});
