import { describe, expect, it, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  assertLineTaxRatesAllowed,
  lineTaxResponseFields,
  orderTaxRateFields,
} from './workshop-line-tax-rate.helpers.js';

describe('workshop line tax rate helpers (AUT-4368)', () => {
  const siteIn = (
    country_iso: string,
    stored: Array<{ id: string; tax_rate: Prisma.Decimal | null }> = [],
  ) => {
    const findFirst = vi
      .fn()
      .mockResolvedValue({ legal_entity: { country_iso } });
    const findMany = vi.fn().mockResolvedValue(stored);
    return {
      findFirst,
      findMany,
      prisma: {
        site: { findFirst },
        workshopTaskLineItem: { findMany },
      } as never,
    };
  };
  const check = (
    prisma: never,
    items: Array<{ id?: string; taxRate?: number }>,
  ) => assertLineTaxRatesAllowed(prisma, 't', 's', 'task', items);

  it('accepts the rates of the country and refuses others', async () => {
    const { prisma } = siteIn('DE');
    await expect(check(prisma, [{ taxRate: 7 }, {}])).resolves.toBeUndefined();
    await expect(check(prisma, [{ taxRate: 20 }])).rejects.toMatchObject({
      status: 400,
    });
  });

  it('refuses only new or changed rates, not a stored one', async () => {
    const { prisma } = siteIn('DE', [
      { id: 'a', tax_rate: new Prisma.Decimal(20) },
      { id: 'b', tax_rate: new Prisma.Decimal(20) },
    ]);
    await expect(
      check(prisma, [
        { id: 'a', taxRate: 19 },
        { id: 'b', taxRate: 20 },
      ]),
    ).resolves.toBeUndefined();
    await expect(
      check(prisma, [{ id: 'a', taxRate: 13 }]),
    ).rejects.toMatchObject({ status: 400 });
    await expect(check(prisma, [{ taxRate: 20 }])).rejects.toMatchObject({
      status: 400,
    });
  });

  it('does not query when no rate was sent', async () => {
    const { prisma, findFirst, findMany } = siteIn('AT');
    await check(prisma, [{}]);
    expect(findFirst).not.toHaveBeenCalled();
    expect(findMany).not.toHaveBeenCalled();
  });

  it('maps a stored rate and leaves a line without one alone', () => {
    expect(lineTaxResponseFields({ tax_rate: null })).toEqual({});
    expect(
      lineTaxResponseFields({
        tax_rate: new Prisma.Decimal(0),
        tax_reason: 'x',
      }),
    ).toEqual({ taxRate: 0, taxReason: 'x' });
  });

  it('offers the rates of the country of the order site', () => {
    expect(orderTaxRateFields(null)).toEqual({});
    expect(orderTaxRateFields({ legal_entity: { country_iso: 'DE' } })).toEqual(
      { allowedTaxRates: [19, 7, 0] },
    );
  });
});
