import { CostBearer, Prisma, VehiclePartyRole } from '@prisma/client';
import { jest } from '@jest/globals';
import { assertInvoicePayerMatchesOrder } from '../invoice-issue.helpers.js';
import { persistDraftInvoice } from '../invoice-creation.helpers.js';
import { checkPayerBlock } from '../../workshop/workshop-payer-block.helpers.js';
import { orderPartPriceColumns } from '../../workshop/workshop-line-pricing.js';
import {
  orderPayerOf,
  orderPayerRecordOf,
  ordersPaidByWhere,
  resolveOrderPayer,
} from './order-payer.js';
import { loadPayerBook } from './third-party-payer.js';
import { fixedLinePayer, loanerFeePayerOf } from './who-pays.js';

const DRIVER = 'driver';
const LEASING = 'leasing';
const COMPANY = 'company';
const TODAY = '2030-06-15';

const day = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const party = (validTo: string | null) => ({
  id: 'p1',
  vehicle_id: 'v1',
  customer_id: LEASING,
  role: VehiclePartyRole.LEASING,
  valid_from: day('2029-01-01'),
  valid_to: validTo ? day(validTo) : null,
});

/** The proposal for something new: the car's parties are all it reads. */
const propose = (
  parties: ReturnType<typeof party>[],
  defaultPayer: string | null = null,
) =>
  resolveOrderPayer(
    {
      vehicleParty: { findMany: jest.fn(async () => parties) },
    } as never,
    't1',
    { vehicleId: 'v1' },
    { id: DRIVER, default_bill_to_customer_id: defaultPayer },
    TODAY,
  );

describe('who pays: proposal for something new (AUT-4641)', () => {
  it.each([
    ['the customer', [], null, null, 'CUSTOMER'],
    ['a car with a payer', [party(null)], null, LEASING, 'VEHICLE'],
    [
      'an expired payer of the car',
      [party('2030-01-01')],
      null,
      null,
      'CUSTOMER',
    ],
    ['a company as default payer', [], COMPANY, COMPANY, 'CUSTOMER_DEFAULT'],
    [
      'an expired car payer and a default payer',
      [party('2030-01-01')],
      COMPANY,
      COMPANY,
      'CUSTOMER_DEFAULT',
    ],
    [
      'a car payer before the default payer',
      [party(null)],
      COMPANY,
      LEASING,
      'VEHICLE',
    ],
  ])(
    'WHEN %s THEN payer and source',
    async (_name, parties, fallback, payer, source) => {
      await expect(propose(parties, fallback)).resolves.toEqual({
        billToCustomerId: payer,
        source,
      });
    },
  );
});

const setting = (payer: string) => ({
  cost_bearer: CostBearer.WARRANTY,
  brand_id: 7,
  legal_entity_id: null,
  payer_customer_id: payer,
  labor_price_group: null,
});

function bookOf(rows: ReturnType<typeof setting>[]) {
  return loadPayerBook(
    {
      site: { findFirst: jest.fn(async () => ({ legal_entity_id: 'le' })) },
      costBearerPayer: { findMany: jest.fn(async () => rows) },
      vehicleParty: { findMany: jest.fn(async () => []) },
      customer: { findMany: jest.fn(async () => []) },
    } as unknown as Prisma.TransactionClient,
    { tenantId: 't1', siteId: 's1', vehicleId: 'v1', brandId: 7 },
  );
}

const order = { customer_id: DRIVER, bill_to_customer_id: COMPANY };

