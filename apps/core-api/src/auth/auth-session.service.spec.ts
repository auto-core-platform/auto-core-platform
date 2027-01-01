import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import {
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { SystemPrismaService } from '../prisma/system-prisma.service.js';
import type { LandingDemoSignInGrantService } from '../landing-demo-access/landing-demo-sign-in-grant.service.js';
import { memberRow } from '../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../permissions/operation-types.js';
import type { AuthSessionService as AuthSessionServiceType } from './auth-session.service.js';

const getFirebaseAdminAuth = jest.fn<(...args: never[]) => unknown>();

jest.unstable_mockModule('./firebase-admin.js', () => ({
  getFirebaseAdminAuth: () => getFirebaseAdminAuth(),
}));

const { AuthSessionService } = await import('./auth-session.service.js');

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

function membership(
  tenantId: string,
  role: LegacyRole,
  overrides: { is_active?: boolean; tenantActive?: boolean } = {},
) {
  return memberRow(role, {
    tenant_id: tenantId,
    is_active: overrides.is_active ?? true,
    tenant: {
      id: tenantId,
      name: `Name ${tenantId}`,
      slug: tenantId,
      is_active: overrides.tenantActive ?? true,
      default_locale: 'de',
      format_locale: 'de-AT',
    },
  });
}

describe('AuthSessionService effective capabilities', () => {
  function createSessionService(
    countryIso: string | null,
    activeSiteId: string | null = ACTIVE_SITE_ID,
    bankReconciliationEnabled = false,
    customFieldsEnabled = false,
    tyreSettings: Record<string, boolean> | null = null,
    dunningEnabled?: boolean,
    collectiveBillingEnabled = false,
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
        memberRow('ADMIN', {
          tenant_id: ACTIVE_TENANT_ID,
          is_active: true,
          tenant: {
            id: ACTIVE_TENANT_ID,
            name: 'Tenant One',
            slug: 'tenant-one',
            is_active: true,
            default_locale: 'de',
            format_locale: 'de-AT',
          },
        }),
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
            dunning_enabled: dunningEnabled,
          }),
        },
        tenant: {
          findFirst: asyncMock().mockResolvedValue({
            custom_fields_enabled: customFieldsEnabled,
            tyreStorageSettings: tyreSettings,
            public_api_write_enabled: false,
            counter_collective_billing_enabled: collectiveBillingEnabled,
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
        companyCountryIso: countryIso,
        effectiveCapabilities: {
          nova: enabled,
          pickerl57a: enabled,
          // The Kaufvertrag has AT and DE wording (AUT-3587).
          kaufvertragAt: true,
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

  it('exposes dunningEnabled from financeSettings, off without a row value', async () => {
    const claims = { sub: 'firebase-user-1', email: 'user@example.com' };
    const off =
      await createSessionService('AT').service.getSessionForClaims(claims);
    expect(off).toHaveProperty('dunningEnabled', false);
    const on = await createSessionService(
      'AT',
      ACTIVE_SITE_ID,
      false,
      false,
      null,
      true,
    ).service.getSessionForClaims(claims);
    expect(on).toHaveProperty('dunningEnabled', true);
  });

  it.each([true, false])(
    'exposes counterCollectiveBillingEnabled %s from the tenant (AUT-4530)',
    async (enabled) => {
      const { service } = createSessionService(
        'AT',
        ACTIVE_SITE_ID,
        false,
        false,
        null,
        false,
        enabled,
      );
      const session = await service.getSessionForClaims({
        sub: 'firebase-user-1',
        email: 'user@example.com',
      });
      expect(session).toHaveProperty(
        'counterCollectiveBillingEnabled',
        enabled,
      );
    },
  );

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
        memberRow('ADMIN', {
          tenant_id: ACTIVE_TENANT_ID,
          is_active: true,
          tenant: {
            id: ACTIVE_TENANT_ID,
            name: 'Tenant One',
            slug: 'tenant-one',
            is_active: true,
          },
        }),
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
      memberRow('ADMIN', {
        tenant_id: ACTIVE_TENANT_ID,
        is_active: true,
        tenant: {
          id: ACTIVE_TENANT_ID,
          name: 'Tenant One',
          slug: 'tenant-one',
          is_active: true,
        },
      }),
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

describe('AuthSessionService tenant pinning for writes (AUT-3220)', () => {
  /** The user chose tenant-b, which is locked now: only tenant-a is left among the usable memberships. */
  function createLockedActiveTenantService(activeTenantId: string | null) {
    const findFirst = asyncMock().mockResolvedValue({
      id: 'user-1',
      firebaseUid: 'firebase-user-1',
      email: 'user@example.com',
      active_tenant_id: activeTenantId,
      active_site_id: null,
      platformAdmin: null,
      memberships: [membership('tenant-a', 'ADMIN')],
    });
    const update = asyncMock().mockResolvedValue({});
    const systemPrisma = {
      user: {
        findFirst,
        update,
        findUnique: asyncMock().mockResolvedValue(null),
      },
      siteMembership: {
        findFirst: asyncMock().mockResolvedValue(null),
        findMany: asyncMock().mockResolvedValue([]),
      },
    } as unknown as SystemPrismaService;
    return {
      update,
      service: new AuthSessionService(
        systemPrisma,
        createLandingDemoGrantMock(),
      ),
    };
  }
  const claims = { sub: 'firebase-user-1', email: 'user@example.com' };

  it('does not move a write to another tenant when the chosen active tenant is locked', async () => {
    const { service, update } = createLockedActiveTenantService('tenant-b');
    await expect(
      service.resolveTenantUser(claims, { pinActiveTenant: true }),
    ).resolves.toBeNull();
    expect(update).not.toHaveBeenCalled();
  });

  it('still falls back for reads, so the session can recover', async () => {
    const { service } = createLockedActiveTenantService('tenant-b');
    const result = await service.resolveTenantUser(claims);
    expect(result?.tenantId).toBe('tenant-a');
  });

  it('still assigns a first tenant to a write when none was ever chosen', async () => {
    const { service } = createLockedActiveTenantService(null);
    const result = await service.resolveTenantUser(claims, {
      pinActiveTenant: true,
    });
    expect(result?.tenantId).toBe('tenant-a');
  });
});

describe('AuthSessionService.switchTenant', () => {
  const TENANT_A = 'tenant-a';
  const TENANT_B = 'tenant-b';
  const authUser = {
    userId: 'firebase-user-1',
    email: 'user@example.com',
  } as Parameters<AuthSessionServiceType['switchTenant']>[0];

  function setup(
    options: {
      activeTenantId?: string;
      memberships?: ReturnType<typeof membership>[];
    } = {},
  ) {
    const { activeTenantId = TENANT_A } = options;
    const user = {
      id: 'user-1',
      firebaseUid: 'firebase-user-1',
      email: 'user@example.com',
      active_tenant_id: activeTenantId,
      active_site_id: null,
      locale: null,
      platformAdmin: null,
      memberships: options.memberships ?? [
        membership(TENANT_A, 'ADMIN'),
        membership(TENANT_B, 'ADMIN'),
      ],
    };
    const update = asyncMock().mockResolvedValue({});
    const updateMany = asyncMock().mockResolvedValue({ count: 0 });
    const findUnique = asyncMock().mockResolvedValue(null);
    const systemPrisma = {
      user: {
        findFirst: asyncMock().mockResolvedValue(user),
        findUnique,
        update,
        updateMany,
      },
      siteMembership: {
        findFirst: asyncMock().mockResolvedValue(null),
        findMany: asyncMock().mockResolvedValue([]),
      },
      financeSettings: { findFirst: asyncMock().mockResolvedValue(null) },
      tenant: { findFirst: asyncMock().mockResolvedValue(null) },
    };
    const realtime = {
      emitSiteContextUpdated: jest.fn(),
      emitClaimsUpdated: jest.fn(),
    };
    const service = new AuthSessionService(
      systemPrisma as unknown as SystemPrismaService,
      createLandingDemoGrantMock(),
      realtime as never,
    );
    return { service, update, updateMany, realtime };
  }

  function mockFirebase(overrides: {
    getUser?: () => Promise<unknown>;
    setCustomUserClaims?: () => Promise<unknown>;
  }) {
    const auth = {
      getUser: jest.fn(
        overrides.getUser ?? (() => Promise.resolve({ customClaims: {} })),
      ),
      setCustomUserClaims: jest.fn<
        (uid: string, claims: unknown) => Promise<unknown>
      >(overrides.setCustomUserClaims ?? (() => Promise.resolve())),
    };
    getFirebaseAdminAuth.mockReturnValue(auth);
    return auth;
  }

  beforeEach(() => {
    getFirebaseAdminAuth.mockReset();
  });

  it('switches tenant, syncs claims and emits both events on success', async () => {
    const auth = mockFirebase({});
    const { service, update, realtime } = setup();
    const session = await service.switchTenant(authUser, TENANT_B);
    expect(session.activeTenant.id).toBe(TENANT_B);
    expect(auth.setCustomUserClaims).toHaveBeenCalledWith(
      'firebase-user-1',
      expect.objectContaining({ tenantId: TENANT_B, role: 'ADMIN' }),
    );
    expect(update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { active_tenant_id: TENANT_B, active_site_id: null },
    });
    expect(realtime.emitSiteContextUpdated).toHaveBeenCalledTimes(1);
    expect(realtime.emitClaimsUpdated).toHaveBeenCalledWith(
      'firebase-user-1',
      'tenant-b',
    );
  });

  it.each([
    [
      'getUser',
      {
        getUser: () => Promise.reject(new Error('firebase down: secret')),
      },
    ],
    [
      'setCustomUserClaims',
      {
        setCustomUserClaims: () => Promise.reject(new Error('quota exceeded')),
      },
    ],
  ])(
    'throws 503 and leaves DB and events untouched when %s fails',
    async (_name, overrides) => {
      mockFirebase(overrides);
      const { service, update, updateMany, realtime } = setup();
      const failure = service.switchTenant(authUser, TENANT_B);
      await expect(failure).rejects.toBeInstanceOf(ServiceUnavailableException);
      await expect(failure).rejects.toThrow(
        'Identity provider is unavailable.',
      );
      expect(update).not.toHaveBeenCalled();
      expect(updateMany).not.toHaveBeenCalled();
      expect(realtime.emitSiteContextUpdated).not.toHaveBeenCalled();
      expect(realtime.emitClaimsUpdated).not.toHaveBeenCalled();
    },
  );

  it('throws 403 for an unknown tenant without touching Firebase or DB', async () => {
    const auth = mockFirebase({});
    const { service, update, realtime } = setup();
    await expect(
      service.switchTenant(authUser, 'tenant-unknown'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(auth.getUser).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(realtime.emitClaimsUpdated).not.toHaveBeenCalled();
  });

  it('throws 403 for an inactive requested membership', async () => {
    const auth = mockFirebase({});
    const { service, update, updateMany, realtime } = setup({
      memberships: [
        membership(TENANT_A, 'ADMIN'),
        membership(TENANT_B, 'ADMIN', { is_active: false }),
      ],
    });
    await expect(
      service.switchTenant(authUser, TENANT_B),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(auth.getUser).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
    expect(realtime.emitSiteContextUpdated).not.toHaveBeenCalled();
    expect(realtime.emitClaimsUpdated).not.toHaveBeenCalled();
  });

  it('throws 403 when a demo-only user requests a non-demo tenant', async () => {
    const auth = mockFirebase({});
    const { service, update, updateMany, realtime } = setup({
      memberships: [membership(TENANT_A, 'DEMO'), membership(TENANT_B, 'DEMO')],
    });
    await expect(
      service.switchTenant(authUser, 'tenant-non-demo'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(auth.getUser).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
    expect(realtime.emitSiteContextUpdated).not.toHaveBeenCalled();
    expect(realtime.emitClaimsUpdated).not.toHaveBeenCalled();
  });

  it('does not write to the DB when the requested tenant is already active', async () => {
    const auth = mockFirebase({});
    const { service, update, updateMany, realtime } = setup({
      activeTenantId: TENANT_B,
    });
    const session = await service.switchTenant(authUser, TENANT_B);
    expect(session.activeTenant.id).toBe(TENANT_B);
    expect(update).not.toHaveBeenCalled();
    expect(updateMany).not.toHaveBeenCalled();
    expect(realtime.emitSiteContextUpdated).not.toHaveBeenCalled();
    expect(auth.setCustomUserClaims).toHaveBeenCalledTimes(1);
    expect(realtime.emitClaimsUpdated).toHaveBeenCalledTimes(1);
  });
});

describe('AuthSessionService noTenantSessionError (AUT-1505)', () => {
  function createService(inactiveMembership: { tenant_id: string } | null): {
    service: AuthSessionServiceType;
    findFirst: ReturnType<typeof asyncMock>;
  } {
    const findFirst = asyncMock().mockResolvedValue(inactiveMembership);
    const systemPrisma = {
      tenantMember: { findFirst },
    } as unknown as SystemPrismaService;
    return {
      service: new AuthSessionService(
        systemPrisma,
        createLandingDemoGrantMock(),
      ),
      findFirst,
    };
  }

  it('returns TENANT_INACTIVE when an active membership belongs to a deactivated tenant', async () => {
    const { service, findFirst } = createService({ tenant_id: 'tenant-off' });

    const error = await service.noTenantSessionError({
      sub: 'firebase-user-1',
      email: 'user@example.com',
    });

    expect(error.getStatus()).toBe(401);
    expect(error.getResponse()).toMatchObject({ code: 'TENANT_INACTIVE' });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          is_active: true,
          user: { firebaseUid: 'firebase-user-1' },
          tenant: { is_active: false },
        },
      }),
    );
  });

  it('keeps the generic 401 when the user has no membership in a deactivated tenant', async () => {
    const { service } = createService(null);

    const error = await service.noTenantSessionError({
      sub: 'firebase-user-1',
      email: 'user@example.com',
    });

    expect(error.getStatus()).toBe(401);
    expect(error.getResponse()).toMatchObject({
      message: 'No tenant membership found for authenticated user.',
    });
  });
});
