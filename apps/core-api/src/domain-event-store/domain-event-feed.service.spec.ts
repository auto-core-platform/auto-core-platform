import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { RequestContextService } from '../common/services/request-context.service.js';
import { TenantContextStorage } from '../common/services/tenant-context.storage.js';
import { PermissionResolver } from '../permissions/permission-resolver.js';
import { DomainEventFeedService } from './domain-event-feed.service.js';
import { queryVisibleDomainEvents } from './domain-event-visibility.js';
import { encodeDomainEventFeedCursor } from './domain-event.cursor.js';
import { memberRow } from '../permissions/member-row.spec.support.js';

function makeRow(sequence: bigint, id: string, siteId = 'site-1') {
  return {
    id,
    sequence,
    event_type: 'workshop_order.scheduled.v1',
    schema_version: 1,
    tenant_id: 'tenant-1',
    site_id: siteId,
    entity_id: 'order-1',
    occurred_at: new Date('2026-10-15T08:00:00.000Z'),
    trace_id: '00000000-0000-4000-8000-000000000001',
    occurrence_key: `workshop_order.scheduled.v1:order-1`,
    payload: {},
  };
}

it('lets the estimate consumer read only with its explicit tenant-bound worker policy', async () => {
  const context = new RequestContextService();
  const permissions = new PermissionResolver({
    tenantMember: {
      findFirst: async () => memberRow('ADMIN'),
    },
  } as never);
  const query = vi.fn().mockResolvedValue({ rows: [] });
  const worker = {
    workerId: 'workshop-estimate-decided-consumer',
    serviceJobPolicy: 'workshop-estimate-decided' as const,
  };
  const input = {
    tenantId: 'tenant-1',
    limit: 1,
    serviceJobPolicy: worker.serviceJobPolicy,
  };
  const read = () => queryVisibleDomainEvents(input, { query });

  const outcomes = await Promise.allSettled([
    context.runAsWorker('tenant-1', read),
    context.runAsWorker('tenant-2', read, worker),
    context.runAsWorker(
      'tenant-1',
      () =>
        queryVisibleDomainEvents(
          {
            tenantId: 'tenant-1',
            siteIds: ['site-1'],
            limit: 1,
          },
          { query },
        ),
      worker,
    ),
    context.runAsWorker(
      'tenant-1',
      async () => ({
        events: await read(),
        memberAccess: await permissions.resolveUser(
          TenantContextStorage.getUser(),
        ),
      }),
      worker,
    ),
  ]);

  expect({
    outcomes,
    bindings: query.mock.calls.map(([, values]) => values),
  }).toEqual({
    outcomes: [
      { status: 'rejected', reason: expect.any(ForbiddenException) },
      { status: 'rejected', reason: expect.any(ForbiddenException) },
      { status: 'rejected', reason: expect.any(ForbiddenException) },
      { status: 'fulfilled', value: { events: [], memberAccess: null } },
    ],
    bindings: [['tenant-1', 'workshop_estimate.decided.v1', 1]],
  });
});

