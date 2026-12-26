import request from 'supertest';
import { downloadAccountingExport } from '../accounting-export-test-utils.js';
import type { VehicleStockSuite } from './vehicle-stock-suite.js';

/** An owner request against the suite's app. */
export function ownerApi(
  suite: VehicleStockSuite,
  method: 'get' | 'post' | 'patch' | 'put',
  url: string,
  auth = `Bearer ${suite.authToken}`,
) {
  return request(suite.app.getHttpServer())
    [method](`/api${url}`)
    .set('Authorization', auth);
}

/** Sells a stock vehicle to the suite's buyer and finalizes the invoice. */
export async function sellStockVehicle(
  suite: VehicleStockSuite,
  vehicleId: string,
  salePrice: number,
) {
  const sale = await ownerApi(suite, 'post', '/vehicle-sales')
    .send({
      vehicle_id: vehicleId,
      customer_id: suite.buyerId,
      sale_price: salePrice,
    })
    .expect(201);
  const finalized = await ownerApi(
    suite,
    'post',
    `/vehicle-sales/${sale.body.id}/finalize`,
  ).expect(201);
  return {
    saleId: sale.body.id as string,
    invoiceId: finalized.body.invoice.id as string,
  };
}

/** Previews and runs the accounting export of the period; returns the booking lines' fields. */
export async function exportBookingFields(
  suite: VehicleStockSuite,
  period: { legalEntityId: string; dateFrom: string; dateTo: string },
  key: string,
): Promise<string[][]> {
  const preview = await ownerApi(
    suite,
    'post',
    '/finance/accounting-exports/preview',
  )
    .send(period)
    .expect(200);
  expect(preview.body.blockers).toEqual([]);
  // AUT-4672: what a file already holds is not written again, so there may be nothing to export.
  if (preview.body.rowCount === 0) return [];
  const run = await ownerApi(suite, 'post', '/finance/accounting-exports')
    .send({
      ...period,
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
    .map((line) => line.split(';').map((field) => field.replaceAll('"', '')));
}
