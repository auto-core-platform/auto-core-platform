import {
  ForbiddenException,
  UnprocessableEntityException,
} from '@nestjs/common';
import { Prisma } from '@prisma/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const consume = vi.fn<(...args: unknown[]) => Promise<unknown>>();
vi.doMock(
  '../parts-requisition/parts-requisition-lifecycle.helpers.js',
  () => ({ executeConsumeReservation: consume }),
);
const { WorkshopPartLineActionsService } =
  await import('./workshop-part-line-actions.service.js');

describe('WorkshopPartLineActionsService.issue', () => {
  const tx = {
    invoiceItem: { findFirst: vi.fn<(...args: unknown[]) => Promise<unknown>>() },
    workshopTaskLineItem: {
      findFirst: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
    partsReservation: {
      findMany: vi.fn<(...args: unknown[]) => Promise<unknown>>(),
    },
    auditLog: { create: vi.fn<(...args: unknown[]) => Promise<unknown>>() },
  };
  const prisma = {
    $transaction: vi.fn((fn: (t: typeof tx) => unknown) => fn(tx)),
  };
  const tenantContext = {
    getTenantId: vi.fn<() => Promise<string>>().mockResolvedValue('tenant-1'),
    getAuthenticatedUser: vi.fn(),
  };
  const siteContext = {
    getSiteId: vi.fn<() => Promise<string>>().mockResolvedValue('site-1'),
  };
  const ledger = {};
  let service: InstanceType<typeof WorkshopPartLineActionsService>;

  beforeEach(() => {
    vi.clearAllMocks();
    tenantContext.getAuthenticatedUser.mockReturnValue({ role: 'SALES' });
    service = new WorkshopPartLineActionsService(
      prisma as never,
      tenantContext as never,
      siteContext as never,
      ledger as never,
      {} as never,
      {} as never,
    );
  });

  it('books the whole staged quantity out of the tote and audits the actor', async () => {
    tx.workshopTaskLineItem.findFirst.mockResolvedValue({
      id: 'li-1',
      description: 'Bremsbelag',
      part_execution_status: 'STAGED',
    });
    tx.partsReservation.findMany.mockResolvedValue([
      { id: 'r1', quantity_staged: new Prisma.Decimal(1) },
      { id: 'r2', quantity_staged: new Prisma.Decimal(1) },
    ]);

    await service.issue('wo-1', 'task-1', 'li-1');

    expect(consume).toHaveBeenCalledWith(
      tx,
      'tenant-1',
      'site-1',
      'r1',
      { quantity: 2 },
      ledger,
    );
    expect(tx.auditLog.create.mock.calls[0][0]).toMatchObject({
      data: {
        entity_id: 'li-1',
        source: 'workshop-part-issue',
        after: { part_execution_status: 'CONSUMED' },
      },
    });
  });

  it('answers 422 WORKSHOP_PART_NOT_STAGED when nothing is staged (picking not done)', async () => {
    tx.workshopTaskLineItem.findFirst.mockResolvedValue({
      id: 'li-1',
      description: 'Bremsbelag',
      part_execution_status: 'PENDING_PICK',
    });
    tx.partsReservation.findMany.mockResolvedValue([]);

    const error = await service
      .issue('wo-1', 'task-1', 'li-1')
      .catch((e: unknown) => e);

    expect(error).toBeInstanceOf(UnprocessableEntityException);
    expect((error as UnprocessableEntityException).getResponse()).toMatchObject(
      { code: 'WORKSHOP_PART_NOT_STAGED' },
    );
    expect(consume).not.toHaveBeenCalled();
  });

  it.each(['TECH', 'ACCOUNTING'])(
    'refuses issue and cancel for role %s',
    async (role) => {
      tenantContext.getAuthenticatedUser.mockReturnValue({ role });
      await expect(
        service.issue('wo-1', 'task-1', 'li-1'),
      ).rejects.toBeInstanceOf(ForbiddenException);
      await expect(service.cancelRequest('li-1')).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    },
  );
});
