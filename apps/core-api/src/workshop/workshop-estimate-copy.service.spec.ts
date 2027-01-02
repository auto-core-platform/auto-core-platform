import { describe, expect, it, vi } from 'vitest';
import { BadRequestException } from '@nestjs/common';
import { Prisma, WorkshopLineItemType } from '@prisma/client';
import { WorkshopEstimateCopyService } from './workshop-estimate-copy.service.js';

function setup(reused: boolean) {
  const none = { findMany: vi.fn().mockResolvedValue([]) };
  const prisma = {
    laborOperation: none,
    laborCategory: none,
    standardFee: none,
    customer: { findFirst: vi.fn().mockResolvedValue(null) },
    workshopEstimateVersion: {
      findFirst: vi.fn().mockResolvedValue({
        status: 'DRAFT',
        snapshot: null,
        estimate: { workshop_order_id: 'source' },
      }),
    },
    workshopTask: {
      findMany: vi.fn().mockResolvedValue([
        {
          title: 'Service',
          cost_bearer: null,
          line_items: [
            {
              id: 'line-1',
              type: WorkshopLineItemType.LABOR,
              item_no: 'LAB',
              description: 'Service',
              quantity: new Prisma.Decimal(1),
              unit_price: new Prisma.Decimal(80),
              linked_line_id: null,
              deduction_reason: null,
              standard_fee_auto: false,
              package_version_id: null,
              standard_fee_id: null,
              labor_operation_id: null,
              labor_category_id: null,
              catalog_item_id: null,
              standard_aw: null,
              is_fixed_price: false,
              gross_unit_price: null,
              line_discount_value: null,
              part_execution_status: null,
              cost_bearer: null,
              customer_share_pct: null,
            },
          ],
        },
      ]),
      findFirst: vi.fn().mockResolvedValue(null),
    },
    user: { findUnique: vi.fn().mockResolvedValue({ id: 'user-1' }) },
    tenantMember: { findFirst: vi.fn().mockResolvedValue({ id: 'tm-1' }) },
    siteMembership: { findFirst: vi.fn().mockResolvedValue({ id: 'sm-1' }) },
  };
  const quotes = {
    target: vi.fn().mockResolvedValue({ target: 'NEW_ORDER' }),
    create: vi.fn().mockResolvedValue({
      orderId: 'order',
      versionId: 'version',
      reused,
      estimateCreated: true,
    }),
  };
  const tasks = {
    createTasksWithLines: vi
      .fn()
      .mockRejectedValue(new BadRequestException('refused line')),
  };
  const discards = { discard: vi.fn() };
  const intake = { cancelOrder: vi.fn() };
  const service = new WorkshopEstimateCopyService(
    prisma as never,
    {
      getAuthenticatedUser: () => ({ role: 'OWNER', userId: 'u-1' }),
      getTenantId: () => Promise.resolve('tenant'),
    } as never,
    { getSiteId: () => Promise.resolve('site') } as never,
    quotes as never,
    tasks as never,
    discards as never,
    intake as never,
  );
  const copy = () =>
    service.copy('source-version', { customerId: 'c', vehicleId: 'v' });
  return { copy, discards, intake };
}

describe('WorkshopEstimateCopyService (AUT-3893)', () => {
  it('discards the draft and cancels the new order when a line is refused', async () => {
    const { copy, discards, intake } = setup(false);

    await expect(copy()).rejects.toThrow('refused line');

    expect(discards.discard).toHaveBeenCalledTimes(1);
    expect(discards.discard).toHaveBeenCalledWith('version');
    expect(intake.cancelOrder).toHaveBeenCalledTimes(1);
    expect(intake.cancelOrder).toHaveBeenCalledWith('order');
  });

  it('keeps an order that was already open and only discards the draft', async () => {
    const { copy, discards, intake } = setup(true);

    await expect(copy()).rejects.toThrow('refused line');

    expect(discards.discard).toHaveBeenCalledTimes(1);
    expect(intake.cancelOrder).not.toHaveBeenCalled();
  });

  it('reports the refused line even when the cleanup fails too', async () => {
    const { copy, discards } = setup(false);
    discards.discard.mockRejectedValue(new Error('cleanup failed'));

    await expect(copy()).rejects.toThrow('refused line');
  });
});