describe('DomainEventFeedService.listFeed', () => {
  const tenantContext = {
    getTenantId: vi.fn().mockResolvedValue('tenant-1'),
    getAuthenticatedUser: () => ({
      userId: 'member-1',
      email: '',
      tenantId: 'tenant-1',
      role: 'ADMIN',
    }),
  };
  const findMember = vi.fn().mockResolvedValue(memberRow('ADMIN'));
  const permissions = new PermissionResolver({
    tenantMember: { findFirst: findMember },
  } as never);
  const siteContext = {
    listAuthorizedSiteIds: vi.fn().mockResolvedValue(['site-1']),
  };

  it('refuses feed access when the current membership lacks the read permission', async () => {
    findMember.mockResolvedValueOnce(memberRow('SALES'));
    const service = new DomainEventFeedService(
      {} as never,
      tenantContext as never,
      siteContext as never,
      permissions,
    );

    await expect(service.listFeed({})).rejects.toThrow(ForbiddenException);
  });

  it('returns an empty page when the caller has no authorized sites', async () => {
    siteContext.listAuthorizedSiteIds.mockResolvedValueOnce([]);
    const prisma = { domainEvent: { findFirst: vi.fn() } };
    const queryPool = { query: vi.fn() };
    const service = new DomainEventFeedService(
      prisma as never,
      tenantContext as never,
      siteContext as never,
      permissions,
      queryPool,
    );

    const page = await service.listFeed({});
    expect(page).toEqual({ data: [], meta: { next_cursor: null } });
    expect(queryPool.query).not.toHaveBeenCalled();
  });

  it('rejects a cursor that does not anchor in the tenant', async () => {
    const prisma = {
      domainEvent: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    };
    const queryPool = { query: vi.fn() };
    const service = new DomainEventFeedService(
      prisma as never,
      tenantContext as never,
      siteContext as never,
      permissions,
      queryPool,
    );
    const foreignCursor = encodeDomainEventFeedCursor({
      sequence: BigInt(99),
      id: '00000000-0000-4000-8000-000000000099',
    });

    await expect(service.listFeed({ cursor: foreignCursor })).rejects.toThrow(
      BadRequestException,
    );
    expect(queryPool.query).not.toHaveBeenCalled();
  });

  it('rejects a cursor anchored on a site the caller cannot access', async () => {
    const prisma = {
      domainEvent: {
        findFirst: vi.fn().mockResolvedValue(null),
      },
    };
    const queryPool = { query: vi.fn() };
    const service = new DomainEventFeedService(
      prisma as never,
      tenantContext as never,
      siteContext as never,
      permissions,
      queryPool,
    );
    const otherSiteCursor = encodeDomainEventFeedCursor({
      sequence: BigInt(5),
      id: '00000000-0000-4000-8000-000000000005',
    });

    await expect(service.listFeed({ cursor: otherSiteCursor })).rejects.toThrow(
      BadRequestException,
    );
    expect(prisma.domainEvent.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          site_id: { in: ['site-1'] },
        }),
      }),
    );
    expect(queryPool.query).not.toHaveBeenCalled();
  });

  it('pages forward by sequence and returns a resumable cursor', async () => {
    const rows = [
      makeRow(BigInt(1), '00000000-0000-4000-8000-000000000001'),
      makeRow(BigInt(2), '00000000-0000-4000-8000-000000000002'),
    ];
    const prisma = {
      domainEvent: {
        findFirst: vi.fn(),
      },
    };
    const queryPool = { query: vi.fn().mockResolvedValue({ rows }) };
    const service = new DomainEventFeedService(
      prisma as never,
      tenantContext as never,
      siteContext as never,
      permissions,
      queryPool,
    );

    const page = await service.listFeed({ pageSize: 1 });
    expect(page.data).toHaveLength(1);
    expect(page.data[0].event_id).toBe('00000000-0000-4000-8000-000000000001');
    expect(page.meta.next_cursor).toBeTruthy();
  });

  it('replaying the same cursor returns the same page', async () => {
    const rows = [
      makeRow(BigInt(1), '00000000-0000-4000-8000-000000000001'),
      makeRow(BigInt(2), '00000000-0000-4000-8000-000000000002'),
    ];
    const anchor = rows[0];
    const prisma = {
      domainEvent: {
        findFirst: vi.fn().mockResolvedValue({
          id: anchor.id,
          sequence: anchor.sequence,
        }),
      },
    };
    const queryPool = {
      query: vi.fn().mockResolvedValue({ rows: [rows[1]] }),
    };
    const service = new DomainEventFeedService(
      prisma as never,
      tenantContext as never,
      siteContext as never,
      permissions,
      queryPool,
    );
    const cursor = encodeDomainEventFeedCursor({
      sequence: anchor.sequence,
      id: anchor.id,
    });

    const first = await service.listFeed({ pageSize: 1, cursor });
    const second = await service.listFeed({ pageSize: 1, cursor });

    expect(first).toEqual(second);
    expect(first.data[0].event_id).toBe('00000000-0000-4000-8000-000000000002');
  });

  it('orders by sequence when occurred_at is identical', async () => {
    const occurredAt = new Date('2026-10-15T08:00:00.000Z');
    const rows = [
      {
        ...makeRow(BigInt(1), '00000000-0000-4000-8000-000000000001'),
        occurred_at: occurredAt,
      },
      {
        ...makeRow(BigInt(2), '00000000-0000-4000-8000-000000000002'),
        occurred_at: occurredAt,
      },
    ];
    const prisma = {
      domainEvent: {
        findFirst: vi.fn(),
      },
    };
    const queryPool = { query: vi.fn().mockResolvedValue({ rows }) };
    const service = new DomainEventFeedService(
      prisma as never,
      tenantContext as never,
      siteContext as never,
      permissions,
      queryPool,
    );

    const page = await service.listFeed({ pageSize: 10 });
    expect(page.data.map((row) => row.sequence)).toEqual(['1', '2']);
  });
});
