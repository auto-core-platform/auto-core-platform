import { describe, expect, it, vi } from 'vitest';
import { ConflictException } from '@nestjs/common';
import { WorkshopOrderStatus } from '@prisma/client';
import { loadOrderForWrite } from './workshop-estimate-order-access.js';
import { WORKSHOP_ESTIMATE_OPEN_ORDER_STATUSES } from './workshop-estimate.constants.js';
import type { EstimateDbClient } from './workshop-estimate-order.select.js';
import type { EstimateScope } from './workshop-estimate-scope.js';

const SCOPE: EstimateScope = { tenantId: 't1', siteId: 's1' };

function clientWithStatus(status: WorkshopOrderStatus): EstimateDbClient {
  return {
    workshopOrder: {
      findFirst: vi.fn().mockResolvedValue({ id: 'o1', status }),
    },
  } as unknown as EstimateDbClient;
}

describe('loadOrderForWrite (AUT-1919)', () => {
  it('lists scheduled, intake and in-progress orders as estimatable', () => {
    expect([...WORKSHOP_ESTIMATE_OPEN_ORDER_STATUSES].sort()).toEqual(
      [
        WorkshopOrderStatus.INTAKE,
        WorkshopOrderStatus.IN_PROGRESS,
        WorkshopOrderStatus.SCHEDULED,
      ].sort(),
    );
  });

  it.each([
    WorkshopOrderStatus.SCHEDULED,
    WorkshopOrderStatus.INTAKE,
    WorkshopOrderStatus.IN_PROGRESS,
  ])('accepts a %s order', async (status) => {
    await expect(
      loadOrderForWrite(clientWithStatus(status), SCOPE, 'o1'),
    ).resolves.toMatchObject({ status });
  });

  it.each([WorkshopOrderStatus.COMPLETED, WorkshopOrderStatus.INVOICED])(
    'rejects a %s order with WORKSHOP_ORDER_NOT_ESTIMATABLE',
    async (status) => {
      const result = loadOrderForWrite(clientWithStatus(status), SCOPE, 'o1');
      await expect(result).rejects.toBeInstanceOf(ConflictException);
      await expect(result).rejects.toMatchObject({
        response: { code: 'WORKSHOP_ORDER_NOT_ESTIMATABLE' },
      });
    },
  );
});
