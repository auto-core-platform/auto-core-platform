import { beforeEach, describe, expect, it, vi } from 'vitest';
import { VehicleController } from './vehicle.controller.js';
import type { FindAllVehiclesQueryDto } from './dto/find-all-vehicles-query.dto.js';

describe('VehicleController page-mode pagination (AUT-2619)', () => {
  const findAll = vi.fn().mockResolvedValue({ data: [], meta: {} });
  const controller = new VehicleController(
    { findAll } as never,
    { assertNoOffsetCustomFieldFilters: vi.fn() } as never,
    {} as never,
    {} as never,
  );

  beforeEach(() => {
    findAll.mockClear();
  });

  it.each([
    { pageSize: '-1' },
    { pageSize: '0' },
    { pageSize: 'abc' },
    { page: 'abc' },
    { page: '-5' },
    { limit: '10' },
  ])('rejects %j with 400 INVALID_PAGINATION', async (query) => {
    await expect(
      controller.findAll(query),
    ).rejects.toMatchObject({ response: { code: 'INVALID_PAGINATION' } });
    expect(findAll).not.toHaveBeenCalled();
  });

  it('passes valid values through as numbers', async () => {
    await controller.findAll({ page: '2', pageSize: '30' });
    expect(findAll).toHaveBeenCalledWith(
      expect.objectContaining({ page: 2, pageSize: 30 }),
    );
  });
});
