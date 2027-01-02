import { describe, expect, it, vi } from 'vitest';
import { UnprocessableEntityException } from '@nestjs/common';
import {
  CostBearer,
  Prisma,
  WorkshopLineItemType,
  WorkshopOrderStatus,
} from '@prisma/client';
import { buildEstimateSnapshotInTx } from './workshop-estimate-snapshot-builder.js';

const dec = (value: string) => new Prisma.Decimal(value);

function lineOf(id: string, unitPrice: string) {
  return {
    id,
    type: WorkshopLineItemType.PART,
    item_no: id,
    description: id,
    quantity: dec('1'),
    unit_price: dec(unitPrice),
    gross_unit_price: null,
    part_execution_status: null,
    package_version_id: null,
    cost_bearer: null,
    customer_share_pct: null,
  };
}

/** Only what the builder reads before the totals check; everything after it would need a full order. */
function fakeTx(unitPrices: string[]) {
  const order = {
    id: 'order-1',
    status: WorkshopOrderStatus.IN_PROGRESS,
    customer: null,
    tasks: [
      {
        id: 'task-1',
        cost_bearer: CostBearer.CUSTOMER,
        line_items: unitPrices.map((price, index) =>
          lineOf(`L${index}`, price),
        ),
      },
    ],
  };
  return {
    workshopOrder: { findFirst: vi.fn().mockResolvedValue(order) },
    site: { findFirst: vi.fn().mockResolvedValue(null) },
    financeSettings: { findFirst: vi.fn().mockResolvedValue(null) },
    revenueGroup: { findMany: vi.fn().mockResolvedValue([]) },
    $queryRaw: vi.fn().mockResolvedValue([]),
    workshopEstimateVersion: { updateMany: vi.fn(), update: vi.fn() },
  };
}

const scope = { tenantId: 'tenant-1', siteId: 'site-1' } as never;
const version = {
  version: 1,
  estimate: { estimate_number: 'KV-1', workshop_order_id: 'order-1' },
};

describe('buildEstimateSnapshotInTx total cap (AUT-2495)', () => {
  it.each(['preview', 'send'] as const)(
    'answers 422 ESTIMATE_TOTAL_TOO_LARGE in %s mode when the lines add up above the cap and writes nothing',
    async (mode) => {
      const tx = fakeTx(['6000000.00', '6000000.00']);

      const result = buildEstimateSnapshotInTx(tx as never, {
        scope,
        version,
        mode,
      });

      await expect(result).rejects.toBeInstanceOf(UnprocessableEntityException);
      await expect(result).rejects.toMatchObject({
        response: { code: 'ESTIMATE_TOTAL_TOO_LARGE' },
      });
      expect(tx.workshopEstimateVersion.updateMany).not.toHaveBeenCalled();
      expect(tx.workshopEstimateVersion.update).not.toHaveBeenCalled();
    },
  );

  it('does not trip the cap for a normal total (it fails later on the missing customer instead)', async () => {
    const tx = fakeTx(['100.00']);

    await expect(
      buildEstimateSnapshotInTx(tx as never, {
        scope,
        version,
        mode: 'preview',
      }),
    ).rejects.toMatchObject({
      response: { code: 'ESTIMATE_CUSTOMER_REQUIRED' },
    });
  });
});

describe('buildEstimateSnapshotInTx send blockers (AUT-4774)', () => {
  const blocked = [
    ['a zero price', lineOf('L0', '0')],
    [
      'a fitment note',
      { ...lineOf('L0', '10.00'), fitment_notes: 'Passt laut Kunde' },
    ],
  ] as const;
  const build = (line: ReturnType<typeof lineOf>, mode: 'preview' | 'send') => {
    const tx = fakeTx([]);
    tx.workshopOrder.findFirst.mockResolvedValue({
      id: 'order-1',
      status: WorkshopOrderStatus.IN_PROGRESS,
      customer: null,
      tasks: [
        { id: 'task-1', cost_bearer: CostBearer.CUSTOMER, line_items: [line] },
      ],
    });
    return buildEstimateSnapshotInTx(tx as never, { scope, version, mode });
  };

  it.each(blocked)('refuses to send with %s', async (_reason, line) => {
    await expect(build(line, 'send')).rejects.toMatchObject({
      response: { code: 'ESTIMATE_CUSTOMER_SEND_BLOCKED' },
    });
  });

  it.each(blocked)(
    'lets the preview pass with %s (it stops later on the missing customer)',
    async (_reason, line) => {
      await expect(build(line, 'preview')).rejects.toMatchObject({
        response: { code: 'ESTIMATE_CUSTOMER_REQUIRED' },
      });
    },
  );
});
