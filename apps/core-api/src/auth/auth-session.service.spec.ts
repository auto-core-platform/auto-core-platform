import { describe, expect, it, jest } from '@jest/globals';
import type { SystemPrismaService } from '../prisma/system-prisma.service.js';
import type { LandingDemoSignInGrantService } from '../landing-demo-access/landing-demo-sign-in-grant.service.js';
import { AuthSessionService } from './auth-session.service.js';

function asyncMock() {
  return jest.fn<(args: unknown) => Promise<unknown>>();
}

function createLandingDemoGrantMock(): LandingDemoSignInGrantService {
  return {
    assertDemoSignInGrantForSession: asyncMock().mockResolvedValue(undefined),
    userHasNonDemoActiveMembership: asyncMock().mockResolvedValue(false),
  } as unknown as LandingDemoSignInGrantService;
}

const ACTIVE_TENANT_ID = 'tenant-1';
const ACTIVE_SITE_ID = 'site-1';

describe('AuthSessionService effective capabilities', () => {
  function createSessionService(
    countryIso: string | null,
    activeSiteId: string | null = ACTIVE_SITE_ID,
    bankReconciliationEnabled = false,
    customFieldsEnabled = false,
    tyreSettings: Record<string, boolean> | null = null,
  ) {
    const user = {
      id: 'user-1',
      firebaseUid: 'firebase-user-1',
      email: 'user@example.com',
      active_tenant_id: ACTIVE_TENANT_ID,
      active_site_id: activeSiteId,
      locale: null,
      platformAdmin: null,
      memberships: [
        {
          tenant_id: ACTIVE_TENANT_ID,
          role: 'ADMIN',
          is_active: true,
          tenant: {
            id: ACTIVE_TENANT_ID,
            name: 'Tenant One',
            slug: 'tenant-one',
            is_active: true,
            default_locale: 'de',
            format_locale: 'de-AT',
          },
        },
      ],
    };
    const findMembership = asyncMock().mockResolvedValue(
      countryIso === null
        ? null
        : {
            site: { legal_entity: { country_iso: countryIso } },
          },
    );
    const service = new AuthSessionService(
      {
        user: { findFirst: asyncMock().mockResolvedValue(user) },
        siteMembership: { findFirst: findMembership },
        financeSettings: {
          findFirst: asyncMock().mockResolvedValue({
            bank_reconciliation_enabled: bankReconciliationEnabled,
          }),
        },
        tyreStorageSettings: {
          findFirst: asyncMock().mockResolvedValue(tyreSettings),
        },
        tenant: {
          findFirst: asyncMock().mockResolvedValue({
            custom_fields_enabled: customFieldsEnabled,
          }),
        },
      } as unknown as SystemPrismaService,
      createLandingDemoGrantMock(),
    );
    return { service, findMembership };
  }

  it.each([
    ['AT', true],
    ['DE', false],
  ])(
    'returns country capabilities for %s without changing format locale',
    async (countryIso, enabled) => {
      const { service } = createSessionService(countryIso);
      const session = await service.getSessionForClaims({
        sub: 'firebase-user-1',
        email: 'user@example.com',
      });
      expect(session).toMatchObject({
        formatLocale: 'de-AT',
        effectiveCapabilities: {
          nova: enabled,
          pickerl57a: enabled,
          kaufvertragAt: enabled,
          willhabenExport: enabled,
        },
      });
    },
  );

  it('scopes the country lookup to the active tenant, site and active memberships', async () => {
    const { service, findMembership } = createSessionService('AT');
    await service.getSessionForClaims({
      sub: 'firebase-user-1',
      email: 'user@example.com',
    });
    expect(findMembership).toHaveBeenCalledWith({
      where: {
        tenant_id: ACTIVE_TENANT_ID,
        user_id: 'user-1',
        site_id: ACTIVE_SITE_ID,
        is_active: true,
        tenantMember: { tenant_id: ACTIVE_TENANT_ID, is_active: true },
        site: {
          tenant_id: ACTIVE_TENANT_ID,
          id: ACTIVE_SITE_ID,
          is_active: true,
          legal_entity: { tenant_id: ACTIVE_TENANT_ID, is_active: true },
        },
      },
      select: {
        site: { select: { legal_entity: { select: { country_iso: true } } } },
      },
    });
  });

  it('returns null capabilities when no active site is selected', async () => {
    const { service, findMembership } = createSessionService('AT', null);
    const session = await service.getSessionForClaims({
      sub: 'firebase-user-1',
      email: 'user@example.com',
    });
    expect(session).toHaveProperty('effectiveCapabilities', null);
    expect(findMembership).not.toHaveBeenCalled();
  });

  it('returns null capabilities when the active site is not authorized', async () => {
    const { service } = createSessionService(null);
    const session = await service.getSessionForClaims({
      sub: 'firebase-user-1',
      email: 'user@example.com',
    });
    expect(session).toHaveProperty('effectiveCapabilities', null);
    expect(session).toHaveProperty('bankReconciliationEnabled', false);
  });

  it('exposes bankReconciliationEnabled true when enabled in financeSettings', async () => {
    const { service } = createSessionService('AT', null, true);
    const session = await service.getSessionForClaims({
      sub: 'firebase-user-1',
      email: 'user@example.com',
    });
    expect(session).toHaveProperty('bankReconciliationEnabled', true);
  });

  it('exposes only the enabled tyre flag from tyre storage settings', async () => {
    const { service } = createSessionService('AT', null, false, false, {
      tyre_qr_scan_enabled: true,
      tyre_prepare_list_enabled: false,
      tyre_storage_receipt_enabled: false,
    });
    const session = await service.getSessionForClaims({
      sub: 'firebase-user-1',
      email: 'user@example.com',
    });
    expect(session).toMatchObject({
      tyreQrScanEnabled: true,
      tyrePrepareListEnabled: false,
      tyreStorageReceiptEnabled: false,
    });
  });

  it('reads all tyre flags as false without a tyre settings row', async () => {
    const { service } = createSessionService('AT');
    const session = await service.getSessionForClaims({
      sub: 'firebase-user-1',
      email: 'user@example.com',
    });
    expect(session).toMatchObject({
      tyreQrScanEnabled: false,
      tyrePrepareListEnabled: false,
      tyreStorageReceiptEnabled: false,
    });
  });

  it('does not treat an unknown seller country as Austria', async () => {
    const { service } = createSessionService('FR');
    await expect(
      service.getSessionForClaims({
        sub: 'firebase-user-1',
        email: 'user@example.com',
      }),
    ).rejects.toThrow('Unsupported country: FR');
  });

  it('does not query capabilities when only resolving authentication', async () => {
    const { service, findMembership } = createSessionService('AT');
    await service.resolveTenantUser({
      sub: 'firebase-user-1',
      email: 'user@example.com',
    });
    expect(findMembership).not.toHaveBeenCalled();
  });
});

