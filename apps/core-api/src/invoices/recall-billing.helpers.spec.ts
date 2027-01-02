import { describe, expect, it, vi } from 'vitest';
import { ConflictException } from '@nestjs/common';
import {
  assertRecallBillingConfirmed,
  findRecallTasksWithoutPayer,
} from './recall-billing.helpers.js';

const order = (confirmedAt: Date | null = null) => ({
  id: 'wo-1',
  recall_billing_confirmed_at: confirmedAt,
  tasks: [
    { from_recall: true, line_items: [{ id: 'recall-line' }] },
    { from_recall: false, line_items: [{ id: 'other-line' }] },
  ],
});

const line = (id: string) => ({ id }) as never;

function buildTx() {
  return {
    workshopOrder: { updateMany: vi.fn() },
    costBearerPayer: { findMany: vi.fn().mockResolvedValue([]) },
    site: {
      findFirst: vi.fn().mockResolvedValue({ legal_entity_id: 'le-1' }),
    },
    customer: { findMany: vi.fn().mockResolvedValue([]) },
  };
}

describe('assertRecallBillingConfirmed (AUT-4590)', () => {
  const run = (
    tx: ReturnType<typeof buildTx>,
    over: { lines?: string[]; confirmed?: boolean; confirmedAt?: Date },
  ) =>
    assertRecallBillingConfirmed(tx as never, {
      tenantId: 't-1',
      order: order(over.confirmedAt ?? null),
      lines: (over.lines ?? ['recall-line']).map(line),
      confirmed: over.confirmed,
    });

  it('refuses unconfirmed recall work and writes nothing', async () => {
    const tx = buildTx();
    await expect(run(tx, {})).rejects.toMatchObject({
      constructor: ConflictException,
      response: { code: 'RECALL_BILLING_CONFIRMATION_REQUIRED' },
    });
    expect(tx.workshopOrder.updateMany).not.toHaveBeenCalled();
  });

  it('keeps the confirmation on the order', async () => {
    const tx = buildTx();
    await run(tx, { confirmed: true });
    expect(tx.workshopOrder.updateMany).toHaveBeenCalledWith({
      where: { id: 'wo-1', tenant_id: 't-1' },
      data: { recall_billing_confirmed_at: expect.any(Date) },
    });
  });

  it.each([
    ['an order confirmed before', { confirmedAt: new Date() }],
    ['lines without recall work', { lines: ['other-line'] }],
  ])('passes %s', async (_name, over) => {
    const tx = buildTx();
    await run(tx, over);
    expect(tx.workshopOrder.updateMany).not.toHaveBeenCalled();
  });
});

describe('findRecallTasksWithoutPayer (AUT-4590)', () => {
  const tasks = [
    { id: 'recall', from_recall: true, cost_bearer: 'WARRANTY' as const },
    { id: 'changed', from_recall: true, cost_bearer: 'CUSTOMER' as const },
    { id: 'manual', from_recall: false, cost_bearer: 'WARRANTY' as const },
  ];

  it('lists only recall tasks whose cost bearer has no payer', async () => {
    const tx = buildTx();
    await expect(
      findRecallTasksWithoutPayer(tx as never, 't-1', {
        site_id: 's-1',
        tasks,
      }),
    ).resolves.toEqual(['recall']);
  });

  it('lists nothing once a payer is set up', async () => {
    const tx = buildTx();
    tx.costBearerPayer.findMany.mockResolvedValue([
      {
        cost_bearer: 'WARRANTY',
        brand_id: null,
        legal_entity_id: null,
        payer_customer_id: 'c',
        labor_price_group: null,
      },
    ]);
    await expect(
      findRecallTasksWithoutPayer(tx as never, 't-1', {
        site_id: 's-1',
        tasks,
      }),
    ).resolves.toEqual([]);
  });

  it('counts a payer chosen on the task (AUT-4587)', async () => {
    const tx = buildTx();
    await expect(
      findRecallTasksWithoutPayer(tx as never, 't-1', {
        site_id: 's-1',
        tasks: [{ ...tasks[0], payer_customer_id: 'chosen' }],
      }),
    ).resolves.toEqual([]);
  });
});
