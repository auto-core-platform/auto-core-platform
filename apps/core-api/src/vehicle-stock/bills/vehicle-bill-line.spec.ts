import { describe, expect, it } from '@jest/globals';
import {
  Prisma,
  PurchasePriceChoice,
  PurchaseTaxCode,
  VehiclePurchaseTaxBasis,
} from '@prisma/client';
import {
  assertVehicleLineVat,
  complainedNet,
  vehicleLineDifference,
  type VehicleBillLine,
} from './vehicle-bill-line.js';

const D = (value: string) => new Prisma.Decimal(value);

const line = (
  unitPrice: string,
  gross: string,
  rate = '19',
  quantity = '1',
): VehicleBillLine => ({
  id: 'l-1',
  description: 'VW Golf',
  quantity: D(quantity),
  unit_price: D(unitPrice),
  tax_rate: D(rate),
  line_total: D(gross),
  vehicle_purchase_id: 'p-1',
});

const shownVat = {
  purchase_price: D('29750.00'),
  tax_basis: VehiclePurchaseTaxBasis.VAT_SHOWN,
};
const margin = {
  purchase_price: D('9000.00'),
  tax_basis: VehiclePurchaseTaxBasis.DEALER_MARGIN,
};

const amounts = (difference: ReturnType<typeof vehicleLineDifference>) =>
  difference && [difference.net.toFixed(2), difference.gross.toFixed(2)];

describe('car lines of a supplier bill (AUT-4881)', () => {
  it.each([
    ['the received price', line('25000', '29750.00'), shownVat, null],
    ['two halves', line('12500', '29750.00', '19', '2'), shownVat, null],
    [
      '100.00 net more',
      line('25100', '29869.00'),
      shownVat,
      ['100.00', '119.00'],
    ],
    [
      '500.00 less without VAT',
      line('8500', '8500.00', '0'),
      margin,
      ['-500.00', '-500.00'],
    ],
  ])('compares the net amount: %s', (_what, billed, purchase, expected) => {
    expect(amounts(vehicleLineDifference(billed, purchase))).toEqual(expected);
  });

  it('does not take the cent of the VAT rounding for a difference', () => {
    const purchase = { ...shownVat, purchase_price: D('20000.00') };
    expect(
      vehicleLineDifference(line('16806.72', '20000.01'), purchase),
    ).toBeNull();
  });

  it('keeps only a complained difference apart from the car', () => {
    const billed = line('25100', '29869.00');
    const net = (choice: PurchasePriceChoice | null) =>
      complainedNet({ ...billed, price_choice: choice }, shownVat).toFixed(2);
    expect(net(PurchasePriceChoice.COMPLAINT)).toBe('100.00');
    expect(net(PurchasePriceChoice.ACCEPTED)).toBe('0.00');
    expect(net(null)).toBe('0.00');
    const tooLow = {
      ...line('24500', '29155.00'),
      price_choice: PurchasePriceChoice.COMPLAINT,
    };
    expect(complainedNet(tooLow, shownVat).toFixed(2)).toBe('-500.00');
  });

  const checkVat = (
    taxBasis: VehiclePurchaseTaxBasis | null,
    rate: string,
    taxCode: PurchaseTaxCode,
  ) =>
    assertVehicleLineVat(
      { tax_rate: D(rate), tax_code: taxCode },
      { tax_basis: taxBasis },
      D('19'),
    );

  it.each([
    ['DEALER_MARGIN', '19', 'DOMESTIC'],
    ['DEALER_MARGIN', '0', 'INTRA_COMMUNITY'],
    ['VAT_SHOWN', '0', 'DOMESTIC'],
    ['VAT_SHOWN', '7', 'DOMESTIC'],
    ['EU_TAX_FREE', '0', 'DOMESTIC'],
  ] as const)('refuses for %s: %s %% with %s', (taxBasis, rate, taxCode) => {
    expect(() => checkVat(taxBasis, rate, taxCode)).toThrow(
      'The VAT does not match the tax of the purchase.',
    );
  });

  it.each([
    ['VAT_SHOWN', '19', 'DOMESTIC'],
    ['DEALER_MARGIN', '0', 'DOMESTIC'],
    ['EU_TAX_FREE', '0', 'INTRA_COMMUNITY'],
  ] as const)('takes for %s: %s %% with %s', (taxBasis, rate, taxCode) => {
    expect(() => checkVat(taxBasis, rate, taxCode)).not.toThrow();
  });

  it('asks for the tax type first while the purchase has none', () => {
    expect(() => checkVat(null, '0', 'DOMESTIC')).toThrow(
      'Vehicle purchase tax basis missing.',
    );
  });
});
