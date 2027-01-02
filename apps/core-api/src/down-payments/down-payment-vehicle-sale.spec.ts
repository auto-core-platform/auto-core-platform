import { describe, expect, it } from 'vitest';
import {
  Prisma,
  VehicleSaleLineTaxRule,
  VehicleSaleLineType,
} from '@prisma/client';
import { standardSaleNet } from '../vehicle-stock/vehicle-sale.finalize.js';

const d = (value: string | number) => new Prisma.Decimal(value);

const line = (
  id: string,
  type: VehicleSaleLineType,
  quantity: number,
  unitPrice: number,
) => ({
  id,
  line_type: type,
  position: Number(id),
  description: type,
  quantity: d(quantity),
  unit_price_gross: d(unitPrice),
  total_gross: d(quantity * unitPrice),
  discount_target_line_id: null,
});

const net = (salePrice: number, lines: ReturnType<typeof line>[]) =>
  standardSaleNet({
    salePrice: d(salePrice),
    taxRate: d(20),
    lines,
    groups: {},
  })?.toFixed(2);

describe('standardSaleNet (AUT-4724)', () => {
  it('is the net of the price for a sale of the vehicle alone', () => {
    expect(net(12100, [])).toBe('10083.33');
  });

  it('is the sum of the line nets, as on the invoice, with more lines', () => {
    const car = line('0', VehicleSaleLineType.VEHICLE, 1, 12000);
    const extra = line('1', VehicleSaleLineType.ACCESSORY, 10, 10);

    expect(net(12100, [car, extra])).toBe('10083.30');
  });

  it('leaves out money paid for the customer, which is no part of the price', () => {
    const car = line('0', VehicleSaleLineType.VEHICLE, 1, 12000);
    const fee = {
      ...line('1', VehicleSaleLineType.REGISTRATION_FEE, 1, 180),
      tax_rule: VehicleSaleLineTaxRule.PASS_THROUGH,
    };

    expect(net(12000, [car, fee])).toBe('10000.00');
  });
});
