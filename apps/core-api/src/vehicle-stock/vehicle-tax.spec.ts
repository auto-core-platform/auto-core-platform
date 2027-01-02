import { describe, expect, it } from 'vitest';
import {
  Prisma,
  VehicleInventoryRole,
  VehiclePurchaseSellerType,
  VehiclePurchaseTaxBasis,
  VehicleTaxScheme,
} from '@prisma/client';
import {
  deductibleInputVat,
  effectiveTaxBasis,
  purchaseTaxScheme,
  vatInGross,
  vehicleTaxScheme,
} from './vehicle-tax.js';

const money = (value: string) => new Prisma.Decimal(value);

describe('vehicle tax type (AUT-3579)', () => {
  it.each([
    ['20', '12000', '2000.00'],
    ['19', '11900', '1900.00'],
  ])(
    'takes the VAT out of a gross amount at %s %',
    (rate, gross, expected) => {
      expect(vatInGross(money(gross), money(rate)).toFixed(2)).toBe(expected);
    },
  );

  it('deducts input VAT only for a purchase with shown VAT', () => {
    for (const basis of Object.values(VehiclePurchaseTaxBasis)) {
      const vat = deductibleInputVat(money('11900'), basis, money('19'));
      expect(vat.toFixed(2)).toBe(
        basis === VehiclePurchaseTaxBasis.VAT_SHOWN ? '1900.00' : '0.00',
      );
    }
  });

  it('asks only business sellers for the tax type', () => {
    const facts = {
      seller_type: VehiclePurchaseSellerType.CUSTOMER,
      customer_type: null,
      inventory_role: VehicleInventoryRole.USED,
      tax_basis: null,
    };
    expect(effectiveTaxBasis(facts)).toBe('PRIVATE_SELLER');
    expect(
      effectiveTaxBasis({
        ...facts,
        seller_type: VehiclePurchaseSellerType.VENDOR,
      }),
    ).toBeNull();
    expect(
      effectiveTaxBasis({ ...facts, customer_type: 'COMPANY' }),
    ).toBeNull();
  });

  it.each(['NEW', 'DEMO'] as const)('always taxes a %s car fully', (role) => {
    expect(purchaseTaxScheme(role, 'PRIVATE_SELLER')).toBe('STANDARD');
    expect(vehicleTaxScheme({ inventory_role: role, tax_scheme: null })).toBe(
      VehicleTaxScheme.STANDARD,
    );
  });

  it('keeps used stock without a stored answer under the margin scheme', () => {
    expect(vehicleTaxScheme({ inventory_role: 'USED', tax_scheme: null })).toBe(
      VehicleTaxScheme.MARGIN,
    );
  });
});
