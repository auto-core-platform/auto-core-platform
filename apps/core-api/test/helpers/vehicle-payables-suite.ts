import { afterAll, beforeAll } from '@jest/globals';
import { GlobalExceptionFilter } from '../../src/common/index.js';
import { stubFirebaseAdminAuthForCustomClaimsE2e } from './firebase-auth-e2e-mocks.js';
import {
  createSiteRoleBearers,
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  type VehicleStockSuite,
} from './vehicle-stock-suite.js';

/** The payment day in the API's clock: it is never in the future. */
const viennaDayToday = () =>
  new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Vienna' }).format(
    new Date(),
  );

/** A vehicle stock suite with the real exception filter and one bearer per role. */
async function createVehiclePayablesSuite<R extends string>(
  roles: readonly R[],
) {
  stubFirebaseAdminAuthForCustomClaimsE2e();
  const suite = await createVehicleStockSuite({
    configureApp: (app) => app.useGlobalFilters(new GlobalExceptionFilter()),
  });
  return { suite, bearers: await createSiteRoleBearers(suite, roles) };
}

/**
 * Registers the setup and teardown of such a suite. The returned getter and `bearers` are filled before the
 * first test.
 */
export function useVehiclePayablesSuite<R extends string>(roles: readonly R[]) {
  let suite: VehicleStockSuite;
  const bearers = {} as Record<R, string>;
  beforeAll(async () => {
    const created = await createVehiclePayablesSuite(roles);
    suite = created.suite;
    Object.assign(bearers, created.bearers);
  });
  afterAll(async () => {
    await disposeVehiclePayablesSuite(suite);
  });
  return { suite: () => suite, bearers, today: viennaDayToday() };
}

/** Offsets book invoice payments, which must go before the tenant's invoices. */
async function disposeVehiclePayablesSuite(suite: VehicleStockSuite) {
  const where = { tenant_id: suite.tenantId };
  await suite.prisma.vehiclePurchasePayment.deleteMany({ where });
  await suite.prisma.payment.deleteMany({ where });
  await disposeVehicleStockSuite(suite);
}
