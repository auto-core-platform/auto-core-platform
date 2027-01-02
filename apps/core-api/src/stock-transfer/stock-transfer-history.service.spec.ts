import { describe, expect, it, vi } from 'vitest';
import { NotFoundException } from '@nestjs/common';
import type { PrismaService } from '../prisma/prisma.service.js';
import type { StockTransferAccessService } from './stock-transfer-access.service.js';
import { StockTransferHistoryService } from './stock-transfer-history.service.js';

function build(transfer: unknown) {
  const prisma = {
    stockTransfer: { findFirst: vi.fn().mockResolvedValue(transfer) },
    auditLog: { findMany: vi.fn().mockResolvedValue([]) },
    inventoryTransaction: { findMany: vi.fn().mockResolvedValue([]) },
    stockTransferCommand: { findMany: vi.fn().mockResolvedValue([]) },
    tenantMember: {
      findMany: vi.fn().mockResolvedValue([
        {
          user: {
            id: 'u1',
            email: 'ben@example.com',
            firstName: 'Ben',
            lastName: 'Maier',
          },
        },
      ]),
    },
  };
  const access = {
    loadCallerAccess: vi.fn().mockResolvedValue({
      tenantId: 'tenant-1',
      userId: 'u1',
      isAdmin: false,
      accessBySite: new Map([['site-from', 'MANAGER']]),
    }),
  };
  const service = new StockTransferHistoryService(
    prisma as unknown as PrismaService,
    access as unknown as StockTransferAccessService,
  );
  return { service, prisma };
}

describe('StockTransferHistoryService', () => {
  it('scopes every read to the tenant and the caller sites and returns names', async () => {
    const { service, prisma } = build({
      createdAt: new Date('2026-12-01T08:00:00Z'),
      status: 'REQUESTED',
      from_site_id: 'site-from',
      to_site_id: 'site-to',
      requested_by_user_id: 'u1',
      approved_by_user_id: null,
      shipped_by_user_id: null,
      reject_reason: null,
      cancel_reason: null,
    });
    const events = await service.history('t1');
    expect(events).toEqual([
      expect.objectContaining({ kind: 'REQUESTED', actorName: 'Ben Maier' }),
    ]);
    expect(prisma.stockTransfer.findFirst.mock.calls[0][0].where).toEqual({
      id: 't1',
      tenant_id: 'tenant-1',
      OR: [
        { from_site_id: { in: ['site-from'] } },
        { to_site_id: { in: ['site-from'] } },
      ],
    });
    expect(prisma.auditLog.findMany.mock.calls[0][0].where.tenant_id).toBe(
      'tenant-1',
    );
    expect(
      prisma.inventoryTransaction.findMany.mock.calls[0][0].where.tenant_id,
    ).toBe('tenant-1');
    expect(prisma.stockTransferCommand.findMany.mock.calls[0][0].where).toEqual(
      { tenant_id: 'tenant-1', transfer_id: 't1', action: 'RETURN' },
    );
    expect(prisma.tenantMember.findMany.mock.calls[0][0].where.tenant_id).toBe(
      'tenant-1',
    );
  });

  it('answers 404 for a transfer outside the caller sites', async () => {
    const { service } = build(null);
    await expect(service.history('t1')).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });
});
