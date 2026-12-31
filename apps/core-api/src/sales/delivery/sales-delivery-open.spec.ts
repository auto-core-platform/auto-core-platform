import { Prisma } from '@prisma/client';
import {
  openNetOf,
  openQuantityOf,
  openTotals,
  openTotalsByRate,
} from './sales-delivery-open.js';

const d = (value: string | number) => new Prisma.Decimal(value);

const line = (net: string, quantity: string, ...returned: string[]) => ({
  quantity: d(quantity),
  net_amount: d(net),
  tax_rate: d(20),
  returns: returned.map((pieces) => ({ quantity: d(pieces) })),
});

const amounts = (...lines: Parameters<typeof openTotals>[0]) => {
  const { net, tax, gross } = openTotals(lines);
  return [net.toFixed(2), tax.toFixed(2), gross.toFixed(2)];
};

describe('open amounts of a delivery (AUT-4534)', () => {
  it('lists the VAT per rate, lowest rate first (AUT-4537, case 14)', () => {
    const at = (rate: number) => ({
      ...line('100.00', '1'),
      tax_rate: d(rate),
    });
    expect(
      openTotalsByRate([at(19), at(16), at(19)]).map(({ rate, net, tax }) => [
        rate,
        net.toFixed(2),
        tax.toFixed(2),
      ]),
    ).toEqual([
      ['16.00', '100.00', '16.00'],
      ['19.00', '200.00', '38.00'],
    ]);
  });

  it('leaves out one of two brake discs (case 4)', () => {
    expect(
      amounts(
        line('50.00', '4'),
        line('144.00', '2', '1'),
        line('120.00', '1'),
      ),
    ).toEqual(['242.00', '48.40', '290.40']);
  });

  it('rounds the open net of a partial return (case 7)', () => {
    expect(openNetOf(line('10.00', '3', '1')).toFixed(2)).toBe('6.67');
  });

  it('works from the frozen net, also after several returns (case 27)', () => {
    const filters = line('50.00', '4', '1', '1');
    expect(openQuantityOf(filters).toString()).toBe('2');
    expect(openNetOf(filters).toFixed(2)).toBe('25.00');
    expect(openNetOf(line('10.00', '3', '1', '1')).toFixed(2)).toBe('3.33');
  });

  it('is zero when everything came back', () => {
    expect(amounts(line('10.00', '3', '1', '2'))).toEqual([
      '0.00',
      '0.00',
      '0.00',
    ]);
  });

  it('works out the VAT once per rate', () => {
    expect(
      amounts(line('0.33', '1'), line('0.33', '1'), line('0.33', '1'), {
        ...line('10.00', '1'),
        tax_rate: d(10),
      }),
    ).toEqual(['10.99', '1.20', '12.19']);
  });
});
