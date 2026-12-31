import {
  afterEach,
  describe,
  expect,
  it,
  jest,
  beforeEach,
} from '@jest/globals';
import { Logger, ServiceUnavailableException } from '@nestjs/common';
import type { SystemPrismaService } from '../prisma/system-prisma.service.js';
import type { PublicRateLimitStore } from './public-rate-limit.store.js';
import type { TurnstileVerifier } from './turnstile.verifier.js';
import type { NotificationOutboxService } from '../notifications/notification-outbox.service.js';
import type { NotificationCloudTasksService } from '../notifications/notification-cloud-tasks.service.js';
import type { LandingDemoSignInGrantService } from './landing-demo-sign-in-grant.service.js';

const getUserByEmail = jest.fn<(email: string) => Promise<unknown>>();
const createUser = jest.fn<(props: unknown) => Promise<unknown>>();
const getUser = jest.fn<(uid: string) => Promise<unknown>>();
const setCustomUserClaims =
  jest.fn<(uid: string, claims: unknown) => Promise<void>>();
const generateSignInWithEmailLink =
  jest.fn<(email: string, settings: unknown) => Promise<string>>();
const updateUser = jest.fn<(uid: string, props: unknown) => Promise<unknown>>();
const getAccessToken = jest.fn<() => Promise<{ access_token: string }>>();
const getFirebaseAdminAuth = jest.fn(() => ({
  getUserByEmail,
  createUser,
  getUser,
  updateUser,
  setCustomUserClaims,
  generateSignInWithEmailLink,
}));
const getFirebaseAdminApp = jest.fn(() => ({
  options: {
    projectId: 'test-firebase-project',
    credential: { getAccessToken },
  },
}));

jest.unstable_mockModule('../auth/firebase-admin.js', () => ({
  getFirebaseAdminAuth: () => getFirebaseAdminAuth(),
  getFirebaseAdminApp: () => getFirebaseAdminApp(),
}));

const { LandingDemoAccessService, LANDING_DEMO_RESPONSE_DEADLINE_MS } =
  await import('./landing-demo-access.service.js');

