import { describe, expect, it } from 'vitest';
import { plainToInstance } from 'class-transformer';
import { validateSync } from 'class-validator';
import {
  VehicleStockAgeReportQueryDto,
  VehicleStockMarginReportQueryDto,
} from './vehicle-stock-reports.dto.js';

describe('vehicle stock report query DTOs', () => {
  it.each([
    [VehicleStockAgeReportQueryDto, { page: '1e308' }],
    [
      VehicleStockMarginReportQueryDto,
      {
        from: '2026-10-01',
        to: '2026-10-31',
        page: '1e308',
      },
    ],
  ])(
    'rejects page values whose Prisma skip offset cannot be represented safely',
    (Dto, query) => {
      const dto = plainToInstance(Dto, query);

      expect(validateSync(dto)).not.toHaveLength(0);
    },
  );

  it.each([
    [VehicleStockAgeReportQueryDto, {}, 'cost_basis:desc', true],
    [VehicleStockAgeReportQueryDto, {}, 'asking_price:asc', true],
    [VehicleStockAgeReportQueryDto, {}, 'gross_margin_eur:desc', false],
    [VehicleStockAgeReportQueryDto, {}, 'cost_basis:sideways', false],
    [VehicleStockAgeReportQueryDto, {}, 'cost_basis; drop', false],
    [
      VehicleStockMarginReportQueryDto,
      { from: '2026-10-01', to: '2026-10-31' },
      'gross_margin_percent:asc',
      true,
    ],
    [
      VehicleStockMarginReportQueryDto,
      { from: '2026-10-01', to: '2026-10-31' },
      'cost_basis:desc',
      false,
    ],
  ])('validates the sort of %o query', (Dto, base, sort, valid) => {
    const dto = plainToInstance(Dto, { ...base, sort });

    expect(validateSync(dto).length === 0).toBe(valid);
  });

  it('limits the search term length', () => {
    const dto = plainToInstance(VehicleStockAgeReportQueryDto, {
      q: 'x'.repeat(101),
    });

    expect(validateSync(dto)).not.toHaveLength(0);
  });
});
