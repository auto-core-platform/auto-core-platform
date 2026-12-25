import request from 'supertest';
import { GlobalExceptionFilter } from '../src/common/index.js';
import { viennaIsoDay } from '../src/vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import {
  closeFinancePeriod,
  downloadAccountingExport,
} from './accounting-export-test-utils.js';
import { seedTenantLockDate } from './fiscal-lock-test-utils.js';
import {
  createVehicleStockSuite,
  creditInvoiceInFull,
  disposeVehicleStockSuite,
  vin,
  type VehicleStockSuite,
} from './helpers/vehicle-stock-suite.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';

const STOCK = '3200';
const WORK = '4980';
const EXTERNAL = '4960';
const COST_OF_SALE = '5200';
const TRADE_IN = '3980';
const VEHICLE_ACCOUNTS = {
  marginScheme: { enabled: true, vatAccount: '1776' },
  vehiclePurchaseStockAccount: STOCK,
  vehiclePurchaseSellerAccount: '70000',
};

type Line = {
  amount: number;
  debit: boolean;
  account: string;
  contra: string;
  number: string;
};

/** AUT-4528: preparation cost and the cost at the sale reach the car stock account. */
describe('Accounting export of vehicle preparation cost and cost of sale (e2e)', () => {
  let suite: VehicleStockSuite;
  /** Purchase numbers and sale ids of the sold, unsold and taken-back car. */
  const cars = {} as Record<
    'sold' | 'unsold' | 'takenBack',
    { number: string; saleId?: string }
  >;
  const today = viennaIsoDay(new Date());

  const api = (method: 'get' | 'post' | 'patch' | 'put', url: string) =>
    request(suite.app.getHttpServer())
      [method](`/api${url}`)
      .set('Authorization', `Bearer ${suite.authToken}`);

  const bookPaint = (vehicleId: string) =>
    api('post', `/vehicle-stock/${vehicleId}/costs`)
      .send({ category: 'PAINT', amount: 200, supplier: 'Lackiererei' })
      .expect(201);

  /** A car bought for 10,000.00 with 300.00 own work and 200.00 external cost. */
  async function prepareCar(tag: string) {
    const { received } = await suite.createAndReceive({
      vin: vin(tag),
      sellerType: 'CUSTOMER',
      price: 10000,
    });
    const vehicleId = received.vehicle_id as string;
    const operation = await api('post', '/labor/operations')
      .send({ code: tag, description: tag, standardAw: 10, hourlyRate: 100 })
      .expect(201);
    await api('patch', `/labor/operations/${operation.body.id}`)
      .send({ internalCost: 150 })
      .expect(200);
    const order = await api('post', '/workshop/orders')
      .send({ vehicleId, purpose: 'STOCK_PREP', odometer: 80000 })
      .expect(201);
    const tasks = `/workshop/orders/${order.body.id}/tasks`;
    const task = await api('post', tasks).send({ title: 'Prep' }).expect(201);
    await api('patch', `${tasks}/${task.body.id}/line-items`)
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'LABOR',
            itemNo: tag,
            description: tag,
            qty: 2,
            unitPrice: 100,
            laborOperationId: operation.body.id,
          },
        ],
      })
      .expect(200);
    await api('patch', `${tasks}/${task.body.id}`)
      .send({ status: 'DONE' })
      .expect(200);
    await bookPaint(vehicleId);
    const purchase = await suite.prisma.vehiclePurchase.findFirstOrThrow({
      where: { id: received.id as string },
    });
    return { vehicleId, number: purchase.purchase_number };
  }

  async function sell(vehicleId: string) {
    const sale = await api('post', '/vehicle-sales')
      .send({
        vehicle_id: vehicleId,
        customer_id: suite.buyerId,
        sale_price: 15000,
      })
      .expect(201);
    const finalized = await api(
      'post',
      `/vehicle-sales/${sale.body.id}/finalize`,
    ).expect(201);
    return {
      saleId: sale.body.id as string,
      invoiceId: finalized.body.invoice.id as string,
    };
  }

  const setAccounts = (params: object) =>
    suite.prisma.legalEntityAccountingProfile.updateMany({
      where: {
        tenant_id: suite.tenantId,
        legal_entity_id: suite.legalEntityId,
      },
      data: { is_enabled: true, chart: 'SKR03', serializer_params: params },
    });

  const period = () => ({
    legalEntityId: suite.legalEntityId,
    dateFrom: today,
    dateTo: today,
  });

  async function exportLines(key: string): Promise<Line[]> {
    const preview = await api('post', '/finance/accounting-exports/preview')
      .send(period())
      .expect(200);
    expect(preview.body.blockers).toEqual([]);
    const run = await api('post', '/finance/accounting-exports')
      .send({
        ...period(),
        previewHash: preview.body.previewHash,
        profileVersion: preview.body.profileVersion,
        idempotencyKey: `${key}-${suite.tenantId}`,
        acknowledgeOverlap: true,
      })
      .expect(201);
    const file = await downloadAccountingExport(
      suite.app,
      run.body.id,
      suite.authToken,
    );
    return file
      .toString('latin1')
      .trimEnd()
      .split('\r\n')
      .slice(2)
      .map((line) => line.split(';').map((field) => field.replaceAll('"', '')))
      .map((fields) => ({
        amount: Number(fields[0].replace(',', '.')),
        debit: fields[1] === 'S',
        account: fields[6],
        contra: fields[7],
        number: fields[10],
      }));
  }

  /** Debit minus credit of `account` over the lines of one car. */
  const balance = (lines: Line[], account: string, number: string) =>
    lines
      .filter((line) => line.number === number)
      .reduce((sum, line) => {
        const side = line.debit ? line.amount : -line.amount;
        if (line.account === account) return sum + side;
        return line.contra === account ? sum - side : sum;
      }, 0);

  /** Debit minus credit of `account` over all lines, whatever document they belong to. */
  const accountBalance = (all: Line[], account: string) =>
    [...new Set(all.map((line) => line.number))].reduce(
      (sum, number) => sum + balance(all, account, number),
      0,
    );

  let lines: Line[];

  beforeAll(async () => {
    suite = await createVehicleStockSuite({
      configureApp: (app) => app.useGlobalFilters(new GlobalExceptionFilter()),
    });
    await seedReadySellerAndAccountingProfile(suite.prisma, suite.tenantId, {
      countryIso: 'DE',
      taxRate: '19.00',
      includeVehicleMargin: true,
    });
    await suite.prisma.legalEntity.update({
      where: { id: suite.legalEntityId },
      data: { country_iso: 'DE' },
    });
    await setAccounts(VEHICLE_ACCOUNTS);

    const sold = await prepareCar('SOLD4528');
    cars.sold = {
      number: sold.number,
      saleId: (await sell(sold.vehicleId)).saleId,
    };
    cars.unsold = { number: (await prepareCar('OPEN4528')).number };
    const back = await prepareCar('BACK4528');
    const sale = await sell(back.vehicleId);
    await creditInvoiceInFull(suite, sale.invoiceId);
    await api('post', `/vehicle-sales/${sale.saleId}/reverse`)
      .send({})
      .expect(201);
    cars.takenBack = { number: back.number, saleId: sale.saleId };
    await closeFinancePeriod(suite.basePrisma, suite.tenantId, today);
  });

  afterAll(async () => {
    await suite.prisma.accountingExport.deleteMany({
      where: { tenant_id: suite.tenantId },
    });
    await disposeVehicleStockSuite(suite);
  });

  it('WHEN the new accounts are missing THEN the readiness check names each of them', async () => {
    const readiness = await api('get', '/finance/accounting-export-readiness')
      .query({ ...period(), limit: 100 })
      .expect(200);
    const codes = (
      readiness.body.data as { blockers: { code: string }[] }[]
    ).flatMap((row) => row.blockers.map((blocker) => blocker.code));
    expect(codes).toEqual(
      expect.arrayContaining([
        'VEHICLE_WORK_ACCOUNT_MISSING',
        'VEHICLE_EXTERNAL_COST_ACCOUNT_MISSING',
        'VEHICLE_COST_OF_SALE_ACCOUNT_MISSING',
      ]),
    );
  });

  it('WHEN a prepared car is sold THEN its stock account is 0.00 and the cost of sale 10,500.00', async () => {
    await setAccounts({
      ...VEHICLE_ACCOUNTS,
      vehicleWorkAccount: WORK,
      vehicleExternalCostAccount: EXTERNAL,
      vehicleCostOfSaleAccount: COST_OF_SALE,
    });
    lines = await exportLines('aut4528-first');

    expect(balance(lines, STOCK, cars.sold.number)).toBe(0);
    expect(balance(lines, COST_OF_SALE, cars.sold.number)).toBe(10500);
    expect(balance(lines, WORK, cars.sold.number)).toBe(-300);
    expect(balance(lines, EXTERNAL, cars.sold.number)).toBe(-200);
  });

  it('WHEN a prepared car is unsold THEN its stock account shows 10,500.00', () => {
    expect(balance(lines, STOCK, cars.unsold.number)).toBe(10500);
    expect(balance(lines, COST_OF_SALE, cars.unsold.number)).toBe(0);
  });

  it('WHEN a sale is taken back THEN the counter entry brings the car back to the stock account', () => {
    expect(balance(lines, STOCK, cars.takenBack.number)).toBe(10500);
    expect(balance(lines, COST_OF_SALE, cars.takenBack.number)).toBe(0);
  });

  it('WHEN the same period is exported again THEN no vehicle entry is written twice', async () => {
    const again = await exportLines('aut4528-second');
    const vehicleAccounts = [STOCK, WORK, EXTERNAL, COST_OF_SALE];
    expect(
      again.filter(
        (line) =>
          vehicleAccounts.includes(line.account) ||
          vehicleAccounts.includes(line.contra),
      ),
    ).toEqual([]);
    expect(
      await suite.prisma.vehicleLedgerEntry.count({
        where: {
          tenant_id: suite.tenantId,
          export_booked_at: { not: null },
        },
      }),
    ).toBe(9);
  });

  it('WHEN a traded-in car is prepared and sold THEN its stock and trade-in account are 0.00', async () => {
    await seedTenantLockDate(suite.prisma, suite.tenantId, null);
    await setAccounts({
      ...VEHICLE_ACCOUNTS,
      marginScheme: {
        ...VEHICLE_ACCOUNTS.marginScheme,
        tradeInAccount: TRADE_IN,
      },
      vehicleWorkAccount: WORK,
      vehicleExternalCostAccount: EXTERNAL,
      vehicleCostOfSaleAccount: COST_OF_SALE,
    });
    const { received } = await suite.createAndReceive({
      vin: vin('NEW4528'),
      sellerType: 'CUSTOMER',
      price: 10000,
    });
    const sale = await api('post', '/vehicle-sales')
      .send({
        vehicle_id: received.vehicle_id,
        customer_id: suite.buyerId,
        sale_price: 15000,
      })
      .expect(201);
    const tradeIn = await api('put', `/vehicle-sales/${sale.body.id}/trade-in`)
      .send({
        allowance: 8000,
        vin: vin('TRADE4528'),
        make: 'Skoda',
        model: 'Octavia',
        year: 2016,
        mileage: 98000,
      })
      .expect(200);
    await api('post', `/vehicle-sales/${sale.body.id}/finalize`).expect(201);
    const taken = await api(
      'post',
      `/vehicle-purchases/${tradeIn.body.trade_in_purchase.id}/receive`,
    ).expect(201);
    await bookPaint(taken.body.vehicle_id as string);
    await sell(taken.body.vehicle_id as string);
    await closeFinancePeriod(suite.basePrisma, suite.tenantId, today);

    const added = await exportLines('aut4528-trade-in');

    const number = taken.body.purchase_number as string;
    expect(balance(added, STOCK, number)).toBe(0);
    expect(balance(added, COST_OF_SALE, number)).toBe(8200);
    expect(accountBalance(added, TRADE_IN)).toBe(0);
  });

  it('WHEN a purchase with booked cost is cancelled THEN its stock account is 0.00', async () => {
    await seedTenantLockDate(suite.prisma, suite.tenantId, null);
    const car = await prepareCar('VOID4528');
    const purchase = await suite.prisma.vehiclePurchase.findFirstOrThrow({
      where: { tenant_id: suite.tenantId, purchase_number: car.number },
    });
    await api('post', `/vehicle-purchases/${purchase.id}/reverse`)
      .send({ reason: 'Wrong price' })
      .expect(201);
    await closeFinancePeriod(suite.basePrisma, suite.tenantId, today);

    const added = await exportLines('aut4528-cancelled');

    expect(balance(added, STOCK, car.number)).toBe(0);
    expect(balance(added, WORK, car.number)).toBe(0);
    expect(balance(added, EXTERNAL, car.number)).toBe(0);
  });
});
