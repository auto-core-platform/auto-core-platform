import { Prisma } from '@prisma/client';
import {
  loadLaborResolveContext,
  resolveLaborValues,
} from './labor-resolve.helpers.js';
import { pickRateAt } from './labor-price-group-rate.helpers.js';

describe('resolveLaborValues (fitment overrides time only)', () => {
  const operation = { standard_aw: 1.5, hourly_rate: 100 };
  const auditFitment = {
    id: 'f1',
    make: 'Audi',
    model: 'A4 B9',
    year_from: 2015,
    year_to: 2023,
    engine_code: null,
    standard_aw: 2.2,
  };

  it('uses the fitment time for the matching vehicle (Audi A4 B9 2018)', () => {
    const result = resolveLaborValues(operation, [auditFitment], {
      vehicle: { make: 'Audi', model: 'A4 B9', year: 2018, engine_code: null },
      priceGroupRate: null,
    });
    expect(result).toMatchObject({ standardAw: 2.2, timeSource: 'FITMENT' });
  });

  it('falls back to the standard time for other vehicles (Golf VII 2018)', () => {
    const result = resolveLaborValues(operation, [auditFitment], {
      vehicle: {
        make: 'Volkswagen',
        model: 'Golf VII',
        year: 2018,
        engine_code: null,
      },
      priceGroupRate: null,
    });
    expect(result).toMatchObject({ standardAw: 1.5, timeSource: 'OPERATION' });
  });

  it('compares makes alias-normalized (case, spaces, hyphens, diacritics)', () => {
    const result = resolveLaborValues(
      operation,
      [{ ...auditFitment, make: 'Mercedes-Benz', model: 'C 220' }],
      {
        vehicle: {
          make: 'MERCEDES BENZ',
          model: 'c 220',
          year: 2018,
          engine_code: null,
        },
        priceGroupRate: null,
      },
    );
    expect(result.timeSource).toBe('FITMENT');
  });
});

describe('price-group rate valid on the service date (AUT-2144)', () => {
  const base = new Prisma.Decimal('100.00');
  const rates = [
    {
      id: 'r2',
      hourly_rate: new Prisma.Decimal('112.50'),
      valid_from: new Date('2027-01-01T00:00:00.000Z'),
    },
    {
      id: 'r1',
      hourly_rate: new Prisma.Decimal('105.00'),
      valid_from: new Date('2026-06-01T00:00:00.000Z'),
    },
  ];

  it('takes the rate that started on or before the date', () => {
    expect(Number(pickRateAt(base, rates, '2026-12-31'))).toBe(105);
    expect(Number(pickRateAt(base, rates, '2027-01-01'))).toBe(112.5);
  });

  it('falls back to the base rate before the first change', () => {
    expect(Number(pickRateAt(base, rates, '2026-05-31'))).toBe(100);
  });

  it('the resolve context asks for the rate of the given date, tenant-scoped', async () => {
    const findFirst = jest.fn().mockResolvedValue({
      labor_price_group: {
        hourly_rate: base,
        is_active: true,
        rates: [{ hourly_rate: new Prisma.Decimal('112.50') }],
      },
    });
    const context = await loadLaborResolveContext(
      { customer: { findFirst } } as never,
      'tenant-1',
      { customerId: 'c1', date: '2027-01-15' },
    );
    expect(Number(context.priceGroupRate)).toBe(112.5);
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { id: 'c1', tenant_id: 'tenant-1' },
        select: {
          labor_price_group: {
            select: expect.objectContaining({
              rates: expect.objectContaining({
                where: {
                  valid_from: { lte: new Date('2027-01-15T00:00:00.000Z') },
                },
              }),
            }),
          },
        },
      }),
    );
  });

  it('uses the base rate when no change applies yet', async () => {
    const findFirst = jest.fn().mockResolvedValue({
      labor_price_group: { hourly_rate: base, is_active: true, rates: [] },
    });
    const context = await loadLaborResolveContext(
      { customer: { findFirst } } as never,
      'tenant-1',
      { customerId: 'c1' },
    );
    expect(Number(context.priceGroupRate)).toBe(100);
  });
});