describe('LandingDemoAccessService account isolation', () => {
  const createAccessRequest =
    jest.fn<(...args: unknown[]) => Promise<unknown>>();
  const tenantFindFirst = jest.fn<(...args: unknown[]) => Promise<unknown>>();
  const userFindFirst = jest.fn<(...args: unknown[]) => Promise<unknown>>();
  const userCreate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
  const userUpdate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
  const siteFindFirst = jest.fn<(...args: unknown[]) => Promise<unknown>>();
  const grantUpdateMany = jest.fn<(...args: unknown[]) => Promise<unknown>>();
  const grantCreate = jest.fn<(...args: unknown[]) => Promise<unknown>>();
  const tenantMemberUpsert =
    jest.fn<(...args: unknown[]) => Promise<unknown>>();
  const siteMembershipUpsert =
    jest.fn<(...args: unknown[]) => Promise<unknown>>();
  const scopeEpochUpsert = jest.fn<(...args: unknown[]) => Promise<unknown>>();
  const transaction =
    jest.fn<(callback: (tx: unknown) => unknown) => Promise<unknown>>();

  const demoGrants = {
    userHasNonDemoActiveMembership: jest.fn(),
    userHasProtectedAccountRows: jest.fn(),
    wasDisabledByDemoCleanup: jest.fn(),
    assertDemoSignInGrantForSession: jest.fn(),
  } as unknown as LandingDemoSignInGrantService;

  const rateLimits = {
    consume: jest
      .fn<PublicRateLimitStore['consume']>()
      .mockResolvedValue({ allowed: true, retryAfterSeconds: 0 }),
  } as unknown as PublicRateLimitStore;

  const turnstile = {
    verify: jest.fn<TurnstileVerifier['verify']>().mockResolvedValue(true),
  } as unknown as TurnstileVerifier;

  const outbox = {
    enqueueInTx: jest.fn(),
  } as unknown as NotificationOutboxService;

  const notificationWakeUps = {
    enqueueWakeUp: jest
      .fn<NotificationCloudTasksService['enqueueWakeUp']>()
      .mockResolvedValue(undefined),
  } as unknown as NotificationCloudTasksService;

  let service: InstanceType<typeof LandingDemoAccessService>;
  let systemPrisma: SystemPrismaService;

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    getUserByEmail.mockRejectedValue(new Error('not found'));
    createUser.mockResolvedValue({ uid: 'fb-uid-1', disabled: false });
    getUser.mockResolvedValue({ uid: 'fb-uid-1', customClaims: {} });
    setCustomUserClaims.mockResolvedValue(undefined);
    generateSignInWithEmailLink.mockResolvedValue('https://app.example/finish');
    getAccessToken.mockResolvedValue({ access_token: 'test-token' });

    process.env.LANDING_DEMO_ACCESS_ENABLED = 'true';
    process.env.LANDING_DEMO_SIGN_IN_CONTINUE_URL = 'https://app.example/login';
    process.env.LANDING_DEMO_OPERATOR_EMAIL = 'ops@example.com';
    process.env.LANDING_DEMO_TENANT_SLUG = 'selbstservice-demo';

    tenantFindFirst.mockResolvedValue({
      id: 'tenant-demo',
      name: 'Demo',
      default_locale: 'de',
    });
    userFindFirst.mockResolvedValue(null);
    userCreate.mockResolvedValue({
      id: 'user-demo-1',
      email: 'maria@example.com',
      firebaseUid: 'fb-uid-1',
    });
    siteFindFirst.mockResolvedValue(null);
    grantUpdateMany.mockResolvedValue({ count: 0 });
    grantCreate.mockResolvedValue({ id: 'grant-1' });
    tenantMemberUpsert.mockResolvedValue({});
    siteMembershipUpsert.mockResolvedValue({});
    scopeEpochUpsert.mockResolvedValue({});
    createAccessRequest.mockResolvedValue({
      id: 'req-1',
      name: 'Maria',
      betrieb: 'Werkstatt',
      email: 'maria@example.com',
      telefon: null,
      nachricht: null,
    });
    transaction.mockImplementation(async (callback: (tx: unknown) => unknown) =>
      callback({
        $executeRaw: jest.fn<(...args: unknown[]) => Promise<unknown>>(),
        landingDemoSignInGrant: {
          updateMany: grantUpdateMany,
          create: grantCreate,
        },
        tenantMember: {
          findFirst: jest
            .fn<(...args: unknown[]) => Promise<unknown>>()
            .mockResolvedValue(null),
          findUnique: jest
            .fn<(...args: unknown[]) => Promise<unknown>>()
            .mockResolvedValue(null),
          upsert: tenantMemberUpsert,
          updateMany: jest
            .fn<(...args: unknown[]) => Promise<unknown>>()
            .mockResolvedValue({ count: 1 }),
        },
        siteMembership: { upsert: siteMembershipUpsert },
      }),
    );

    systemPrisma = {
      tenant: { findFirst: tenantFindFirst },
      user: {
        findFirst: userFindFirst,
        create: userCreate,
        update: userUpdate,
      },
      site: { findFirst: siteFindFirst },
      landingDemoAccessRequest: { create: createAccessRequest },
      landingDemoSignInGrant: { updateMany: grantUpdateMany },
      $transaction: transaction,
    } as unknown as SystemPrismaService;

    demoGrants.userHasNonDemoActiveMembership = jest
      .fn<LandingDemoSignInGrantService['userHasNonDemoActiveMembership']>()
      .mockResolvedValue(false);

    demoGrants.userHasProtectedAccountRows = jest
      .fn<LandingDemoSignInGrantService['userHasProtectedAccountRows']>()
      .mockResolvedValue(false);
    demoGrants.wasDisabledByDemoCleanup = jest
      .fn<LandingDemoSignInGrantService['wasDisabledByDemoCleanup']>()
      .mockResolvedValue(false);
    updateUser.mockResolvedValue({ uid: 'fb-uid-1', disabled: false });

    outbox.enqueueInTx = jest
      .fn<NotificationOutboxService['enqueueInTx']>()
      .mockResolvedValue({ blocked: false, created: true, id: 'o1' });

    service = new LandingDemoAccessService(
      systemPrisma,
      rateLimits,
      turnstile,
      outbox,
      notificationWakeUps,
      demoGrants,
    );
  });

  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });

  const demoBody = {
    name: 'Maria',
    betrieb: 'Werkstatt',
    email: 'maria@example.com',
    consent: true,
  };

  type SubmitBody = Parameters<typeof service.submit>[0];

  /** Runs submit on the fake clock and lets the fixed response deadline pass. */
  async function submitSettled(
    body: SubmitBody,
    ip: string | null = '127.0.0.1',
  ): Promise<{ ok: true }> {
    const pending = service.submit(body, { ip });
    pending.catch(() => undefined);
    await jest.advanceTimersByTimeAsync(LANDING_DEMO_RESPONSE_DEADLINE_MS);
    return pending;
  }

  function mockExistingFirebaseAccount(disabled: boolean): void {
    getUserByEmail.mockResolvedValue({
      uid: 'fb-uid-1',
      email: 'maria@example.com',
      disabled,
      customClaims: { platformRole: 'SUPER_ADMIN', tenantId: 'tenant-x' },
    });
    userFindFirst.mockResolvedValue({
      id: 'user-1',
      email: 'maria@example.com',
      firebaseUid: 'fb-uid-1',
    });
  }

  function expectNoProvisioning(): void {
    expect(updateUser).not.toHaveBeenCalled();
    expect(createUser).not.toHaveBeenCalled();
    expect(setCustomUserClaims).not.toHaveBeenCalled();
    expect(generateSignInWithEmailLink).not.toHaveBeenCalled();
    expect(userUpdate).not.toHaveBeenCalled();
    expect(tenantMemberUpsert).not.toHaveBeenCalled();
    expect(grantCreate).not.toHaveBeenCalled();
  }

  describe('in production (S14)', () => {
    const environment = { ...process.env };

    afterEach(() => {
      for (const key of [
        'NODE_ENV',
        'LANDING_DEMO_TURNSTILE_ENABLED',
        'LANDING_DEMO_TURNSTILE_SECRET',
      ]) {
        if (environment[key] === undefined) delete process.env[key];
        else process.env[key] = environment[key];
      }
    });

    it.each([
      ['the captcha switched off', 'false', 'secret'],
      ['no captcha secret', 'true', ''],
    ])('answers 503 with %s', async (_case, enabled, secret) => {
      process.env.NODE_ENV = 'production';
      process.env.LANDING_DEMO_TURNSTILE_ENABLED = enabled;
      process.env.LANDING_DEMO_TURNSTILE_SECRET = secret;
      service = new LandingDemoAccessService(
        systemPrisma,
        rateLimits,
        turnstile,
        outbox,
        notificationWakeUps,
        demoGrants,
      );

      await expect(submitSettled(demoBody)).rejects.toThrow(
        ServiceUnavailableException,
      );
      expect(turnstile.verify).not.toHaveBeenCalled();
      expectNoProvisioning();
    });
  });

  // AUT-2740 scenarios 1 and 2
  it.each([
    {
      name: 'keeps a manually disabled account disabled and sends no link',
      disabled: true,
      protectedRows: false,
      cleanupMarker: false,
      linkedUser: true,
    },
    {
      name: 'leaves claims and active tenant of a platform admin without tenant untouched',
      disabled: false,
      protectedRows: true,
      cleanupMarker: false,
      linkedUser: true,
    },
    {
      name: 'skips a disabled platform admin even if the cleanup marker is set',
      disabled: true,
      protectedRows: true,
      cleanupMarker: true,
      linkedUser: true,
    },
    {
      name: 'skips a disabled Firebase account without a linked user record',
      disabled: true,
      protectedRows: false,
      cleanupMarker: false,
      linkedUser: false,
    },
  ])('$name', async (scenario) => {
    mockExistingFirebaseAccount(scenario.disabled);
    if (!scenario.linkedUser) {
      userFindFirst.mockResolvedValue(null);
    }
    demoGrants.userHasProtectedAccountRows = jest
      .fn<LandingDemoSignInGrantService['userHasProtectedAccountRows']>()
      .mockResolvedValue(scenario.protectedRows);
    demoGrants.wasDisabledByDemoCleanup = jest
      .fn<LandingDemoSignInGrantService['wasDisabledByDemoCleanup']>()
      .mockResolvedValue(scenario.cleanupMarker);

    await expect(submitSettled(demoBody)).resolves.toEqual({ ok: true });

    expectNoProvisioning();
    expect(transaction).toHaveBeenCalledTimes(1);
  });

  // AUT-2740 scenario 3
  it('re-enables a demo account that the demo cleanup disabled', async () => {
    mockExistingFirebaseAccount(true);
    demoGrants.wasDisabledByDemoCleanup = jest
      .fn<LandingDemoSignInGrantService['wasDisabledByDemoCleanup']>()
      .mockResolvedValue(true);

    await expect(submitSettled(demoBody)).resolves.toEqual({ ok: true });

    expect(updateUser).toHaveBeenCalledWith('fb-uid-1', { disabled: false });
    expect(tenantMemberUpsert).toHaveBeenCalledWith(
      expect.objectContaining({
        update: expect.objectContaining({ demo_cleanup_disabled_at: null }),
      }),
    );
    expect(grantCreate).toHaveBeenCalled();
  });

  it('answers skip and provision paths at the same fixed deadline', async () => {
    async function settleAtMs(): Promise<number> {
      let settledAt: number | undefined;
      const startedAt = Date.now();
      const pending = service.submit(demoBody, { ip: '127.0.0.1' }).then(() => {
        settledAt = Date.now() - startedAt;
      });
      await jest.advanceTimersByTimeAsync(
        LANDING_DEMO_RESPONSE_DEADLINE_MS - 1,
      );
      expect(settledAt).toBeUndefined();
      await jest.advanceTimersByTimeAsync(1);
      await pending;
      return settledAt ?? -1;
    }

    mockExistingFirebaseAccount(true);
    const skipPath = await settleAtMs();

    getUserByEmail.mockRejectedValue(new Error('not found'));
    userFindFirst.mockResolvedValue(null);
    const provisionPath = await settleAtMs();

    expect(skipPath).toBe(LANDING_DEMO_RESPONSE_DEADLINE_MS);
    expect(provisionPath).toBe(LANDING_DEMO_RESPONSE_DEADLINE_MS);
    expect(createUser).toHaveBeenCalledTimes(1);
  });

  it('fails closed instead of re-enabling a disabled account without the cleanup marker', async () => {
    getUserByEmail
      .mockResolvedValueOnce({
        uid: 'fb-uid-1',
        email: 'maria@example.com',
        disabled: false,
      })
      .mockResolvedValueOnce({
        uid: 'fb-uid-1',
        email: 'maria@example.com',
        disabled: true,
      });
    userFindFirst.mockResolvedValue(null);
    jest.spyOn(Logger.prototype, 'error').mockImplementation(() => {});

    await expect(submitSettled(demoBody)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(updateUser).not.toHaveBeenCalled();
  });

  it('returns ok without provisioning when the email already has non-demo memberships', async () => {
    demoGrants.userHasProtectedAccountRows = jest
      .fn<LandingDemoSignInGrantService['userHasProtectedAccountRows']>()
      .mockResolvedValue(true);
    userFindFirst.mockResolvedValue({ id: 'user-1' });

    const result = await submitSettled(demoBody);

    expect(result).toEqual({ ok: true });
    expect(createAccessRequest).toHaveBeenCalled();
    expect(transaction).toHaveBeenCalledTimes(1);
    expect(demoGrants.userHasProtectedAccountRows).toHaveBeenCalledWith(
      'user-1',
    );
  });

  // AUT-2751: no hard-coded fallback recipient for lead data.
  it('sends no operator alert and warns when LANDING_DEMO_OPERATOR_EMAIL is empty', async () => {
    process.env.LANDING_DEMO_OPERATOR_EMAIL = '';
    const warnSpy = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    service = new LandingDemoAccessService(
      systemPrisma,
      rateLimits,
      turnstile,
      outbox,
      notificationWakeUps,
      demoGrants,
    );

    await submitSettled({
      name: 'Maria',
      betrieb: 'Werkstatt',
      email: 'maria@example.com',
      consent: true,
    });

    const enqueueMock = jest.mocked(outbox.enqueueInTx);
    const eventTypes = enqueueMock.mock.calls.map(
      ([, input]) => input.eventType,
    );
    expect(eventTypes).toEqual(['LANDING_DEMO_MAGIC_LINK']);
    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('LANDING_DEMO_OPERATOR_EMAIL'),
    );
  });

  // Regression (AUT-741): disabled Firebase email-link provider returned generic 503 without code or hint.
  it('classifies auth/operation-not-allowed as LANDING_DEMO_EMAIL_LINK_PROVIDER_DISABLED with operator log and user message', async () => {
    const firebaseError = Object.assign(
      new Error(
        'The given sign-in provider is disabled for this Firebase project.',
      ),
      { code: 'auth/operation-not-allowed' },
    );
    generateSignInWithEmailLink.mockRejectedValue(firebaseError);
    const errorSpy = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => {});

    let caught: unknown;
    try {
      await submitSettled(demoBody);
    } catch (error) {
      caught = error;
    }

    expect(caught).toBeInstanceOf(ServiceUnavailableException);
    const response = (caught as ServiceUnavailableException).getResponse();
    expect(response).toEqual({
      code: 'LANDING_DEMO_EMAIL_LINK_PROVIDER_DISABLED',
      message:
        'Der Demo-Zugang ist vorübergehend nicht verfügbar. Bitte versuchen Sie es später erneut.',
    });
    expect(errorSpy).toHaveBeenCalledWith(
      expect.stringContaining('LANDING_DEMO_EMAIL_LINK_PROVIDER_DISABLED'),
    );
  });

  // Regression (AUT-741): startup check warns when LANDING_DEMO_ACCESS_ENABLED=true and email-link provider is disabled.
  it('warns on startup when LANDING_DEMO_ACCESS_ENABLED=true and Firebase email-link provider is disabled', async () => {
    const warnSpy = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          signIn: { email: { enabled: true, passwordRequired: true } },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    await service.warnIfEmailLinkProviderDisabled();

    expect(warnSpy).toHaveBeenCalledWith(
      expect.stringContaining('LANDING_DEMO_EMAIL_LINK_PROVIDER_DISABLED'),
    );
  });

  it('does not warn on startup when Firebase email-link provider is enabled or demo access is disabled', async () => {
    const warnSpy = jest
      .spyOn(Logger.prototype, 'warn')
      .mockImplementation(() => {});
    jest.spyOn(globalThis, 'fetch').mockResolvedValue(
      new Response(
        JSON.stringify({
          signIn: { email: { enabled: true, passwordRequired: false } },
        }),
        { status: 200, headers: { 'content-type': 'application/json' } },
      ),
    );

    await service.warnIfEmailLinkProviderDisabled();
    expect(warnSpy).not.toHaveBeenCalled();

    process.env.LANDING_DEMO_ACCESS_ENABLED = 'false';
    const disabledService = new LandingDemoAccessService(
      systemPrisma,
      rateLimits,
      turnstile,
      outbox,
      notificationWakeUps,
      demoGrants,
    );
    await disabledService.warnIfEmailLinkProviderDisabled();
    expect(warnSpy).not.toHaveBeenCalled();
  });
});
