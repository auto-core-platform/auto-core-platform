import { Prisma } from '@prisma/client';
import {
  assertLineTaxRatesAllowed,
  lineTaxResponseFields,
  orderTaxRateFields,
} from './workshop-line-tax-rate.helpers.js';

describe('workshop line tax rate helpers (AUT-4368)', () => {
  const siteIn = (country_iso: string) => {
    const findFirst = jest
      .fn()
      .mockResolvedValue({ legal_entity: { country_iso } });
    return { findFirst, prisma: { site: { findFirst } } as never };
  };

  it('accepts the rates of the country and refuses others', async () => {
    const { prisma } = siteIn('DE');
    await expect(
      assertLineTaxRatesAllowed(prisma, 't', 's', [{ taxRate: 7 }, {}]),
    ).resolves.toBeUndefined();
    await expect(
      assertLineTaxRatesAllowed(prisma, 't', 's', [{ taxRate: 20 }]),
    ).rejects.toMatchObject({ status: 400 });
  });

  it('does not query the site when no rate was sent', async () => {
    const { prisma, findFirst } = siteIn('AT');
    await assertLineTaxRatesAllowed(prisma, 't', 's', [{}]);
    expect(findFirst).not.toHaveBeenCalled();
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
