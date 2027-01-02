import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ArgumentsHost,
  BadRequestException,
  ForbiddenException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AuditLogAction } from '@prisma/client';
import { GlobalExceptionFilter } from '../../common/filters/global-exception.filter.js';
import { PermissionResolver } from '../../permissions/permission-resolver.js';
import { TenantApiKeyService } from './tenant-api-key.service.js';
import {
  API_KEY_HASH_VERSION,
  hashApiKeySecret,
  parseApiKeyToken,
  verifyApiKeySecret,
} from './api-key-token.js';
import { memberRow } from '../../permissions/member-row.spec.support.js';
import type { LegacyRole } from '../../permissions/operation-types.js';

const PEPPER = Buffer.alloc(32, 9);
const NOW = new Date('2026-10-09T10:00:00.000Z');
const TENANT_ID = 'tenant-a';
const DB_USER_ID = 'user-owner-1';
const KEY_ID = '3f9a2c1b-7d4e-4f2a-9b8c-1234567890ab';

function ownerUser(role = 'OWNER') {
  return {
    userId: 'firebase-owner',
    email: 'owner@example.test',
    tenantId: TENANT_ID,
    role,
  };
}

function storedKey(overrides: Record<string, unknown> = {}) {
  return {
    id: KEY_ID,
    tenant_id: TENANT_ID,
    name: 'Warehouse dashboard',
    key_prefix: 'acp_live_3f9a2c1b',
    secret_hash: 'f'.repeat(64),
    hash_version: API_KEY_HASH_VERSION,
    scopes: ['customers:read'],
    created_by_user_id: DB_USER_ID,
    revoked_by_user_id: null,
    created_at: new Date('2026-10-01T08:00:00.000Z'),
    last_used_at: null,
    expires_at: null,
    revoked_at: null,
    replaced_by_key_id: null,
    created_by: {
      email: 'owner@example.test',
      memberships: [{ is_active: true }],
    },
    revoked_by: null,
    ...overrides,
  };
}

function createHarness(
  user: ReturnType<typeof ownerUser> | undefined,
  effectiveRole = user?.role,
  { writeEnabled = true, memberSites = ['site-a', 'site-b'] } = {},
) {
  const tenantApiKey = {
    create: vi.fn(),
    findMany: vi.fn().mockResolvedValue([]),
    findFirst: vi.fn(),
    findFirstOrThrow: vi.fn(),
    updateMany: vi.fn(),
  };
  const transactionClient = { tenantApiKey };
  const agentActionLog = {
    findMany: vi.fn().mockResolvedValue([]),
    count: vi.fn().mockResolvedValue(0),
  };
  const prisma = {
    tenantApiKey,
    agentActionLog,
    tenantMember: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          effectiveRole ? memberRow(effectiveRole as LegacyRole) : null,
        ),
    },
    user: { findFirst: vi.fn().mockResolvedValue({ id: DB_USER_ID }) },
    tenant: {
      findFirst: vi
        .fn()
        .mockResolvedValue({ public_api_write_enabled: writeEnabled }),
    },
    site: {
      findMany: vi
        .fn()
        .mockResolvedValue([{ id: 'site-a' }, { id: 'site-b' }]),
    },
    siteMembership: {
      findMany: vi
        .fn()
        .mockResolvedValue(memberSites.map((id) => ({ site_id: id }))),
    },
    $transaction: vi.fn(
      async (callback: (client: typeof transactionClient) => unknown) =>
        callback(transactionClient),
    ),
  };
  const tenantContext = {
    getAuthenticatedUser: vi.fn(() => user),
    getTenantId: vi.fn(async () => TENANT_ID),
  };
  const audit = {
    recordTenantMutation: vi.fn().mockResolvedValue(undefined),
  };
  const service = new TenantApiKeyService(
    prisma as never,
    tenantContext as never,
    audit as never,
    new PermissionResolver(prisma as never),
  );
  return {
    service,
    prisma,
    tenantApiKey,
    agentActionLog,
    transactionClient,
    audit,
  };
}

