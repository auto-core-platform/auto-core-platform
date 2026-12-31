import { describe, expect, it } from '@jest/globals';
import {
  Prisma,
  PurchasePriceChoice,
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

  it('keeps only a complained higher price apart from the car', () => {
    const billed = line('25100', '29869.00');
    const net = (choice: PurchasePriceChoice | null) =>
      complainedNet({ ...billed, price_choice: choice }, shownVat).toFixed(2);
    expect(net(PurchasePriceChoice.COMPLAINT)).toBe('100.00');
    expect(net(PurchasePriceChoice.ACCEPTED)).toBe('0.00');
    expect(net(null)).toBe('0.00');
  });

  it.each([
    [margin, '19'],
    [shownVat, '0'],
    [shownVat, '7'],
    [{ ...margin, tax_basis: null }, '19'],
  ])('refuses VAT that contradicts the purchase', (purchase, rate) => {
    expect(() =>
      assertVehicleLineVat({ tax_rate: D(rate) }, purchase, D('19')),
    ).toThrow('The VAT does not match the tax of the purchase.');
  });

  it('takes the standard rate for shown VAT and none for a margin car', () => {
    expect(() => {
      assertVehicleLineVat({ tax_rate: D('19') }, shownVat, D('19'));
      assertVehicleLineVat({ tax_rate: D('0') }, margin, D('19'));
    }).not.toThrow();
  });
});