describe('who pays: fixed payer of a line or task (AUT-4641)', () => {
  it.each([
    [
      'manufacturer with a setting',
      CostBearer.WARRANTY,
      [setting('maker')],
      null,
      'maker',
      'SETTING',
    ],
    [
      'manufacturer without a setting',
      CostBearer.WARRANTY,
      [],
      null,
      null,
      'MISSING',
    ],
    [
      'a task with its own payer',
      CostBearer.WARRANTY,
      [setting('maker')],
      'insurer',
      'insurer',
      'TASK',
    ],
    [
      'goodwill without a setting',
      CostBearer.GOODWILL,
      [setting('maker')],
      null,
      null,
      'MISSING',
    ],
    [
      'internal work',
      CostBearer.INTERNAL,
      [setting('maker')],
      null,
      null,
      'INTERNAL',
    ],
    [
      'customer work',
      CostBearer.CUSTOMER,
      [setting('maker')],
      'insurer',
      COMPANY,
      'ORDER_BILL_TO',
    ],
  ])(
    'WHEN %s THEN payer and source',
    async (_name, bearer, rows, taskPayerId, payer, source) => {
      const answer = fixedLinePayer({
        bearer,
        order,
        taskPayerId,
        book: await bookOf(rows),
      });
      expect(answer).toMatchObject({ customerId: payer, source });
    },
  );

  it('WHEN there are no settings to read THEN third party work is missing, never the driver', () => {
    expect(
      fixedLinePayer({
        bearer: CostBearer.WARRANTY,
        order,
        taskPayerId: null,
        book: null,
      }),
    ).toEqual({ customerId: null, source: 'MISSING' });
  });

  it('WHEN a loan car has no order THEN its fee is billed to the booking customer', () => {
    expect(loanerFeePayerOf({ customer_id: DRIVER })).toEqual({
      customerId: DRIVER,
      source: 'BOOKING_CUSTOMER',
    });
  });
});

describe('who pays: an order that exists (AUT-4641)', () => {
  it.each([
    [
      { customer_id: DRIVER, bill_to_customer_id: null },
      DRIVER,
      'ORDER_CUSTOMER',
    ],
    [
      { customer_id: DRIVER, bill_to_customer_id: LEASING },
      LEASING,
      'ORDER_BILL_TO',
    ],
    [{ customer_id: null, bill_to_customer_id: null }, null, 'MISSING'],
  ])('WHEN stored as %j THEN it keeps that payer', (stored, payer, source) => {
    expect(orderPayerOf(stored)).toEqual({ customerId: payer, source });
  });

  it('WHEN an old draft is issued THEN the stored payer of the order still matches it', () => {
    expect(() =>
      assertInvoicePayerMatchesOrder({
        customer_id: DRIVER,
        workshop_order: { customer_id: DRIVER, bill_to_customer_id: null },
      }),
    ).not.toThrow();
  });

  it('WHEN relations are loaded THEN the record of the payer is the same one', () => {
    const customer = { id: DRIVER };
    const billTo = { id: LEASING };
    expect(orderPayerRecordOf({ customer, bill_to_customer: billTo })).toBe(
      billTo,
    );
    expect(orderPayerRecordOf({ customer, bill_to_customer: null })).toBe(
      customer,
    );
  });

  it('WHEN the credit limit counts open orders THEN it selects by the same payer', () => {
    expect(ordersPaidByWhere(LEASING)).toEqual({
      OR: [
        { bill_to_customer_id: LEASING },
        { bill_to_customer_id: null, customer_id: LEASING },
      ],
    });
  });

  it('WHEN one order has a payer THEN price, block check and invoice use that customer', async () => {
    const stored = { customer_id: DRIVER, bill_to_customer_id: LEASING };
    const read: string[] = [];
    const findCustomer = jest.fn(async (args: { where: { id: string } }) => {
      read.push(args.where.id);
      return null;
    });
    const create = jest.fn(async (args: { data: { customer_id: string } }) => ({
      ...args.data,
      vehicle: null,
    }));
    const db = {
      workshopOrder: {
        findFirst: jest.fn(async () => ({
          ...stored,
          vehicle_id: 'v1',
          site_id: null,
          tasks: [],
        })),
      },
      customer: { findFirst: findCustomer },
      partsPriceGroup: { findFirst: jest.fn(async () => null) },
      catalogItem: { findMany: jest.fn(async () => []) },
      site: {
        findFirst: jest.fn(async () => ({ id: 's1', legal_entity_id: 'le' })),
      },
      invoice: { create },
    };

    await orderPartPriceColumns(
      db as never,
      { tenantId: 't1', siteId: null, orderId: 'o1' },
      'part-1',
    );
    await checkPayerBlock({
      db: db as never,
      tenantId: 't1',
      payerId: orderPayerOf(stored).customerId,
    });
    await persistDraftInvoice(db as never, {
      order: { id: 'o1', ...stored },
      itemsData: [],
      totals: { totalNet: 0, totalTax: 0, totalGross: 0 } as never,
      tenantId: 't1',
      orderSiteId: 's1',
    });

    expect(read).toEqual([LEASING, LEASING]);
    expect(create.mock.calls[0][0].data.customer_id).toBe(LEASING);
  });
});