describe('TenantApiKeyService', () => {
  const originalPepper = process.env.API_KEY_PEPPER;
  const originalNodeEnv = process.env.NODE_ENV;

  beforeEach(() => {
    process.env.API_KEY_PEPPER = PEPPER.toString('base64');
    process.env.NODE_ENV = 'test';
  });

  afterEach(() => {
    restoreEnv('API_KEY_PEPPER', originalPepper);
    restoreEnv('NODE_ENV', originalNodeEnv);
  });

  describe('listRequests', () => {
    it('returns executed and refused requests of one key, tenant-scoped and newest first', async () => {
      const { service, tenantApiKey, agentActionLog } = createHarness(
        ownerUser('ADMIN'),
      );
      tenantApiKey.findFirst.mockResolvedValue({ id: KEY_ID });
      agentActionLog.findMany.mockResolvedValue([
        {
          id: 'log-2',
          created_at: new Date('2026-10-09T09:00:00.000Z'),
          status: 'REFUSED',
          input_summary_json: {
            method: 'GET',
            route: '/api/public/v1/vehicles',
            scope: 'vehicles:read',
          },
          result_summary_json: { httpStatus: 403, reason: 'missing_scope' },
        },
        {
          id: 'log-1',
          created_at: new Date('2026-10-09T08:00:00.000Z'),
          status: 'EXECUTED',
          input_summary_json: null,
          result_summary_json: null,
        },
      ]);
      agentActionLog.count.mockResolvedValue(12);

      const result = await service.listRequests(KEY_ID, {
        page: 2,
        pageSize: 5,
      });

      expect(tenantApiKey.findFirst).toHaveBeenCalledWith({
        where: { id: KEY_ID, tenant_id: TENANT_ID },
        select: { id: true },
      });
      expect(agentActionLog.findMany).toHaveBeenCalledWith({
        where: {
          tenant_id: TENANT_ID,
          actor_type: 'API_KEY',
          api_key_id: KEY_ID,
        },
        orderBy: [{ created_at: 'desc' }, { id: 'asc' }],
        skip: 5,
        take: 5,
      });
      expect(result).toEqual({
        total: 12,
        page: 2,
        pageSize: 5,
        data: [
          {
            id: 'log-2',
            createdAt: new Date('2026-10-09T09:00:00.000Z'),
            method: 'GET',
            route: '/api/public/v1/vehicles',
            scope: 'vehicles:read',
            httpStatus: 403,
            outcome: 'REFUSED',
            reason: 'missing_scope',
          },
          {
            id: 'log-1',
            createdAt: new Date('2026-10-09T08:00:00.000Z'),
            method: null,
            route: null,
            scope: null,
            httpStatus: null,
            outcome: 'EXECUTED',
            reason: null,
          },
        ],
      });
    });

    it('returns an empty page for a key without requests', async () => {
      const { service, tenantApiKey } = createHarness(ownerUser());
      tenantApiKey.findFirst.mockResolvedValue({ id: KEY_ID });

      await expect(service.listRequests(KEY_ID, {})).resolves.toEqual({
        data: [],
        total: 0,
        page: 1,
        pageSize: 10,
      });
    });

    it('answers 404 for a key of another tenant', async () => {
      const { service, tenantApiKey, agentActionLog } =
        createHarness(ownerUser());
      tenantApiKey.findFirst.mockResolvedValue(null);

      await expect(service.listRequests(KEY_ID, {})).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(agentActionLog.findMany).not.toHaveBeenCalled();
    });

    it.each(['TECH', 'SALES'])(
      'denies %s before reading the log',
      async (role) => {
        const { service, agentActionLog } = createHarness(ownerUser(role));

        await expect(service.listRequests(KEY_ID, {})).rejects.toBeInstanceOf(
          ForbiddenException,
        );
        expect(agentActionLog.findMany).not.toHaveBeenCalled();
      },
    );
  });

  describe('role gate (OWNER and ADMIN only)', () => {
    it('refuses key management when the current membership lost its management permission', async () => {
      const { service } = createHarness(ownerUser(), 'SALES');

      await expect(service.list(NOW)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });
    it.each(['TECH', 'SALES'])(
      'denies %s on list, create and revoke before reading or mutating keys',
      async (role) => {
        const { service, tenantApiKey, prisma } = createHarness(
          ownerUser(role),
        );

        await expect(service.list(NOW)).rejects.toBeInstanceOf(
          ForbiddenException,
        );
        await expect(
          service.create({ name: 'x', scopes: ['stock:read'] }, NOW),
        ).rejects.toBeInstanceOf(ForbiddenException);
        await expect(service.revoke(KEY_ID, NOW)).rejects.toBeInstanceOf(
          ForbiddenException,
        );

        expect(tenantApiKey.findMany).not.toHaveBeenCalled();
        expect(tenantApiKey.create).not.toHaveBeenCalled();
        expect(prisma.$transaction).not.toHaveBeenCalled();
      },
    );

    it('denies a request without a tenant user', async () => {
      const { service } = createHarness(undefined);

      await expect(service.list(NOW)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it('denies an API-key principal from managing keys', async () => {
      const { service } = createHarness({
        ...ownerUser('API_KEY'),
        apiKeyId: KEY_ID,
      } as never);

      await expect(service.list(NOW)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    });

    it.each(['OWNER', 'ADMIN'])('allows %s to list keys', async (role) => {
      const { service, tenantApiKey } = createHarness(ownerUser(role));
      tenantApiKey.findMany.mockResolvedValue([storedKey()]);

      await expect(service.list(NOW)).resolves.toEqual({
        data: [expect.objectContaining({ id: KEY_ID, status: 'ACTIVE' })],
      });
    });
  });

  describe('creator of a key (AUT-3522)', () => {
    it.each([
      ['deactivated', [{ is_active: false }], true],
      ['active', [{ is_active: true }], false],
      ['no longer a member', [], false],
    ])('flags a creator who is %s', async (_label, memberships, expected) => {
      const { service, tenantApiKey } = createHarness(ownerUser());
      tenantApiKey.findMany.mockResolvedValue([
        storedKey({ created_by: { email: 'gone@example.test', memberships } }),
      ]);

      const { data } = await service.list(NOW);

      expect(data[0]).toEqual(
        expect.objectContaining({
          createdByUserId: DB_USER_ID,
          createdByDeactivated: expected,
          status: 'ACTIVE',
        }),
      );
    });

    it('reads the creator membership of the caller tenant only', async () => {
      const { service, tenantApiKey } = createHarness(ownerUser());

      await service.list(NOW);

      expect(tenantApiKey.findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { tenant_id: TENANT_ID },
          include: expect.objectContaining({
            created_by: {
              select: {
                email: true,
                memberships: {
                  where: { tenant_id: TENANT_ID },
                  select: { is_active: true },
                },
              },
            },
          }),
        }),
      );
    });
  });

  describe('create with write scopes (ADR-0042)', () => {
    function stubCreate(harness: ReturnType<typeof createHarness>) {
      harness.transactionClient.tenantApiKey.create.mockImplementation(
        async ({ data }: { data: Record<string, unknown> }) =>
          storedKey({ id: data.id, scopes: data.scopes, created_at: NOW }),
      );
    }

    it('stores the write scope when the flag is on and the creator holds it at every active site', async () => {
      const harness = createHarness(ownerUser());
      stubCreate(harness);

      const created = await harness.service.create(
        { name: 'Booking agent', scopes: ['appointments:write'] },
        NOW,
      );

      expect(created.scopes).toEqual(['appointments:write']);
    });

    it('refuses a write scope with PUBLIC_API_WRITE_DISABLED when the flag is off', async () => {
      const harness = createHarness(ownerUser(), 'OWNER', {
        writeEnabled: false,
      });

      await expect(
        harness.service.create(
          { name: 'x', scopes: ['appointments:write'] },
          NOW,
        ),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'PUBLIC_API_WRITE_DISABLED',
        }),
      });
      expect(harness.tenantApiKey.create).not.toHaveBeenCalled();
    });

    it('refuses with API_KEY_SCOPE_EXCEEDS_CREATOR when the creator is not a member of every active site', async () => {
      const harness = createHarness(ownerUser('ADMIN'), 'ADMIN', {
        memberSites: ['site-a'],
      });

      await expect(
        harness.service.create(
          { name: 'x', scopes: ['appointments:write'] },
          NOW,
        ),
      ).rejects.toMatchObject({
        response: expect.objectContaining({
          code: 'API_KEY_SCOPE_EXCEEDS_CREATOR',
        }),
      });
      expect(harness.tenantApiKey.create).not.toHaveBeenCalled();
      expect(harness.prisma.$transaction).not.toHaveBeenCalled();
    });

    it('still requires every active site for read-only keys without checking the write flag (S18)', async () => {
      const harness = createHarness(ownerUser(), 'OWNER', {
        writeEnabled: false,
        memberSites: ['site-a', 'site-b'],
      });
      stubCreate(harness);

      await expect(
        harness.service.create({ name: 'x', scopes: ['customers:read'] }, NOW),
      ).resolves.toEqual(
        expect.objectContaining({ scopes: ['customers:read'] }),
      );
      expect(harness.prisma.tenant.findFirst).not.toHaveBeenCalled();
    });
  });

  describe('renew (grace period)', () => {
    function stubRenew(harness: ReturnType<typeof createHarness>) {
      harness.transactionClient.tenantApiKey.updateMany.mockResolvedValue({
        count: 1,
      });
      harness.transactionClient.tenantApiKey.create.mockImplementation(
        async ({ data }: { data: Record<string, unknown> }) =>
          storedKey({
            id: data.id,
            name: data.name,
            scopes: data.scopes,
            expires_at: data.expires_at,
            created_at: NOW,
          }),
      );
    }

    it('issues a new key with the same name and scopes and shortens the old key to the grace period', async () => {
      const harness = createHarness(ownerUser());
      harness.tenantApiKey.findFirst.mockResolvedValue(
        storedKey({ scopes: ['customers:read', 'stock:read'] }),
      );
      stubRenew(harness);

      const renewed = await harness.service.renew(
        KEY_ID,
        { gracePeriodDays: 7, expiresAt: '2027-10-09T10:00:00.000Z' },
        NOW,
      );

      expect(harness.tenantApiKey.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: KEY_ID, tenant_id: TENANT_ID },
        }),
      );
      expect(
        harness.transactionClient.tenantApiKey.updateMany,
      ).toHaveBeenCalledWith({
        where: {
          id: KEY_ID,
          tenant_id: TENANT_ID,
          revoked_at: null,
          replaced_by_key_id: null,
        },
        data: {
          expires_at: new Date('2026-10-16T10:00:00.000Z'),
          replaced_by_key_id: renewed.id,
        },
      });
      expect(renewed).toEqual(
        expect.objectContaining({
          name: 'Warehouse dashboard',
          scopes: ['customers:read', 'stock:read'],
          status: 'ACTIVE',
          token: expect.stringMatching(/^acp_live_/),
        }),
      );
      expect(renewed.id).not.toBe(KEY_ID);
      const created = harness.transactionClient.tenantApiKey.create.mock
        .calls[0]?.[0] as { data: Record<string, unknown> };
      expect(created.data.expires_at).toEqual(
        new Date('2027-10-09T10:00:00.000Z'),
      );
      expect(created.data.tenant_id).toBe(TENANT_ID);
    });

    it('never extends an old key that expires before the grace period ends', async () => {
      const harness = createHarness(ownerUser());
      const soon = new Date('2026-10-10T10:00:00.000Z');
      harness.tenantApiKey.findFirst.mockResolvedValue(
        storedKey({ expires_at: soon }),
      );
      stubRenew(harness);

      await harness.service.renew(KEY_ID, { gracePeriodDays: 30 }, NOW);

      expect(
        harness.transactionClient.tenantApiKey.updateMany,
      ).toHaveBeenCalledWith(
        expect.objectContaining({
          data: {
            expires_at: soon,
            replaced_by_key_id: expect.any(String) as string,
          },
        }),
      );
    });

    it('writes an UPDATE audit entry for the old key and a CREATE entry for the new one', async () => {
      const harness = createHarness(ownerUser());
      harness.tenantApiKey.findFirst.mockResolvedValue(storedKey());
      stubRenew(harness);

      const renewed = await harness.service.renew(
        KEY_ID,
        { gracePeriodDays: 7 },
        NOW,
      );

      expect(harness.audit.recordTenantMutation).toHaveBeenCalledWith(
        expect.objectContaining({
          entityId: KEY_ID,
          action: AuditLogAction.UPDATE,
          actorUserId: DB_USER_ID,
          after: expect.objectContaining({ renewedByKeyId: renewed.id }),
        }),
        harness.transactionClient,
      );
      expect(harness.audit.recordTenantMutation).toHaveBeenCalledWith(
        expect.objectContaining({
          entityId: renewed.id,
          action: AuditLogAction.CREATE,
          after: expect.objectContaining({ renewsKeyId: KEY_ID }),
        }),
        harness.transactionClient,
      );
      expect(
        JSON.stringify(harness.audit.recordTenantMutation.mock.calls),
      ).not.toContain(renewed.token);
    });

    it('returns 404 for a key of another tenant or an unknown id', async () => {
      const harness = createHarness(ownerUser());
      harness.tenantApiKey.findFirst.mockResolvedValue(null);

      await expect(
        harness.service.renew(KEY_ID, { gracePeriodDays: 7 }, NOW),
      ).rejects.toBeInstanceOf(NotFoundException);
      expect(harness.prisma.$transaction).not.toHaveBeenCalled();
    });

    it.each([
      ['revoked', { revoked_at: new Date('2026-10-05T00:00:00.000Z') }],
      ['expired', { expires_at: new Date('2026-10-01T00:00:00.000Z') }],
    ])('refuses to renew a %s key', async (_label, overrides) => {
      const harness = createHarness(ownerUser());
      harness.tenantApiKey.findFirst.mockResolvedValue(storedKey(overrides));

      await expect(
        harness.service.renew(KEY_ID, { gracePeriodDays: 7 }, NOW),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'API_KEY_NOT_RENEWABLE' }),
      });
      expect(harness.prisma.$transaction).not.toHaveBeenCalled();
    });

    it('refuses to renew a key that was already renewed', async () => {
      const harness = createHarness(ownerUser());
      harness.tenantApiKey.findFirst.mockResolvedValue(
        storedKey({ replaced_by_key_id: 'successor-key' }),
      );

      await expect(
        harness.service.renew(KEY_ID, { gracePeriodDays: 7 }, NOW),
      ).rejects.toMatchObject({
        response: expect.objectContaining({ code: 'API_KEY_NOT_RENEWABLE' }),
      });
      expect(harness.prisma.$transaction).not.toHaveBeenCalled();
    });

    it('rejects a new expiry in the past', async () => {
      const harness = createHarness(ownerUser());
      harness.tenantApiKey.findFirst.mockResolvedValue(storedKey());

      await expect(
        harness.service.renew(
          KEY_ID,
          { gracePeriodDays: 7, expiresAt: '2026-10-01T00:00:00.000Z' },
          NOW,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(harness.prisma.$transaction).not.toHaveBeenCalled();
    });

    it.each(['TECH', 'SALES'])('denies %s', async (role) => {
      const harness = createHarness(ownerUser(role));

      await expect(
        harness.service.renew(KEY_ID, { gracePeriodDays: 7 }, NOW),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(harness.tenantApiKey.findFirst).not.toHaveBeenCalled();
    });
  });

  describe('create', () => {
    it('returns the secret exactly once and persists only its keyed digest and display prefix', async () => {
      const { service, transactionClient, audit } = createHarness(ownerUser());
      transactionClient.tenantApiKey.create.mockImplementation(
        async ({ data }: { data: Record<string, unknown> }) =>
          storedKey({
            id: data.id,
            name: data.name,
            key_prefix: data.key_prefix,
            secret_hash: data.secret_hash,
            scopes: data.scopes,
            created_at: NOW,
          }),
      );

      const created = await service.create(
        { name: '  Warehouse dashboard  ', scopes: ['customers:read'] },
        NOW,
      );

      const persisted = transactionClient.tenantApiKey.create.mock
        .calls[0]?.[0] as {
        data: Record<string, unknown>;
      };
      expect(persisted.data).toEqual(
        expect.objectContaining({
          tenant_id: TENANT_ID,
          name: 'Warehouse dashboard',
          scopes: ['customers:read'],
          created_by_user_id: DB_USER_ID,
          hash_version: API_KEY_HASH_VERSION,
        }),
      );
      const keyId = String(persisted.data.id);
      expect(persisted.data.key_prefix).toBe(`acp_live_${keyId.slice(0, 8)}`);

      const parsed = parseApiKeyToken(created.token);
      expect(parsed?.keyId).toBe(keyId);
      const secret = parsed?.secret ?? '';
      expect(
        await verifyApiKeySecret(
          keyId,
          secret,
          String(persisted.data.secret_hash),
          PEPPER,
        ),
      ).toBe(true);
      expect(await hashApiKeySecret(keyId, secret, PEPPER)).toBe(
        persisted.data.secret_hash,
      );

      // The plaintext secret and the digest must not reach the database row or the audit trail.
      expect(JSON.stringify(persisted.data)).not.toContain(secret);
      const auditPayload = JSON.stringify(
        audit.recordTenantMutation.mock.calls,
      );
      expect(auditPayload).not.toContain(secret);
      expect(auditPayload).not.toContain(String(persisted.data.secret_hash));
    });

    it('writes an audit CREATE entry for the key and nothing secret', async () => {
      const { service, transactionClient, audit } = createHarness(ownerUser());
      transactionClient.tenantApiKey.create.mockImplementation(
        async ({ data }: { data: Record<string, unknown> }) =>
          storedKey({ id: data.id, created_at: NOW }),
      );

      const created = await service.create(
        { name: 'Audit me', scopes: ['stock:read'] },
        NOW,
      );

      expect(audit.recordTenantMutation).toHaveBeenCalledWith(
        expect.objectContaining({
          entityType: 'TenantApiKey',
          entityId: created.id,
          action: AuditLogAction.CREATE,
          actorUserId: DB_USER_ID,
          after: expect.objectContaining({
            id: created.id,
            scopes: expect.any(Array),
          }),
        }),
        transactionClient,
      );
      const auditPayload = JSON.stringify(
        audit.recordTenantMutation.mock.calls[0],
      );
      expect(auditPayload).not.toContain('secret_hash');
      expect(auditPayload).not.toContain(created.token);
    });

    const unusablePeppers: Array<[string, () => void]> = [
      [
        'is unset',
        () => {
          delete process.env.API_KEY_PEPPER;
        },
      ],
      [
        'is shorter than 32 bytes',
        () => {
          process.env.API_KEY_PEPPER = Buffer.alloc(16, 1).toString('base64');
        },
      ],
    ];

    it.each(unusablePeppers)(
      'fails closed when the pepper %s: the client gets the clear 503 and no key is stored',
      async (_state, setPepper) => {
        process.env.NODE_ENV = 'production';
        setPepper();
        const { service, prisma } = createHarness(ownerUser());

        const failure = await service
          .create({ name: 'x', scopes: ['stock:read'] }, NOW)
          .catch((error: unknown) => error);

        expect(failure).toBeInstanceOf(ServiceUnavailableException);
        expect(prisma.$transaction).not.toHaveBeenCalled();
        expect(productionClientResponse(failure)).toEqual({
          status: 503,
          body: expect.objectContaining({
            statusCode: 503,
            message: 'API keys are not configured for this environment.',
            code: 'API_KEYS_NOT_CONFIGURED',
          }),
        });
      },
    );

    it('rejects an expiry that is not in the future', async () => {
      const { service, prisma } = createHarness(ownerUser());

      await expect(
        service.create(
          {
            name: 'x',
            scopes: ['stock:read'],
            expiresAt: '2026-01-01T00:00:00.000Z',
          },
          NOW,
        ),
      ).rejects.toBeInstanceOf(BadRequestException);
      expect(prisma.$transaction).not.toHaveBeenCalled();
    });
  });

  describe('revoke', () => {
    it('sets revoked_at and the revoking user, then writes an UPDATE audit entry', async () => {
      const { service, tenantApiKey, transactionClient, audit } =
        createHarness(ownerUser());
      tenantApiKey.findFirst.mockResolvedValue(storedKey());
      tenantApiKey.updateMany.mockResolvedValue({ count: 1 });
      tenantApiKey.findFirstOrThrow.mockResolvedValue(
        storedKey({
          revoked_at: NOW,
          revoked_by_user_id: DB_USER_ID,
          revoked_by: { email: 'admin@example.test' },
        }),
      );

      const result = await service.revoke(KEY_ID, NOW);

      expect(tenantApiKey.updateMany).toHaveBeenCalledWith({
        where: { id: KEY_ID, tenant_id: TENANT_ID, revoked_at: null },
        data: { revoked_at: NOW, revoked_by_user_id: DB_USER_ID },
      });
      expect(audit.recordTenantMutation).toHaveBeenCalledWith(
        expect.objectContaining({
          action: AuditLogAction.UPDATE,
          entityId: KEY_ID,
        }),
        transactionClient,
      );
      expect(result.status).toBe('REVOKED');
      expect(result.revokedAt).toBe(NOW);
      expect(result.revokedByEmail).toBe('admin@example.test');
    });

    it('is idempotent for a key that is already revoked: no write and no second audit entry', async () => {
      const { service, tenantApiKey, audit } = createHarness(ownerUser());
      tenantApiKey.findFirst.mockResolvedValue(storedKey({ revoked_at: NOW }));

      const result = await service.revoke(KEY_ID, NOW);

      expect(tenantApiKey.updateMany).not.toHaveBeenCalled();
      expect(audit.recordTenantMutation).not.toHaveBeenCalled();
      expect(result.status).toBe('REVOKED');
    });

    it('answers 404 for a key id that does not belong to the caller tenant', async () => {
      const { service, tenantApiKey } = createHarness(ownerUser());
      tenantApiKey.findFirst.mockResolvedValue(null);

      await expect(service.revoke(KEY_ID, NOW)).rejects.toBeInstanceOf(
        NotFoundException,
      );
      expect(tenantApiKey.findFirst).toHaveBeenCalledWith(
        expect.objectContaining({
          where: { id: KEY_ID, tenant_id: TENANT_ID },
        }),
      );
    });
  });

  describe('status projection', () => {
    it('reports EXPIRED for a key past its expiry and never exposes the digest', async () => {
      const { service, tenantApiKey } = createHarness(ownerUser());
      tenantApiKey.findMany.mockResolvedValue([
        storedKey({ expires_at: new Date('2026-01-01T00:00:00.000Z') }),
      ]);

      const response = await service.list(NOW);

      expect(response.data[0]?.status).toBe('EXPIRED');
      expect(JSON.stringify(response)).not.toContain('secret_hash');
      expect(JSON.stringify(response)).not.toContain('f'.repeat(64));
    });
  });
});

function restoreEnv(
  key: 'API_KEY_PEPPER' | 'NODE_ENV',
  value: string | undefined,
) {
  if (value === undefined) {
    delete process.env[key];
  } else {
    process.env[key] = value;
  }
}

/** Runs an error through the global filter, so the assertion sees the body a production client receives. */
function productionClientResponse(error: unknown) {
  const json = vi.fn();
  const status = vi.fn().mockReturnValue({ json });
  const host = {
    switchToHttp: () => ({
      getRequest: () => ({}),
      getResponse: () => ({
        status,
        getHeader: () => undefined,
        setHeader: vi.fn(),
        headersSent: false,
      }),
    }),
  } as unknown as ArgumentsHost;
  const filter = new GlobalExceptionFilter();
  vi
    .spyOn((filter as any).logger, 'error')
    .mockImplementation(() => undefined);
  vi
    .spyOn((filter as any).logger, 'warn')
    .mockImplementation(() => undefined);

  filter.catch(error, host);

  return { status: status.mock.calls[0]?.[0], body: json.mock.calls[0]?.[0] };
}
