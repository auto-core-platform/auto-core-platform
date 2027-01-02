import { describe, expect, it, vi } from 'vitest';
import { CostBearer } from '@prisma/client';
import { WarrantyPayerOptionsService } from './warranty-payer-options.service.js';

const line = (id: string, costBearer: CostBearer | null = null) => ({
  id,
  cost_bearer: costBearer,
});

const task = (
  id: string,
  costBearer: CostBearer,
  lines: ReturnType<typeof line>[],
  payer: string | null = null,
) => ({
  id,
  cost_bearer: costBearer,
  from_recall: false,
  payer_customer_id: payer,
  line_items: lines,
});

/** A car with a running insurer warranty; the brand setting names the manufacturer. */
async function optionsOf(
  tasks: ReturnType<typeof task>[],
  approvals: Array<{
    planned_lines: Array<{ taskId: string }>;
    excluded_line_ids: string[];
  }> = [],
) {
  const tx = {
    workshopOrder: {
      findFirst: vi.fn(async () => ({
        site_id: 's1',
        vehicle_id: 'v1',
        vehicle: { make_brand_id: 7 },
        tasks,
      })),
    },
    site: { findFirst: vi.fn(async () => ({ legal_entity_id: 'le-1' })) },
    costBearerPayer: {
      findMany: vi.fn(async () =>
        [CostBearer.WARRANTY, CostBearer.GOODWILL].map((cost_bearer) => ({
          cost_bearer,
          brand_id: 7,
          legal_entity_id: null,
          payer_customer_id: 'maker',
          labor_price_group: null,
        })),
      ),
    },
    vehicleParty: {
      findMany: vi.fn(async () => [{ customer_id: 'insurer' }]),
    },
    warrantyApprovalRequest: { findMany: vi.fn(async () => approvals) },
    customer: { findMany: vi.fn(async () => []) },
  };
  const service = new WarrantyPayerOptionsService(
    {
      $transaction: (run: (client: unknown) => unknown) => run(tx),
    } as never,
    { getTenantId: async () => 't1' } as never,
    { listAuthorizedSiteIds: async () => ['s1'] } as never,
  );
  const options = await service.getOptions('wo-1');
  return options.task_proposals.map((p) => [
    p.task_id,
    p.cost_bearer,
    p.payer_customer_id,
  ]);
}

describe('WarrantyPayerOptionsService (AUT-4587)', () => {
  const approval = (excluded: string[] = []) => [
    { planned_lines: [{ taskId: 't1' }], excluded_line_ids: excluded },
  ];

  it('proposes the running warranty without an approval', async () => {
    await expect(
      optionsOf([task('t1', CostBearer.WARRANTY, [line('l1')])]),
    ).resolves.toEqual([['t1', 'WARRANTY', 'insurer']]);
  });

  it('shows the brand payer for approved shares, also on a customer task', async () => {
    await expect(
      optionsOf(
        [task('t1', CostBearer.CUSTOMER, [line('l1', CostBearer.GOODWILL)])],
        approval(),
      ),
    ).resolves.toEqual([['t1', 'GOODWILL', 'maker']]);
  });

  it('keeps the running warranty for a line left out of the request', async () => {
    await expect(
      optionsOf(
        [
          task('t1', CostBearer.WARRANTY, [
            line('l1', CostBearer.GOODWILL),
            line('l2'),
          ]),
        ],
        approval(['l2']),
      ),
    ).resolves.toEqual([
      ['t1', 'GOODWILL', 'maker'],
      ['t1', 'WARRANTY', 'insurer'],
    ]);
  });

  it('has nothing for a task with customer work only', async () => {
    await expect(
      optionsOf([task('t1', CostBearer.CUSTOMER, [line('l1')])]),
    ).resolves.toEqual([]);
  });
});
