import { Test, TestingModule } from '@nestjs/testing';
import { AuditService } from './audit.service.js';
import { AuditAnchorService } from './audit-anchor.service.js';

import { PrismaService } from '../prisma/prisma.service.js';
import { SiteContextService } from '../site/site-context.service.js';
import { TenantContextService } from '../common/services/tenant-context.service.js';
import { AuditActorType, AuditLogAction } from '@prisma/client';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';

const anchorNone = { anchorStatus: 'NONE', anchoredAt: null };
const ci = (value: string) => ({ contains: value, mode: 'insensitive' });

/** The list query is the audit-log lookup with paging; the erased-customer lookup has none. */
const listCall = (findMany: jest.Mock): { where: Record<string, any> } =>
  findMany.mock.calls.map(([arg]) => arg).find((arg) => 'take' in arg);

describe('AuditService', () => {
  let service: AuditService;
  const anchors = { compare: jest.fn(), anchorVerifiedHead: jest.fn() };
  let prisma: {
    auditLog: {
      findMany: jest.Mock;
      count: jest.Mock;
      update: jest.Mock;
      updateMany: jest.Mock;
      delete: jest.Mock;
      deleteMany: jest.Mock;
    };
    auditIntegrityCheck: { upsert: jest.Mock; findFirst: jest.Mock };
    invoice: { findMany: jest.Mock };
    creditNote: { findMany: jest.Mock };
    workshopOrder: { findMany: jest.Mock };
    vehicle: { findMany: jest.Mock };
    customer: { findMany: jest.Mock };
    tenantMember: { findMany: jest.Mock };
    workshopTask: { findMany: jest.Mock };
    workshopTaskLineItem: { findMany: jest.Mock };
    laborEntry: { findMany: jest.Mock };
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
    actor_email: null,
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
    anchors.compare = jest.fn().mockResolvedValue(anchorNone);
    anchors.anchorVerifiedHead = jest.fn().mockResolvedValue(anchorNone);
    prisma = {
      auditLog: {
        findMany: jest.fn(
          ({ where }: { where: { action?: unknown; source?: unknown } }) =>
            Promise.resolve(
              where.action === AuditLogAction.DELETE ||
                where.source === 'GDPR_ERASURE'
                ? []
                : [sampleAuditLog],
            ),
        ),
        count: jest.fn().mockResolvedValue(1),
        update: jest.fn(),
        updateMany: jest.fn(),
        delete: jest.fn(),
        deleteMany: jest.fn(),
      },
      auditIntegrityCheck: { upsert: jest.fn(), findFirst: jest.fn() },
      invoice: { findMany: jest.fn().mockResolvedValue([]) },
      creditNote: { findMany: jest.fn().mockResolvedValue([]) },
      workshopOrder: { findMany: jest.fn().mockResolvedValue([]) },
      vehicle: { findMany: jest.fn().mockResolvedValue([]) },
      customer: { findMany: jest.fn().mockResolvedValue([]) },
      tenantMember: { findMany: jest.fn().mockResolvedValue([]) },
      workshopTask: { findMany: jest.fn().mockResolvedValue([]) },
      workshopTaskLineItem: { findMany: jest.fn().mockResolvedValue([]) },
      laborEntry: { findMany: jest.fn().mockResolvedValue([]) },
    };

    tenantContext = {
      getTenantId: jest.fn().mockResolvedValue('tenant-123'),
      getAuthenticatedUser: jest.fn().mockReturnValue(undefined),
    };

    const module: TestingModule = await Test.createTestingModule({
      providers: [
        AuditService,
        {
          provide: AuditAnchorService,
          useValue: anchors,
        },
        { provide: PrismaService, useValue: prisma },
        { provide: TenantContextService, useValue: tenantContext },
        {
          provide: SiteContextService,
          useValue: {
            listAuthorizedSiteIds: jest.fn().mockResolvedValue(['site-1']),
          },
        },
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

  it('AUT-2656: resolves the label of an old row without entity_label at read time, tenant- and site-scoped, never writing', async () => {
    prisma.auditLog.findMany.mockImplementation(
      ({ where }: { where: { action?: unknown } }) =>
        Promise.resolve(
          where.action === AuditLogAction.DELETE
            ? []
            : [
                {
                  ...sampleAuditLog,
                  entity_type: 'WorkshopTask',
                  entity_id: 'task-1',
                  entity_label: null,
                },
              ],
        ),
    );
    prisma.workshopTask.findMany.mockResolvedValue([
      {
        id: 'task-1',
        title: 'Bremsen prüfen',
        workshop_order: { order_number: 'WO-2026-0101' },
      },
    ]);

    const result = await service.findAll({});

    expect(result.data[0].entityLabel).toBe('Bremsen prüfen · WO-2026-0101');
    expect(prisma.workshopTask.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-123',
          id: { in: ['task-1'] },
          workshop_order: { site_id: { in: ['site-1'] } },
        },
      }),
    );
    expect(prisma.auditLog.update).not.toHaveBeenCalled();
    expect(prisma.auditLog.updateMany).not.toHaveBeenCalled();
  });

  it('AUT-2656: leaves the label null when the record is deleted or outside the reader scope', async () => {
    prisma.auditLog.findMany.mockImplementation(
      ({ where }: { where: { action?: unknown } }) =>
        Promise.resolve(
          where.action === AuditLogAction.DELETE
            ? []
            : [
                {
                  ...sampleAuditLog,
                  entity_type: 'LaborEntry',
                  entity_id: 'entry-1',
                  entity_label: null,
                },
              ],
        ),
    );

    const result = await service.findAll({});

    expect(result.data[0].entityLabel).toBeNull();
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

    // list, DELETE lookup, erased-customer lookup
    expect(prisma.auditLog.findMany).toHaveBeenCalledTimes(3);
    expect(prisma.auditLog.findMany).toHaveBeenNthCalledWith(2, {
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
            { request_id: { contains: 'search-term', mode: 'insensitive' } },
          ],
        },
        skip: 10,
        take: 10,
        orderBy: [{ occurred_at: 'desc' }, { id: 'desc' }],
      }),
    );
  });

  it('resolves the actor name at read time from the tenant members, not from the row', async () => {
    prisma.tenantMember.findMany.mockResolvedValue([
      {
        user: {
          id: 'db-id',
          firebaseUid: sampleAuditLog.actor_user_id,
          email: 'anna@example.test',
          firstName: 'Anna',
          lastName: 'Huber',
        },
      },
    ]);

    const result = await service.findAll({});

    expect(prisma.tenantMember.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: 'tenant-123' }) as unknown,
      }),
    );
    expect(result.data[0].actorName).toBe('Anna Huber');
    expect(result.data[0]).not.toHaveProperty('actorEmail');
  });

  it('resolves the actor name when the row carries the database user id', async () => {
    prisma.tenantMember.findMany.mockResolvedValue([
      {
        user: {
          id: sampleAuditLog.actor_user_id,
          firebaseUid: 'firebase-other',
          email: 'anna@example.test',
          firstName: 'Anna',
          lastName: 'Huber',
        },
      },
    ]);

    const result = await service.findAll({});

    expect(result.data[0].actorName).toBe('Anna Huber');
  });

  it('AUT-2647: onlyRealChanges hides legacy noise rows by id and never writes', async () => {
    prisma.auditLog.findMany.mockResolvedValueOnce([
      { id: 'noise-1', before: { a: 1, b: 2 }, after: { a: 2 } },
      { id: 'real-1', before: { a: 1 }, after: { a: 2 } },
    ]);

    await service.findAll({ onlyRealChanges: true });

    const where = (
      prisma.auditLog.findMany.mock.calls[1] as [{ where: unknown }]
    )[0].where;
    expect(where).toMatchObject({
      AND: [{ NOT: { id: { in: ['noise-1'] } } }],
    });
    for (const method of [
      'update',
      'updateMany',
      'delete',
      'deleteMany',
    ] as const) {
      expect(prisma.auditLog[method]).not.toHaveBeenCalled();
    }
  });

  it('AUT-2647: without onlyRealChanges no noise lookup runs', async () => {
    await service.findAll({});
    const noiseScans = (
      prisma.auditLog.findMany.mock.calls as [{ select?: object }][]
    ).filter(([arg]) => arg.select && 'before' in arg.select);
    expect(noiseScans).toHaveLength(0);
  });

  it('AUT-2647: onlyRealChanges skips the noise lookup for a DELETE filter', async () => {
    await service.findAll({
      onlyRealChanges: true,
      action: AuditLogAction.DELETE,
    });
    const noiseScans = (
      prisma.auditLog.findMany.mock.calls as [{ select?: object }][]
    ).filter(([arg]) => arg.select && 'before' in arg.select);
    expect(noiseScans).toHaveLength(0);
  });

  it('searches the actor by name through tenant members, never an email column on the row', async () => {
    prisma.tenantMember.findMany
      .mockResolvedValueOnce([{ user: { id: 'db-9', firebaseUid: 'user-9' } }])
      .mockResolvedValue([]);

    await service.findAll({ search: 'huber' });

    const where = (
      (
        prisma.auditLog.findMany.mock.calls as [
          { where: unknown; take?: number },
        ][]
      ).find(([arg]) => arg.take !== undefined) as [{ where: unknown }]
    )[0].where;
    expect(JSON.stringify(where)).toContain(
      '"actor_user_id":{"in":["db-9","user-9"]}',
    );
    expect(JSON.stringify(where)).not.toContain('actor_email');
  });

  it('finds log rows of a record by its document number, scoped to the tenant', async () => {
    prisma.invoice.findMany.mockResolvedValue([{ id: 'inv-7' }]);

    await service.findAll({ search: 'RE-2026-0007' });

    expect(prisma.invoice.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          tenant_id: 'tenant-123',
          OR: [
            {
              invoice_number: { contains: 'RE-2026-0007', mode: 'insensitive' },
            },
            { draft_number: { contains: 'RE-2026-0007', mode: 'insensitive' } },
          ],
        },
      }),
    );
    const where = listCall(prisma.auditLog.findMany).where;
    expect(prisma.workshopOrder.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-123',
          site_id: { in: ['site-1'] },
        }),
      }),
    );
    expect(where.tenant_id).toBe('tenant-123');
    expect(where.OR).toContainEqual({ entity_id: { in: ['inv-7'] } });
  });

  it.each([
    ['workshopOrder', 'A-2026-0042', { order_number: ci('A-2026-0042') }],
    ['vehicle', 'W 12345X', { plate: ci('W 12345X') }],
    ['creditNote', 'GS-2026-0003', { credit_number: ci('GS-2026-0003') }],
    [
      'customer',
      'Huber',
      {
        AND: [
          {
            OR: [
              { company_name: ci('Huber') },
              { first_name: ci('Huber') },
              { last_name: ci('Huber') },
            ],
          },
        ],
      },
    ],
  ] as const)(
    'finds log rows of a %s by its number or name',
    async (model, term, expected) => {
      prisma[model].findMany.mockResolvedValue([{ id: 'rec-1' }]);

      await service.findAll({ search: term });

      expect(prisma[model].findMany).toHaveBeenCalledWith(
        expect.objectContaining({
          where: expect.objectContaining({
            tenant_id: 'tenant-123',
            ...expected,
          }),
        }),
      );
      const where = listCall(prisma.auditLog.findMany).where;
      expect(where.OR).toContainEqual({ entity_id: { in: ['rec-1'] } });
    },
  );

  it('requires every word of a full customer name to match', async () => {
    await service.findAll({ search: 'Anna  Huber' });

    const where = prisma.customer.findMany.mock.calls[0][0].where;
    expect(where.AND).toHaveLength(2);
    expect(where.AND[0].OR[0]).toEqual({ company_name: ci('Anna') });
    expect(where.AND[1].OR[2]).toEqual({ last_name: ci('Huber') });
  });

  it('does not look up records for a whitespace-only search term', async () => {
    await service.findAll({ search: '   ' });

    expect(prisma.invoice.findMany).not.toHaveBeenCalled();
    expect(prisma.workshopOrder.findMany).not.toHaveBeenCalled();
  });

  it('does not look up records without a search term', async () => {
    await service.findAll({ page: 1 });

    expect(prisma.invoice.findMany).not.toHaveBeenCalled();
    // Only the label lookup of the listed customer rows, never a name search.
    for (const [arg] of prisma.customer.findMany.mock.calls) {
      expect(arg.where).toEqual({
        tenant_id: 'tenant-123',
        id: { in: [sampleAuditLog.entity_id] },
      });
    }
  });

  describe('customer privacy (AUT-2665)', () => {
    const customerRow = {
      ...sampleAuditLog,
      entity_type: 'Customer',
      entity_id: 'cust-1',
      entity_label: 'Erika Mustermann',
      before: { last_name: 'Mustermann' },
      after: { last_name: 'Neu' },
      diff: { last_name: { before: 'Mustermann', after: 'Neu' } },
    };

    const mockRows = (erasedIds: string[]) =>
      prisma.auditLog.findMany.mockImplementation(
        ({ where }: { where: { source?: string } }) =>
          Promise.resolve(
            where.source === 'GDPR_ERASURE'
              ? erasedIds.map((entity_id) => ({ entity_id }))
              : [customerRow],
          ),
      );

    it('hides label and snapshots of an erased customer, even on rows written before the policy', async () => {
      mockRows(['cust-1']);

      const result = await service.findAll({});

      const serialized = JSON.stringify(result.data);
      expect(serialized).not.toContain('Mustermann');
      expect(result.data[0]).toMatchObject({
        entityLabel: null,
        before: null,
        after: null,
        diff: null,
      });
      expect(prisma.customer.findMany).not.toHaveBeenCalled();
    });

    it('also hides an old import-undo row spelled CUSTOMER of an erased customer', async () => {
      prisma.auditLog.findMany.mockImplementation(
        ({ where }: { where: { source?: string } }) =>
          Promise.resolve(
            where.source === 'GDPR_ERASURE'
              ? [{ entity_id: 'cust-1' }]
              : [{ ...customerRow, entity_type: 'CUSTOMER' }],
          ),
      );

      const result = await service.findAll({});

      expect(JSON.stringify(result.data)).not.toContain('Mustermann');
      expect(result.data[0]).toMatchObject({
        entityLabel: null,
        before: null,
        after: null,
        diff: null,
      });
    });

    it('excludes erased customers from the search, so an old name finds nothing', async () => {
      mockRows(['cust-1']);

      await service.findAll({ search: 'Mustermann' });

      expect(listCall(prisma.auditLog.findMany).where.NOT).toEqual({
        entity_type: { in: ['Customer', 'CUSTOMER'] },
        entity_id: { in: ['cust-1'] },
      });
    });

    it('resolves the label of a live customer when the log is read', async () => {
      mockRows([]);
      prisma.customer.findMany.mockResolvedValue([
        {
          id: 'cust-1',
          company_name: null,
          first_name: 'Erika',
          last_name: 'Neu',
        },
      ]);

      const result = await service.findAll({});

      expect(result.data[0].entityLabel).toBe('Erika Neu');
    });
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
        anchorStatus: 'NONE',
        anchoredAt: null,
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

    it('returns the anchor state with the check and anchors the verified head', async () => {
      const mismatch = {
        anchorStatus: 'MISMATCH',
        anchoredAt: checkedAt.toISOString(),
      };
      anchors.anchorVerifiedHead.mockResolvedValue(mismatch);
      prisma.auditIntegrityCheck.upsert.mockResolvedValue({
        ...row('OK', 3, null),
        verified_index: 3,
        verified_hash: 'h3',
      });

      await expect(service.runIntegrityCheck()).resolves.toMatchObject(
        mismatch,
      );
      expect(anchors.anchorVerifiedHead).toHaveBeenCalledWith('tenant-123', {
        index: 3,
        hash: 'h3',
      });
    });

    it('does not advance the anchor for a broken chain', async () => {
      prisma.auditIntegrityCheck.upsert.mockResolvedValue(row('BROKEN', 1, 2));

      await service.runIntegrityCheck();

      expect(anchors.anchorVerifiedHead).not.toHaveBeenCalled();
      expect(anchors.compare).toHaveBeenCalledWith('tenant-123');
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

    it('keeps free text and names of personal-data models out of the row (AUT-2667)', async () => {
      const client = { auditLog: { create: jest.fn().mockResolvedValue({}) } };

      await service.recordTenantMutation(
        {
          entityType: 'LeaveRequest',
          entityId: 'lr-1',
          action: AuditLogAction.UPDATE,
          before: { id: 'lr-1', note: 'Chemotherapie' },
          after: { id: 'lr-1', note: 'Operation' },
          diff: { note: { before: 'Chemotherapie', after: 'Operation' } },
        },
        client as never,
      );

      const data = client.auditLog.create.mock.calls[0][0].data;
      expect(data.after).toEqual({ id: 'lr-1', note: '[OMITTED]' });
      expect(data.diff).toEqual({
        note: { before: '[OMITTED]', after: '[OMITTED]' },
      });
      expect(JSON.stringify(data)).not.toMatch(/Chemo|Operation/);
    });

    it('AUT-2656: a task title with a name never reaches the row, only IDs and state', async () => {
      const client = { auditLog: { create: jest.fn().mockResolvedValue({}) } };
      const title = 'Bremse für Anna Huber prüfen';

      await service.recordTenantMutation(
        {
          entityType: 'WorkshopTask',
          entityId: 'task-1',
          action: AuditLogAction.UPDATE,
          before: { id: 'task-1', title, status: 'NOT_STARTED' },
          after: { id: 'task-1', title: `${title}!`, status: 'IN_PROGRESS' },
          diff: {
            title: { before: title, after: `${title}!` },
            status: { before: 'NOT_STARTED', after: 'IN_PROGRESS' },
          },
        },
        client as never,
      );

      const data = client.auditLog.create.mock.calls[0][0].data;
      expect(JSON.stringify(data)).not.toMatch(/Anna|Huber|Bremse/);
      expect(data.after).toEqual({
        id: 'task-1',
        title: '[OMITTED]',
        status: 'IN_PROGRESS',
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
