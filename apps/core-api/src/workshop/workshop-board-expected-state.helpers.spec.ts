import { describe, expect, it, vi } from 'vitest';
import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import {
  assertBoardStateUnchanged,
  expectedBoardStateWhere,
} from './workshop-board-expected-state.helpers.js';

const current = {
  order_number: 'WO-1',
  mechanic_id: 'mech-b' as string | null,
  bay_id: null as string | null,
  mechanic: { name: 'Lukas Hofer' } as { name: string } | null,
  bay: null as { name: string } | null,
};

function setup(row: typeof current | null = current) {
  const findFirst = vi.fn(async () => row);
  const tx = {
    workshopOrder: { findFirst },
  } as unknown as Prisma.TransactionClient;
  const check = (expected: {
    expectedMechanicId?: string | null;
    expectedBayId?: string | null;
  }) =>
    assertBoardStateUnchanged(tx, {
      tenantId: 'tenant-1',
      siteId: 'site-1',
      orderId: 'order-1',
      expected,
    });
  return { findFirst, check };
}

async function conflictBody(promise: Promise<void>) {
  const error = await promise.then(
    () => null,
    (reason: unknown) => reason,
  );
  expect(error).toBeInstanceOf(ConflictException);
  return (error as ConflictException).getResponse();
}

describe('workshop board expected state (AUT-3747)', () => {
  it('reads nothing when the caller sends no expected state', async () => {
    const { findFirst, check } = setup();
    await check({});
    expect(findFirst).not.toHaveBeenCalled();
  });

  it('passes a matching state and scopes the read to tenant and site', async () => {
    const { findFirst, check } = setup();
    await check({ expectedMechanicId: 'mech-b', expectedBayId: null });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'order-1', tenant_id: 'tenant-1', site_id: 'site-1' },
      }),
    );
  });

  it('names the current mechanic on a mismatch', async () => {
    const { check } = setup();
    expect(
      await conflictBody(check({ expectedMechanicId: 'mech-a' })),
    ).toMatchObject({
      code: 'WORKSHOP_BOARD_ASSIGNMENT_CHANGED',
      orderNumber: 'WO-1',
      assignee: 'Lukas Hofer',
    });
  });

  it('reports a removed assignment without a name', async () => {
    const { check } = setup();
    expect(await conflictBody(check({ expectedBayId: 'bay-a' }))).toMatchObject(
      {
        code: 'WORKSHOP_BOARD_ASSIGNMENT_REMOVED',
        orderNumber: 'WO-1',
      },
    );
  });

  it('leaves a vanished order to the write', async () => {
    const { check } = setup(null);
    await expect(check({ expectedMechanicId: null })).resolves.toBeUndefined();
  });

  it('puts only the sent fields into the write condition, null included', () => {
    expect(expectedBoardStateWhere({})).toEqual({});
    expect(expectedBoardStateWhere({ expectedMechanicId: null })).toEqual({
      mechanic_id: null,
    });
    expect(expectedBoardStateWhere({ expectedBayId: 'bay-a' })).toEqual({
      bay_id: 'bay-a',
    });
  });
});
