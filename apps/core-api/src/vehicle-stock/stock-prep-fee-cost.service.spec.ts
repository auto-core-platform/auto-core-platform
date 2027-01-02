import { describe, expect, it, vi } from 'vitest';
import { BadRequestException, NotFoundException } from '@nestjs/common';
import { Prisma, WorkshopOrderStatus } from '@prisma/client';
import { StockPrepFeeCostService } from './stock-prep-fee-cost.service.js';

const feeLine = (id: string, cost: Prisma.Decimal | null) => ({
  id,
  type: 'FEE',
  description: id,
  quantity: new Prisma.Decimal(1),
  part_execution_status: null,
  deduction_reason: null,
  line_kind: null,
  stock_prep_cost: cost,
  cost_price_est: null,
  catalog_item: null,
});

function setup(status: WorkshopOrderStatus = 'IN_PROGRESS', found = true) {
  const db = {
    workshopOrder: {
      findFirst: vi.fn().mockResolvedValue(
        found
          ? {
              status,
              purpose: 'STOCK_PREP',
              tasks: [
                {
                  line_items: [
                    feeLine('paint', null),
                    feeLine('priced', new Prisma.Decimal(5)),
                  ],
                },
              ],
            }
          : null,
      ),
    },
    workshopTaskLineItem: { updateMany: vi.fn() },
  };
  const service = new StockPrepFeeCostService(
    {
      ...db,
      $transaction: (run: (tx: unknown) => unknown) => run(db),
    } as never,
    { getTenantId: vi.fn().mockResolvedValue('tenant-1') } as never,
    { getSiteId: vi.fn().mockResolvedValue('site-1') } as never,
  );
  return { db, service };
}

describe('StockPrepFeeCostService (AUT-4682)', () => {
  it('lists only the fee lines without a cost, scoped to tenant, site and purpose', async () => {
    const { db, service } = setup();
    await expect(service.list('order-1')).resolves.toEqual({
      lines: [{ lineId: 'paint', description: 'paint' }],
    });
    expect(db.workshopOrder.findFirst.mock.calls[0][0].where).toEqual({
      id: 'order-1',
      tenant_id: 'tenant-1',
      site_id: 'site-1',
      purpose: 'STOCK_PREP',
    });
  });

  it('stores the cost of a line that lacks one', async () => {
    const { db, service } = setup();
    await service.save('order-1', { lines: [{ lineId: 'paint', cost: 0 }] });
    expect(db.workshopTaskLineItem.updateMany).toHaveBeenCalledWith({
      where: { id: 'paint', tenant_id: 'tenant-1' },
      data: { stock_prep_cost: new Prisma.Decimal(0) },
    });
  });

  it('refuses a line that is not missing a cost', async () => {
    const { db, service } = setup();
    await expect(
      service.save('order-1', { lines: [{ lineId: 'priced', cost: 1 }] }),
    ).rejects.toThrow(NotFoundException);
    expect(db.workshopTaskLineItem.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a finished order and an order it cannot see', async () => {
    await expect(setup('COMPLETED').service.list('order-1')).rejects.toThrow(
      BadRequestException,
    );
    await expect(
      setup('IN_PROGRESS', false).service.list('order-1'),
    ).rejects.toThrow(NotFoundException);
  });
});
