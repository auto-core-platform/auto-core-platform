import { Test, TestingModule } from '@nestjs/testing';
import { AuditService } from './audit.service.js';
import { PrismaService } from '../prisma/prisma.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { AuditActorType, AuditLogAction } from '@prisma/client';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';

describe('AuditService', () => {
  let service: AuditService;
  let prisma: {
    auditLog: {
      findMany: jest.Mock;
      count: jest.Mock;
    };
    auditIntegrityCheck: { upsert: jest.Mock; findFirst: jest.Mock };
  };
  let tenantContext: {
    getTenantId: jest.Mock;
    getAuthenticatedUser: jest.Mock;
  };

  const sampleAuditLog = {
    id: 'audit-1',
    tenant_id: 'tenant-123',
    entity_type: 'Customer',
    entity_id: 'cust-1',
    entity_label: 'Huber Hans',
    action: AuditLogAction.UPDATE,
    actor_user_id: 'user-1',
    actor_email: 'admin@example.com',
    actor_role: 'ADMIN',
    actor_type: AuditActorType.USER,
    request_id: 'req-123',
    source: 'API',
    ip_address: '127.0.0.1',
    user_agent: 'Mozilla/5.0',
    before: { name: 'Old Name' },
    after: { name: 'New Name' },
    diff: { name: { before: 'Old Name', after: 'New Name' } },
    changed_fields: ['name'],
    redacted_fields: [],
    occurred_at: new Date('2026-08-14T10:00:00Z'),
  };

  beforeEach(async () => {
    prisma = {
      auditLog: {
        findMany: jest.fn(({ where }: { where: { action?: unknown } }) =>
          Promise.resolve(
            where.action === AuditLogAction.DELETE ? [] : [sampleAuditLog],
          ),
        ),
        count: jest.fn().mockResolvedValue(1),
      },
      auditIntegrityCheck: { upsert: jest.fn(), findFirst: jest.fn() },
    };

    tenantContext = {
      getTenantId: jest.fn().mockResolvedValue('tenant-123'),
      getAuthenticatedUser: jest.fn().mockReturnValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuditService,
        { provide: PrismaService, useValue: prisma },
        { provide: TenantContextService, useValue: tenantContext },
      ],
    }).compile();

    service = module.get<AuditService>(AuditService);
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('should enforce tenant isolation in query where clause', async () => {
    const result = await service.findAll({});

    expect(tenantContext.getTenantId).toHaveBeenCalled();
    expect(prisma.auditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-123',
        }),
        orderBy: [{ occurred_at: 'desc' }, { id: 'desc' }],
        skip: 0,
        take: 20,
      }),
    );
    expect(prisma.auditLog.count).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-123',
        }),
      }),
    );

    expect(result.data).toHaveLength(1);
    expect(result.data[0].id).toBe('audit-1');
    expect(result.data[0].tenantId).toBe('tenant-123');
    expect(result.data[0].entityType).toBe('Customer');
    expect(result.meta).toEqual({
      total: 1,
      page: 1,
      limit: 20,
      totalPages: 1,
    });
  });

  it('should omit private Vehicle identity state from audit log responses', async () => {
    prisma.auditLog.findMany.mockResolvedValueOnce([
      {
        ...sampleAuditLog,
        entity_type: 'Vehicle',
        before: {
          id: 'vehicle-1',
          vin: 'WVWZZZ1JZXW000001',
          identity_resolution_token: 'token-before',
          identity_resolution_generation: 1,
        },
        after: {
          id: 'vehicle-1',
          vin: 'WVWZZZ1JZXW000002',
          identity_resolution_token: 'token-after',
          identity_resolution_generation: 2,
        },
        diff: {
          vin: {
            before: 'WVWZZZ1JZXW000001',
            after: 'WVWZZZ1JZXW000002',
          },
          identity_resolution_token: {
            before: 'token-before',
            after: 'token-after',
          },
        },
        redacted_fields: [],
      },
    ]);

    const result = await service.findAll({});
    const auditRecord = result.data[0];

    expect(auditRecord.before).toEqual({
      id: 'vehicle-1',
      vin: 'WVWZZZ1JZXW000001',
    });
    expect(auditRecord.after).toEqual({
      id: 'vehicle-1',
      vin: 'WVWZZZ1JZXW000002',
    });
    expect(auditRecord.diff).toEqual({
      vin: {
        before: 'WVWZZZ1JZXW000001',
        after: 'WVWZZZ1JZXW000002',
      },
    });
    expect(auditRecord.redactedFields).toEqual([
      'after.identity_resolution_generation',
      'after.identity_resolution_token',
      'before.identity_resolution_generation',
      'before.identity_resolution_token',
      'diff.identity_resolution_token',
    ]);
  });

  it('flags rows of a deleted entity from one batched DELETE lookup, whatever the page or action filter', async () => {
    prisma.auditLog.findMany
      .mockResolvedValueOnce([
        sampleAuditLog,
        { ...sampleAuditLog, id: 'audit-2', entity_id: 'other-1' },
      ])
      .mockResolvedValueOnce([
        {
          entity_type: sampleAuditLog.entity_type,
          entity_id: sampleAuditLog.entity_id,
        },
      ]);

    const result = await service.findAll({ action: AuditLogAction.UPDATE });

    expect(prisma.auditLog.findMany).toHaveBeenCalledTimes(2);
    expect(prisma.auditLog.findMany).toHaveBeenLastCalledWith({
      where: {
        tenant_id: 'tenant-123',
        action: AuditLogAction.DELETE,
        OR: [
          {
            entity_type: sampleAuditLog.entity_type,
            entity_id: sampleAuditLog.entity_id,
          },
          { entity_type: sampleAuditLog.entity_type, entity_id: 'other-1' },
        ],
      },
      select: { entity_type: true, entity_id: true },
      distinct: ['entity_type', 'entity_id'],
    });
    expect(result.data.map((row) => row.entityDeleted)).toEqual([true, false]);
  });

  it('skips the DELETE lookup for an empty page', async () => {
    prisma.auditLog.findMany.mockResolvedValueOnce([]);

    const result = await service.findAll({});

    expect(prisma.auditLog.findMany).toHaveBeenCalledTimes(1);
    expect(result.data).toEqual([]);
  });

  it('should apply filters for entityType, entityId, action, actorUserId, date ranges, and search', async () => {
    await service.findAll({
      page: 2,
      limit: 10,
      entityType: 'SalesOrder',
      entityId: 'so-123',
      action: AuditLogAction.DELETE,
      actorUserId: 'user-2',
      startDate: '2026-08-01T00:00:00Z',
      endDate: '2026-08-14T23:59:59Z',
      search: 'search-term',
    });

    expect(prisma.auditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-123',
          entity_type: 'SalesOrder',
          entity_id: 'so-123',
          action: AuditLogAction.DELETE,
          actor_user_id: 'user-2',
          occurred_at: {
            gte: new Date('2026-08-01T00:00:00Z'),
            lte: new Date('2026-08-14T23:59:59Z'),
          },
          OR: [
            { entity_type: { contains: 'search-term', mode: 'insensitive' } },
            { entity_id: { contains: 'search-term', mode: 'insensitive' } },
          { entity_label: { contains: 'search-term', mode: 'insensitive' } },
            { actor_email: { contains: 'search-term', mode: 'insensitive' } },
            { request_id: { contains: 'search-term', mode: 'insensitive' } },
          ],
        },
        skip: 10,
        take: 10,
        orderBy: [{ occurred_at: 'desc' }, { id: 'desc' }],
      }),
    );
  });

  it('lists the distinct entity types of the tenant only', async () => {
    prisma.auditLog.findMany.mockResolvedValue([
      { entity_type: 'CUSTOMER' },
      { entity_type: 'Customer' },
      { entity_type: 'Invoice' },
    ]);

    await expect(service.findEntityTypes()).resolves.toEqual({
      data: ['Customer', 'Invoice'],
    });
    expect(prisma.auditLog.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { tenant_id: 'tenant-123' },
        distinct: ['entity_type'],
      }),
    );
  });

  describe('integrity', () => {
    const checkedAt = new Date('2026-12-14T10:00:00.000Z');
    const row = (status: string, entries: number, broken: number | null) => ({
      status,
      checked_entries: entries,
      first_broken_index: broken,
      checked_at: checkedAt,
    });

    it('reads the stored result for the tenant without writing', async () => {
      prisma.auditIntegrityCheck.findFirst.mockResolvedValue(
        row('OK', 193, null),
      );

      await expect(service.getIntegrity()).resolves.toEqual({
        status: 'OK',
        checkedEntries: 193,
        checkedAt: checkedAt.toISOString(),
        firstBrokenIndex: null,
        retentionYears: 7,
      });
      expect(prisma.auditIntegrityCheck.findFirst).toHaveBeenCalledWith({
        where: { tenant_id: 'tenant-123' },
      });
      expect(prisma.auditIntegrityCheck.upsert).not.toHaveBeenCalled();
    });

    it('reports UNCHECKED when no check ran yet', async () => {
      prisma.auditIntegrityCheck.findFirst.mockResolvedValue(null);

      await expect(service.getIntegrity()).resolves.toMatchObject({
        status: 'UNCHECKED',
        checkedAt: null,
        retentionYears: 7,
      });
    });

    it.each([
      ['OK', row('OK', 0, null), 'OK', 0, null],
      ['BROKEN', row('BROKEN', 4, 5), 'BROKEN', 4, 5],
    ])(
      'runs the check for the tenant and maps %s',
      async (_name, stored, status, entries, broken) => {
        prisma.auditIntegrityCheck.upsert.mockResolvedValue(stored);

        await expect(service.runIntegrityCheck()).resolves.toMatchObject({
          status,
          checkedEntries: entries,
          firstBrokenIndex: broken,
        });
        expect(prisma.auditIntegrityCheck.upsert).toHaveBeenCalledWith(
          expect.objectContaining({
            where: { tenant_id: 'tenant-123' },
            create: { tenant_id: 'tenant-123' },
          }),
        );
      },
    );
  });

  describe('recordTenantMutation', () => {
    const mutation = {
      entityType: 'Customer',
      entityId: 'cust-1',
      action: AuditLogAction.CREATE,
    };
    const traceId = '6f1c2b7e-3d4a-4b8e-9c2d-1a2b3c4d5e6f';

    it('correlates the row with the active agent trace', async () => {
      const client = { auditLog: { create: jest.fn().mockResolvedValue({}) } };

      await TenantContextStorage.run(async () => {
        TenantContextStorage.setRequestMeta({
          requestId: 'req-1',
          traceId,
          auditCorrelationId: traceId,
          source: 'API',
        });
        await service.recordTenantMutation(mutation, client as never);
      });

      expect(client.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ request_id: traceId }),
      });
    });

    it('falls back to the request ID outside an agent action', async () => {
      const client = { auditLog: { create: jest.fn().mockResolvedValue({}) } };

      await TenantContextStorage.run(async () => {
        TenantContextStorage.setRequestMeta({
          requestId: 'req-1',
          traceId,
          source: 'API',
        });
        await service.recordTenantMutation(mutation, client as never);
      });

      expect(client.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ request_id: 'req-1' }),
      });
    });

    it('leaves request_id null without a request context', async () => {
      const client = { auditLog: { create: jest.fn().mockResolvedValue({}) } };

      await service.recordTenantMutation(mutation, client as never);

      expect(client.auditLog.create).toHaveBeenCalledWith({
        data: expect.objectContaining({ request_id: null }),
      });
    });

    describe('actor and request metadata', () => {
      const meta = {
        requestId: 'req-1',
        traceId,
        source: 'JOB' as const,
        ip: '203.0.113.7',
        userAgent: 'jest-agent',
      };
      const run = async (
        params: Record<string, unknown>,
        withContext = true,
      ) => {
        const client = {
          auditLog: { create: jest.fn().mockResolvedValue({}) },
        };
        const call = () =>
          service.recordTenantMutation(
            { ...mutation, ...params },
            client as never,
          );
        if (withContext) {
          await TenantContextStorage.run(async () => {
            TenantContextStorage.setRequestMeta(meta);
            await call();
          });
        } else {
          await call();
        }
        return client.auditLog.create.mock.calls[0][0].data;
      };

      beforeEach(() => {
        tenantContext.getAuthenticatedUser.mockReturnValue({
          userId: 'firebase-uid-1',
          email: 'admin@example.com',
          role: 'ADMIN',
        });
      });

      it('defaults actor_user_id to the authenticated user and records ip, user agent and source', async () => {
        const data = await run({});
        expect(data).toEqual(
          expect.objectContaining({
            actor_user_id: 'firebase-uid-1',
            ip_address: '203.0.113.7',
            user_agent: 'jest-agent',
            source: 'JOB',
          }),
        );
      });

      it('keeps an explicit actorUserId, including null', async () => {
        expect((await run({ actorUserId: 'explicit' })).actor_user_id).toBe(
          'explicit',
        );
        expect((await run({ actorUserId: null })).actor_user_id).toBeNull();
      });

      it.each([AuditActorType.SYSTEM, AuditActorType.MIGRATION])(
        'leaves actor_user_id null for %s without actorUserId',
        async (actorType) => {
          expect((await run({ actorType })).actor_user_id).toBeNull();
        },
      );

      it('prefers an explicit source over the request source', async () => {
        expect((await run({ source: 'SCRIPT' })).source).toBe('SCRIPT');
      });

      it('writes null ip, user agent and source without a request context', async () => {
        const data = await run({}, false);
        expect(data).toEqual(
          expect.objectContaining({
            ip_address: null,
            user_agent: null,
            source: null,
          }),
        );
      });
    });
  });
});
