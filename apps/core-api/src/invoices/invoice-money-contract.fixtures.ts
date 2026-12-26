import { DiscountType } from '@prisma/client';

/**
 * AUT-2632 contract: the same fixtures and expected amounts live in
 * `apps/core-web/src/lib/money.contract.test.ts`. Change both together.
 */
export type MoneyContractFixture = {
  name: string;
  lines: Array<{
    id: string;
    q: string;
    p: string;
    rate: string;
    /** Agreed gross unit price of a gross-priced line. */
    g?: string;
    d?: [DiscountType, string];
  }>;
  global?: [DiscountType, string];
  lineNets: string[];
  net: string;
  tax: string;
  gross: string;
};

export const MONEY_CONTRACT_FIXTURES: MoneyContractFixture[] = [
  {
    name: '1.5 x 96.33 + 0.35 x 118.17',
    lines: [
      { id: 'a', q: '1.5', p: '96.33', rate: '20' },
      { id: 'b', q: '0.35', p: '118.17', rate: '20' },
    ],
    lineNets: ['144.50', '41.36'],
    net: '185.86',
    tax: '37.17',
    gross: '223.03',
  },
  {
    name: 'line discounts in percent and fixed, mixed rates',
    lines: [
      {
        id: 'a',
        q: '3',
        p: '19.99',
        rate: '20',
        d: [DiscountType.PERCENTAGE, '15'],
      },
      {
        id: 'b',
        q: '2',
        p: '7.45',
        rate: '20',
        d: [DiscountType.FLAT_AMOUNT, '1.00'],
      },
      { id: 'c', q: '1', p: '10.10', rate: '10' },
    ],
    lineNets: ['50.97', '13.90', '10.10'],
    net: '74.97',
    tax: '13.98',
    gross: '88.95',
  },
  {
    name: 'fixed global discount',
    lines: [
      { id: 'a', q: '1', p: '33.33', rate: '20' },
      { id: 'b', q: '1', p: '33.33', rate: '20' },
      { id: 'c', q: '1', p: '33.34', rate: '20' },
    ],
    global: [DiscountType.FLAT_AMOUNT, '10.00'],
    lineNets: ['30.00', '30.00', '30.00'],
    net: '90.00',
    tax: '18.00',
    gross: '108.00',
  },
  {
    name: 'percent global discount with a cent to distribute',
    lines: [
      { id: 'a', q: '1', p: '33.33', rate: '20' },
      { id: 'b', q: '1', p: '33.33', rate: '20' },
      { id: 'c', q: '1', p: '33.34', rate: '20' },
    ],
    global: [DiscountType.PERCENTAGE, '7.5'],
    lineNets: ['30.83', '30.83', '30.84'],
    net: '92.50',
    tax: '18.50',
    gross: '111.00',
  },
  {
    name: 'smooth amounts stay exact',
    lines: [
      { id: 'a', q: '2', p: '10.00', rate: '20' },
      { id: 'b', q: '1', p: '5.50', rate: '20' },
    ],
    lineNets: ['20.00', '5.50'],
    net: '25.50',
    tax: '5.10',
    gross: '30.60',
  },
  {
    name: 'line and global discount together',
    lines: [
      {
        id: 'a',
        q: '1.5',
        p: '96.33',
        rate: '20',
        d: [DiscountType.PERCENTAGE, '10'],
      },
      { id: 'b', q: '0.35', p: '118.17', rate: '13' },
    ],
    global: [DiscountType.PERCENTAGE, '5'],
    lineNets: ['123.55', '39.29'],
    net: '162.84',
    tax: '29.82',
    gross: '192.66',
  },
  {
    name: 'a gross-priced deduction line lowers the totals (AUT-4378)',
    lines: [
      { id: 'a', q: '1', p: '200', rate: '19' },
      { id: 'b', q: '1', p: '-20', rate: '19', g: '-23.80' },
    ],
    lineNets: ['200.00', '-20.00'],
    net: '180.00',
    tax: '34.20',
    gross: '214.20',
  },
];