describe('AuthSessionService active-site session projection', () => {
  it('projects User.active_site_id into the authenticated tenant user', async () => {
    const findFirst = asyncMock().mockResolvedValue({
      id: 'user-1',
      firebaseUid: 'firebase-user-1',
      email: 'user@example.com',
      active_tenant_id: ACTIVE_TENANT_ID,
      active_site_id: ACTIVE_SITE_ID,
      platformAdmin: null,
      memberships: [
        {
          tenant_id: ACTIVE_TENANT_ID,
          role: 'ADMIN',
          is_active: true,
          tenant: {
            id: ACTIVE_TENANT_ID,
            name: 'Tenant One',
            slug: 'tenant-one',
            is_active: true,
          },
        },
      ],
    });
    const systemPrisma = {
      user: { findFirst },
      siteMembership: { findFirst: asyncMock().mockResolvedValue(null) },
    } as unknown as SystemPrismaService;

    const service = new AuthSessionService(
      systemPrisma,
      createLandingDemoGrantMock(),
    );
    const authenticatedUser = await service.resolveTenantUser({
      sub: 'firebase-user-1',
      email: 'user@example.com',
    });

    expect(authenticatedUser).toEqual(
      expect.objectContaining({
        tenantId: ACTIVE_TENANT_ID,
        activeSiteId: ACTIVE_SITE_ID,
      }),
    );
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        select: expect.objectContaining({ active_site_id: true }),
      }),
    );
  });
});

