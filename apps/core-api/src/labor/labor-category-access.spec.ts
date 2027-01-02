import { beforeEach, describe, expect, it, vi } from 'vitest';
import { forbiddenPermission } from '../permissions/forbidden-permission.js';
import type { TenantContextService } from '../common/services/tenant-context.service.js';
import type { PermissionResolver } from '../permissions/permission-resolver.js';
import { LaborCategoryAccess } from './labor-category-access.js';
import type { LaborCategoryService } from './labor-category.service.js';
import type { LaborCostRateAccess } from './labor-cost-rate-access.js';
import type { LaborPriceGroupService } from './labor-price-group.service.js';
import { LaborController } from './labor.controller.js';
import type { LaborService } from './labor.service.js';

/** AUT-3443: the built-in roles hold both labor rights together, so the split is tested here. */
describe('bulk rate with categories needs labor.category.manage', () => {
  const bulkUpdateRate = vi.fn();
  const controllerFor = (permissions: string[]) =>
    new LaborController(
      { bulkUpdateRate } as unknown as LaborService,
      {} as LaborCategoryService,
      {} as LaborPriceGroupService,
      {} as LaborCostRateAccess,
      new LaborCategoryAccess(
        {
          getAuthenticatedUser: () => ({ userId: 'u' }),
          getTenantId: () => Promise.resolve('tenant-1'),
        } as unknown as TenantContextService,
        {
          resolve: () => Promise.resolve({ permissions: new Set(permissions) }),
        } as unknown as PermissionResolver,
      ),
    );

  beforeEach(() => {
    bulkUpdateRate.mockReset();
  });

  it('is 403 with only labor.operation.manage', async () => {
    await expect(
      controllerFor(['labor.operation.manage']).bulkUpdateRate({
        hourlyRate: 105,
        includeCategories: true,
      }),
    ).rejects.toMatchObject({ status: forbiddenPermission().getStatus() });
    expect(bulkUpdateRate).not.toHaveBeenCalled();
  });

  it.each([
    ['without categories', ['labor.operation.manage'], false],
    [
      'with both rights',
      ['labor.operation.manage', 'labor.category.manage'],
      true,
    ],
  ])('runs %s', async (_name, permissions, includeCategories) => {
    const dto = { hourlyRate: 105, includeCategories };
    await controllerFor(permissions).bulkUpdateRate(dto);
    expect(bulkUpdateRate).toHaveBeenCalledWith(dto);
  });
});
