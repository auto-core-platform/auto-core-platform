import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  loadLaborResolveContext,
  pickLaborTime,
  resolveLaborValues,
  appliedFixedPrice,
  fixedPriceField,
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
    const findFirst = vi.fn().mockResolvedValue({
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
    const findFirst = vi.fn().mockResolvedValue({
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

describe('pickLaborTime never guesses (AUT-4329)', () => {
  const golf = {
    make: 'Volkswagen',
    model: 'Golf VII',
    year: 2015,
    engine_code: null as string | null,
  };
  const fitment = (
    id: string,
    standard_aw: number,
    over: {
      year_from?: number;
      year_to?: number;
      engine_code?: string;
    } = {},
  ) => ({
    id,
    make: 'Volkswagen',
    model: 'Golf VII',
    year_from: null,
    year_to: null,
    engine_code: null,
    standard_aw,
    ...over,
  });

  it('uses the time of several equally good entries that agree', () => {
    const result = pickLaborTime(
      10,
      [
        fitment('a', 22, { year_from: 2012, year_to: 2016 }),
        fitment('b', 22, { year_from: 2014, year_to: 2019 }),
      ],
      golf,
    );
    expect(result).toEqual({ standardAw: 22, timeSource: 'FITMENT' });
  });

  it('returns the candidates and no time when overlapping years differ', () => {
    const result = pickLaborTime(
      10,
      [
        fitment('b', 30, { year_from: 2014, year_to: 2019 }),
        fitment('a', 22, { year_from: 2012, year_to: 2016 }),
      ],
      golf,
    );
    expect(result).toMatchObject({
      standardAw: null,
      timeSource: 'AMBIGUOUS',
      ambiguityReason: 'SEVERAL_TIMES',
      candidates: [
        { fitmentId: 'a', standardAw: 22, yearFrom: 2012, yearTo: 2016 },
        { fitmentId: 'b', standardAw: 30, yearFrom: 2014, yearTo: 2019 },
      ],
    });
  });

  it('says the engine code is missing when only that decides the time', () => {
    const fitments = [fitment('a', 22, { engine_code: 'CJSA' })];
    expect(pickLaborTime(10, fitments, golf)).toMatchObject({
      timeSource: 'AMBIGUOUS',
      ambiguityReason: 'ENGINE_CODE_MISSING',
      candidates: [
        { fitmentId: null, standardAw: 10 },
        { fitmentId: 'a', standardAw: 22, engineCode: 'CJSA' },
      ],
    });
    expect(
      pickLaborTime(10, fitments, { ...golf, engine_code: 'cjsa' }),
    ).toEqual({ standardAw: 22, timeSource: 'FITMENT' });
    expect(
      pickLaborTime(10, fitments, { ...golf, engine_code: 'OTHER' }),
    ).toEqual({ standardAw: 10, timeSource: 'OPERATION' });
  });

  it('is sure without an engine code when every engine has the general time', () => {
    const result = pickLaborTime(
      10,
      [fitment('a', 10, { engine_code: 'CJSA' })],
      golf,
    );
    expect(result).toEqual({ standardAw: 10, timeSource: 'OPERATION' });
  });
});

describe('fixed price (AUT-4352)', () => {
  const operation = { standard_aw: 1.5, fixed_price_net: 49 };

  it('applies a fixed price and keeps free of charge apart from no price', () => {
    expect(appliedFixedPrice(operation)).toBe(49);
    expect(appliedFixedPrice({ ...operation, fixed_price_net: 0 })).toBe(0);
    expect(
      appliedFixedPrice({ ...operation, fixed_price_net: null }),
    ).toBeUndefined();
    expect(fixedPriceField({ ...operation, fixed_price_net: null })).toEqual({});
  });

  it('applies a fixed price without a time', () => {
    expect(
      appliedFixedPrice(
        { standard_aw: 0, fixed_price_net: 35, fixed_price_follows_price_group: true },
        90,
      ),
    ).toBe(35);
  });

  it('keeps the fixed price for a price group unless the operation says otherwise', () => {
    expect(appliedFixedPrice(operation, 90)).toBe(49);
    expect(
      appliedFixedPrice(
        { ...operation, fixed_price_follows_price_group: true },
        90,
      ),
    ).toBeUndefined();
    expect(
      appliedFixedPrice({ ...operation, fixed_price_follows_price_group: true }),
    ).toBe(49);
  });
});