describe('AuthSessionService identity resolution and email verification', () => {
  const sampleUserRecord = {
    id: 'user-1',
    firebaseUid: 'legit-uid',
    email: 'user@example.com',
    active_tenant_id: ACTIVE_TENANT_ID,
    active_site_id: null,
    platformAdmin: null,
    memberships: [
      {
        tenant_id: ACTIVE_TENANT_ID,
        role: 'ADMIN' as const,
        is_active: true,
        tenant: {
          id: ACTIVE_TENANT_ID,
          name: 'Tenant One',
          slug: 'tenant-one',
          is_active: true,
        },
      },
    ],
  };

  it('resolves by firebaseUid first and does not fall back to email if UID matches', async () => {
    const findFirst = asyncMock().mockResolvedValue(sampleUserRecord);
    const systemPrisma = {
      user: { findFirst },
    } as unknown as SystemPrismaService;

    const service = new AuthSessionService(
      systemPrisma,
      createLandingDemoGrantMock(),
    );
    const result = await service.resolveTenantUser({
      sub: 'legit-uid',
      email: 'user@example.com',
      emailVerified: true,
    });

    expect(result).not.toBeNull();
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { firebaseUid: 'legit-uid' },
      }),
    );
  });

  it('rejects identity resolution when UID is unknown and email is unverified', async () => {
    const findFirst = asyncMock().mockResolvedValue(null);
    const systemPrisma = {
      user: { findFirst },
    } as unknown as SystemPrismaService;

    const service = new AuthSessionService(
      systemPrisma,
      createLandingDemoGrantMock(),
    );
    const result = await service.resolveTenantUser({
      sub: 'attacker-uid',
      email: 'user@example.com',
      emailVerified: false,
    });

    expect(result).toBeNull();
    // Must only have checked by UID, never by email when unverified
    expect(findFirst).toHaveBeenCalledTimes(1);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { firebaseUid: 'attacker-uid' },
      }),
    );
  });

  it('rejects identity resolution when email is verified but user row already has another UID', async () => {
    const findFirst = asyncMock()
      .mockResolvedValueOnce(null) // by UID
      .mockResolvedValueOnce(null); // by email with firebaseUid: null

    const systemPrisma = {
      user: { findFirst },
    } as unknown as SystemPrismaService;

    const service = new AuthSessionService(
      systemPrisma,
      createLandingDemoGrantMock(),
    );
    const result = await service.resolveTenantUser({
      sub: 'attacker-uid',
      email: 'user@example.com',
      emailVerified: true,
    });

    expect(result).toBeNull();
    expect(findFirst).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        where: { firebaseUid: 'attacker-uid' },
      }),
    );
    expect(findFirst).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        where: { email: 'user@example.com', firebaseUid: null },
      }),
    );
  });

  it('links user and succeeds when email is verified and user row has firebaseUid: null', async () => {
    const unboundUser = {
      ...sampleUserRecord,
      id: 'unbound-user-1',
      firebaseUid: null,
    };
    const findFirst = asyncMock()
      .mockResolvedValueOnce(null) // by UID
      .mockResolvedValueOnce(unboundUser); // by email with firebaseUid: null
    const update = asyncMock().mockResolvedValue({
      ...unboundUser,
      firebaseUid: 'new-uid',
    });

    const systemPrisma = {
      user: { findFirst, update },
    } as unknown as SystemPrismaService;

    const service = new AuthSessionService(
      systemPrisma,
      createLandingDemoGrantMock(),
    );
    const result = await service.resolveTenantUser({
      sub: 'new-uid',
      email: 'user@example.com',
      emailVerified: true,
    });

    expect(result).not.toBeNull();
    expect(update).toHaveBeenCalledWith({
      where: { id: 'unbound-user-1' },
      data: { firebaseUid: 'new-uid' },
    });
  });
});
