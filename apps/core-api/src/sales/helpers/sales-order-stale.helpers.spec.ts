import { describe, expect, it, vi } from 'vitest';
import {
  assertSalesOrderVersionCurrent,
  assertSalesOrderNotStale,
  salesOrderStaleConflict,
} from './sales-order-stale.helpers.js';

const loadedAt = new Date();
const changedAt = new Date(loadedAt.getTime() + 1000);
const loaded = loadedAt.toISOString();

function client(options: { actorId?: string; atLoadedVersion?: boolean } = {}) {
  return {
    auditLog: {
      findFirst: vi
        .fn()
        .mockResolvedValue(
          options.actorId ? { actor_user_id: options.actorId } : null,
        ),
    },
    tenantMember: {
      findMany: vi.fn().mockResolvedValue([
        {
          user: {
            id: 'user-b',
            firebaseUid: null,
            email: 'b@example.com',
            firstName: 'Berta',
            lastName: 'Teiledienst',
            employees: [],
          },
        },
      ]),
    },
    salesOrder: {
      findFirst: vi
        .fn()
        .mockResolvedValue(options.atLoadedVersion ? { id: 'so-1' } : null),
    },
  };
}

type Client = Parameters<typeof salesOrderStaleConflict>[0];

describe('sales order version check (AUT-3355)', () => {
  it('rejects before writing only when a version is sent and differs', async () => {
    const check = (updatedAt: Date, expected?: string) =>
      assertSalesOrderNotStale(
        client() as unknown as Client,
        'tenant-1',
        { id: 'so-1', updatedAt },
        expected,
      );

    await expect(check(changedAt)).resolves.toBeUndefined();
    await expect(check(loadedAt, loaded)).resolves.toBeUndefined();
    await expect(check(changedAt, loaded)).rejects.toMatchObject({
      response: { code: 'SALES_ORDER_STALE' },
    });
  });

  it('names who changed the order, asking only this tenant', async () => {
    const prisma = client({ actorId: 'user-b' });

    const conflict = await salesOrderStaleConflict(
      prisma as unknown as Client,
      'tenant-1',
      'so-1',
      loaded,
    );

    expect(conflict.getResponse()).toEqual({
      code: 'SALES_ORDER_STALE',
      message: expect.any(String),
      changedBy: 'Berta Teiledienst',
    });
    expect(prisma.auditLog.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          tenant_id: 'tenant-1',
          entity_id: 'so-1',
        }),
      }),
    );
    expect(prisma.tenantMember.findMany).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({ tenant_id: 'tenant-1' }),
      }),
    );
  });

  it('omits the name when the audit log has no actor', async () => {
    const conflict = await salesOrderStaleConflict(
      client() as unknown as Client,
      'tenant-1',
      'so-1',
      loaded,
    );

    expect(conflict.getResponse()).not.toHaveProperty('changedBy');
  });

  it('throws after a missed write only when the order left the loaded version', async () => {
    const check = (atLoadedVersion: boolean, expected?: string) =>
      assertSalesOrderVersionCurrent(
        client({ atLoadedVersion }) as unknown as Client,
        { tenantId: 'tenant-1', id: 'so-1', siteId: 'site-1' },
        expected,
      );

    await expect(check(false, loaded)).rejects.toMatchObject({
      response: { code: 'SALES_ORDER_STALE' },
    });
    await expect(check(true, loaded)).resolves.toBeUndefined();
    await expect(check(false)).resolves.toBeUndefined();
  });
});
