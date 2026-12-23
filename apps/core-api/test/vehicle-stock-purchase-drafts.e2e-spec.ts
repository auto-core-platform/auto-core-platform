import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
} from './helpers/vehicle-stock-suite.js';
import type { VehicleStockSuite } from './helpers/vehicle-stock-suite.js';

describe('Vehicle stock trading (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let authToken: string;
  let otherAuthToken: string;
  let vendorId: string;
  let createAndReceive: VehicleStockSuite['createAndReceive'];

  beforeAll(async () => {
    ({
      app,
      basePrisma,
      prisma,
      tenantId,
      otherTenantId,
      authToken,
      otherAuthToken,
      vendorId,
      createAndReceive,
    } = await createVehicleStockSuite());
  });

  afterAll(async () => {
    await disposeVehicleStockSuite({
      app,
      basePrisma,
      prisma,
      tenantId,
      otherTenantId,
    });
  });

  describe('purchase identity validation (AUT-1692)', () => {
    const validBody = () => ({
      seller_type: 'VENDOR',
      vendor_id: vendorId,
      tax_basis: 'DEALER_MARGIN',
      vin: vin('IDENT1'),
      make: 'Volkswagen',
      model: 'Passat',
      year: 2016,
      purchase_price: 8000,
    });
    const tooLateYear = () => new Date().getUTCFullYear() + 2;

    it.each([
      ['VIN 123', { vin: '123' }, 'VEHICLE_PURCHASE_VIN_INVALID'],
      ['blank VIN', { vin: '   ' }, 'VEHICLE_PURCHASE_VIN_INVALID'],
      ['blank make', { make: '   ' }, 'VEHICLE_PURCHASE_MAKE_REQUIRED'],
      ['blank model', { model: '   ' }, 'VEHICLE_PURCHASE_MODEL_REQUIRED'],
      ['year 2099', { year: 2099 }, 'VEHICLE_PURCHASE_YEAR_INVALID'],
    ])(
      'rejects %s on POST and PATCH with 400 and a code',
      async (_l, bad, code) => {
        const res = await request(app.getHttpServer())
          .post('/api/vehicle-purchases')
          .set('Authorization', `Bearer ${authToken}`)
          .send({ ...validBody(), ...bad })
          .expect(400);
        expect(res.body.code).toBe(code);

        const created = await request(app.getHttpServer())
          .post('/api/vehicle-purchases')
          .set('Authorization', `Bearer ${authToken}`)
          .send({ ...validBody(), vin: vin(`IDP${code.length}${_l.length}`) })
          .expect(201);
        const patched = await request(app.getHttpServer())
          .patch(`/api/vehicle-purchases/${created.body.id}`)
          .set('Authorization', `Bearer ${authToken}`)
          .send(bad)
          .expect(400);
        expect(patched.body.code).toBe(code);
      },
    );

    it('rejects a year after next year but accepts next year', async () => {
      const res = await request(app.getHttpServer())
        .post('/api/vehicle-purchases')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ ...validBody(), year: tooLateYear() })
        .expect(400);
      expect(res.body.code).toBe('VEHICLE_PURCHASE_YEAR_INVALID');

      await request(app.getHttpServer())
        .post('/api/vehicle-purchases')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          ...validBody(),
          vin: vin('IDNEXT'),
          year: new Date().getUTCFullYear() + 1,
        })
        .expect(201);
    });
  });

  it('clears optional details of a draft sent as null and keeps omitted ones (AUT-3572)', async () => {
    const details = {
      plate: 'W-123TT',
      color: 'Rot',
      mileage: 1000,
      key_number: 'K-1',
      registration_certificate_no: 'ZB-1',
      first_registration_date: new Date().toISOString().slice(0, 10),
      fuel_type: 'DIESEL',
      power_kw: 110,
    };
    const created = await request(app.getHttpServer())
      .post('/api/vehicle-purchases')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        seller_type: 'VENDOR',
        vendor_id: vendorId,
        tax_basis: 'DEALER_MARGIN',
        vin: vin('CLEAR1'),
        make: 'Volkswagen',
        model: 'Passat',
        year: 2016,
        purchase_price: 8000,
        ...details,
      })
      .expect(201);
    const url = `/api/vehicle-purchases/${created.body.id}`;

    const kept = await request(app.getHttpServer())
      .patch(url)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ make: 'VW' })
      .expect(200);
    expect(kept.body).toMatchObject({ plate: 'W-123TT', power_kw: 110 });

    const cleared = Object.fromEntries(
      Object.keys(details).map((key) => [key, null]),
    );
    await request(app.getHttpServer())
      .patch(url)
      .set('Authorization', `Bearer ${authToken}`)
      .send(cleared)
      .expect(200);
    const stored = await request(app.getHttpServer())
      .get(url)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(stored.body).toMatchObject(cleared);
  });

  it('keeps draft purchases off the default list and lists them under PURCHASE_DRAFT', async () => {
    const draftVin = vin('DRAFT1');
    const createRes = await request(app.getHttpServer())
      .post('/api/vehicle-purchases')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        seller_type: 'VENDOR',
        vendor_id: vendorId,
        tax_basis: 'DEALER_MARGIN',
        vin: draftVin,
        make: 'Volkswagen',
        model: 'Passat',
        year: 2016,
        purchase_price: 8000,
      })
      .expect(201);

    const defaultRes = await request(app.getHttpServer())
      .get('/api/vehicle-stock')
      .query({ search: draftVin })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(defaultRes.body.data).toEqual([]);

    const onOrderRes = await request(app.getHttpServer())
      .get('/api/vehicle-stock')
      .query({ search: draftVin, stock_status: 'ON_ORDER' })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(onOrderRes.body.data).toEqual([]);

    const listRes = await request(app.getHttpServer())
      .get('/api/vehicle-stock')
      .query({ search: draftVin, stock_status: 'PURCHASE_DRAFT' })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const row = listRes.body.data.find(
      (item: { vin: string }) => item.vin === draftVin,
    );
    expect(row).toMatchObject({
      id: createRes.body.id,
      draft_purchase_id: createRes.body.id,
      purchase_number: createRes.body.purchase_number,
      stock_status: 'PURCHASE_DRAFT',
      make: 'Volkswagen',
      model: 'Passat',
      year: 2016,
    });
    expect(row.created_at).toEqual(expect.any(String));
  });

  it('deletes a DRAFT purchase and refuses delete after receive', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/api/vehicle-purchases')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        seller_type: 'VENDOR',
        vendor_id: vendorId,
        tax_basis: 'DEALER_MARGIN',
        vin: vin('DEL01'),
        make: 'Volkswagen',
        model: 'Polo',
        year: 2015,
        purchase_price: 5000,
      })
      .expect(201);

    await request(app.getHttpServer())
      .delete(`/api/vehicle-purchases/${createRes.body.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .get(`/api/vehicle-purchases/${createRes.body.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(404);

    const { purchase } = await createAndReceive({
      vin: vin('DEL02'),
      sellerType: 'VENDOR',
    });

    await request(app.getHttpServer())
      .delete(`/api/vehicle-purchases/${purchase.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(409);

    await request(app.getHttpServer())
      .get(`/api/vehicle-purchases/${purchase.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
  });

  it('hides another tenant draft from the stock list and from delete', async () => {
    const draftVin = vin('XTENA');
    const createRes = await request(app.getHttpServer())
      .post('/api/vehicle-purchases')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        seller_type: 'VENDOR',
        vendor_id: vendorId,
        tax_basis: 'DEALER_MARGIN',
        vin: draftVin,
        make: 'Volkswagen',
        model: 'Tiguan',
        year: 2017,
        purchase_price: 9000,
      })
      .expect(201);

    const foreignList = await request(app.getHttpServer())
      .get('/api/vehicle-stock')
      .query({ search: draftVin })
      .set('Authorization', `Bearer ${otherAuthToken}`)
      .expect(200);

    expect(
      foreignList.body.data.filter(
        (item: { vin: string }) => item.vin === draftVin,
      ),
    ).toEqual([]);

    await request(app.getHttpServer())
      .delete(`/api/vehicle-purchases/${createRes.body.id}`)
      .set('Authorization', `Bearer ${otherAuthToken}`)
      .expect(404);

    await request(app.getHttpServer())
      .get(`/api/vehicle-purchases/${createRes.body.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
  });

  it('paginates draft purchases ahead of received vehicles', async () => {
    const make = 'PagMix';
    const firstDraft = await request(app.getHttpServer())
      .post('/api/vehicle-purchases')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        seller_type: 'VENDOR',
        vendor_id: vendorId,
        tax_basis: 'DEALER_MARGIN',
        vin: vin('PGMX1'),
        make,
        model: 'DraftOne',
        year: 2014,
        purchase_price: 4000,
      })
      .expect(201);
    const secondDraft = await request(app.getHttpServer())
      .post('/api/vehicle-purchases')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        seller_type: 'VENDOR',
        vendor_id: vendorId,
        tax_basis: 'DEALER_MARGIN',
        vin: vin('PGMX2'),
        make,
        model: 'DraftTwo',
        year: 2014,
        purchase_price: 4000,
      })
      .expect(201);
    const received = await createAndReceive({
      vin: vin('PGMX3'),
      sellerType: 'VENDOR',
    });
    await prisma.vehicle.update({
      where: { id: received.received.vehicle_id },
      data: { make, model: 'Received' },
    });

    const page1 = await request(app.getHttpServer())
      .get('/api/vehicle-stock')
      .query({
        search: make,
        stock_status: 'PURCHASE_DRAFT',
        limit: '1',
        page: '1',
      })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    const page2 = await request(app.getHttpServer())
      .get('/api/vehicle-stock')
      .query({
        search: make,
        stock_status: 'PURCHASE_DRAFT',
        limit: '1',
        page: '2',
      })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    const vehicles = await request(app.getHttpServer())
      .get('/api/vehicle-stock')
      .query({ search: make })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(page1.body.meta.total).toBe(2);
    expect(page1.body.data).toHaveLength(1);
    expect(page2.body.data).toHaveLength(1);
    expect([firstDraft.body.id, secondDraft.body.id].sort()).toEqual(
      [page1.body.data[0].id, page2.body.data[0].id].sort(),
    );
    expect(vehicles.body.data).toHaveLength(1);
    expect(vehicles.body.data[0]).toMatchObject({
      id: received.received.vehicle_id,
      draft_purchase_id: null,
    });
  });

  it('refuses to delete a DRAFT purchase that already has ledger entries', async () => {
    const createRes = await request(app.getHttpServer())
      .post('/api/vehicle-purchases')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        seller_type: 'VENDOR',
        vendor_id: vendorId,
        tax_basis: 'DEALER_MARGIN',
        vin: vin('LEDGR1'),
        make: 'Volkswagen',
        model: 'Caddy',
        year: 2013,
        purchase_price: 3500,
      })
      .expect(201);

    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Volkswagen',
        model: 'Caddy',
        year: 2013,
        vin: vin('LEDGRV'),
        inventory_role: 'CUSTOMER',
      },
    });
    await prisma.vehicleLedgerEntry.create({
      data: {
        tenant_id: tenantId,
        vehicle_id: vehicle.id,
        entry_type: 'PURCHASE',
        amount: 3500,
        posting_date: new Date(),
        vehicle_purchase_id: createRes.body.id,
      },
    });

    await request(app.getHttpServer())
      .delete(`/api/vehicle-purchases/${createRes.body.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(409);

    await request(app.getHttpServer())
      .get(`/api/vehicle-purchases/${createRes.body.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
  });
});
