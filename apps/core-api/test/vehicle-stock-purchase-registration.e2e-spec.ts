import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
} from './helpers/vehicle-stock-suite.js';
import type { VehicleStockSuite } from './helpers/vehicle-stock-suite.js';

/** AUT-1712: registration data captured at intake reaches the vehicle, the sale and the listing export. */
describe('Vehicle purchase registration data (e2e)', () => {
  let suite: VehicleStockSuite;
  let app: INestApplication;

  beforeAll(async () => {
    suite = await createVehicleStockSuite();
    app = suite.app;
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  // Dates come from the clock the sale rules use: first registration three years before handover.
  const handoverDay = new Date().toISOString().slice(0, 10);
  const firstRegistrationDay = new Date(
    Date.UTC(new Date().getUTCFullYear() - 3, 5, 15),
  )
    .toISOString()
    .slice(0, 10);

  const registration = {
    first_registration_date: firstRegistrationDay,
    fuel_type: 'DIESEL',
    power_kw: 110,
    registration_certificate_no: 'ZB-12345',
    key_number: 'KEY-7',
  };

  function createSale(vehicleId: string) {
    return request(app.getHttpServer())
      .post('/api/vehicle-sales')
      .set('Authorization', `Bearer ${suite.authToken}`)
      .send({
        vehicle_id: vehicleId,
        customer_id: suite.buyerId,
        sale_price: 12000,
        contract_concluded_at: handoverDay,
        handed_over_at: handoverDay,
        gewaehrleistung_shortened_negotiated: true,
      });
  }

  async function mobileDeIssueCodes(vehicleId: string, purchaseId: string) {
    await request(app.getHttpServer())
      .post(`/api/vehicle-stock/${vehicleId}/listing`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .send({ id: randomUUID(), expected_stock_purchase_id: purchaseId })
      .expect(201);
    const validation = await request(app.getHttpServer())
      .get(`/api/vehicle-stock/${vehicleId}/listing/export/validate`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .expect(200);
    const mobile = validation.body.channels.find(
      (row: { platform: string }) => row.platform === 'MOBILE_DE',
    );
    return mobile.issues.map((issue: { code: string }) => issue.code);
  }

  it('WHEN a purchase with registration data is received THEN the vehicle carries it, the sale accepts the shortening and the listing has no first-registration issue', async () => {
    const { received } = await suite.createAndReceive({
      vin: vin('REG-OK'),
      sellerType: 'VENDOR',
      extra: registration,
    });

    const vehicle = await suite.prisma.vehicle.findFirstOrThrow({
      where: { id: received.vehicle_id },
    });
    expect(vehicle.first_registration_date?.toISOString().slice(0, 10)).toBe(
      firstRegistrationDay,
    );
    expect(vehicle).toMatchObject({
      fuel_type: 'DIESEL',
      power_kw: 110,
      registration_certificate_no: 'ZB-12345',
      key_number: 'KEY-7',
    });

    const sale = await createSale(received.vehicle_id);
    expect(sale.status).toBe(201);
    expect(sale.body.gewaehrleistung_shortened_negotiated).toBe(true);

    const codes = await mobileDeIssueCodes(received.vehicle_id, received.id);
    expect(codes).not.toContain('LISTING_VEHICLE_FIRST_REGISTRATION_REQUIRED');
  });

  it('WHEN the purchase has no first registration THEN the sale still reports the missing date', async () => {
    const { received } = await suite.createAndReceive({
      vin: vin('REG-NONE'),
      sellerType: 'VENDOR',
    });

    const sale = await createSale(received.vehicle_id);
    expect(sale.status).toBe(422);
    expect(sale.body.code).toBe('GEWAEHRLEISTUNG_FIRST_REGISTRATION_REQUIRED');

    const codes = await mobileDeIssueCodes(received.vehicle_id, received.id);
    expect(codes).toContain('LISTING_VEHICLE_FIRST_REGISTRATION_REQUIRED');
  });

  it('WHEN a purchase with a Pickerl month is received THEN one inspection record carries it to the vehicle record and the due month (AUT-3604)', async () => {
    // Next year, from the same clock as the receipt: a sticker that is not expired.
    const year = new Date().getUTCFullYear() + 1;
    const { received } = await suite.createAndReceive({
      vin: vin('REG-PKL'),
      sellerType: 'VENDOR',
      extra: { pickerl_valid_until: `${year}-05` },
    });

    const records = await suite.prisma.vehicleInspectionRecord.findMany({
      where: { vehicle_id: received.vehicle_id },
    });
    expect(records).toHaveLength(1);
    expect(records[0]).toMatchObject({
      tenant_id: received.tenant_id,
      plaketten_valid_until_year: year,
      plaketten_valid_until_month: 5,
      notes: received.purchase_number,
    });
    const vehicle = await request(app.getHttpServer())
      .get(`/api/vehicle-stock/${received.vehicle_id}`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .expect(200);
    expect(vehicle.body.pickerl_due.due_month).toBe(`${year}-05`);
  });
});
