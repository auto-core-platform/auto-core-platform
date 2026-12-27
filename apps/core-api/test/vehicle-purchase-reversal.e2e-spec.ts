import request from 'supertest';
import { GlobalExceptionFilter } from '../src/common/index.js';
import { stubFirebaseAdminAuthForCustomClaimsE2e } from './helpers/firebase-auth-e2e-mocks.js';
import {
  createSiteRoleBearers,
  createVehicleStockSuite,
  creditInvoiceInFull,
  disposeVehicleStockSuite,
  fiscalLockDate,
  vin,
  type VehicleStockSuite,
} from './helpers/vehicle-stock-suite.js';

/** AUT-3576: Einbuchen, Storno, check stock and journal. */
describe('Vehicle purchase reversal (e2e)', () => {
  let suite: VehicleStockSuite;
  const bearers = {} as Record<'SALES' | 'ADMIN' | 'ACCOUNTING', string>;

  beforeAll(async () => {
    stubFirebaseAdminAuthForCustomClaimsE2e();
    suite = await createVehicleStockSuite({
      configureApp: (app) => app.useGlobalFilters(new GlobalExceptionFilter()),
    });
    Object.assign(
      bearers,
      await createSiteRoleBearers(suite, [
        'SALES',
        'ADMIN',
        'ACCOUNTING',
      ] as const),
    );
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  const http = () => suite.app.getHttpServer();
  const owner = () => `Bearer ${suite.authToken}`;
  const reverse = (
    id: string,
    auth = owner(),
    body: object = { reason: 'x' },
  ) =>
    request(http())
      .post(`/api/vehicle-purchases/${id}/reverse`)
      .set('Authorization', auth)
      .send(body);
  const status = (id: string) =>
    request(http())
      .get(`/api/vehicle-purchases/${id}/reversal`)
      .set('Authorization', owner());
  const receive = async (
    tag: string,
    sellerType: 'VENDOR' | 'CUSTOMER',
    confirmOverwrite?: boolean,
  ) => {
    const { received } = await suite.createAndReceive({
      vin: vin(tag),
      sellerType,
      price: 12.5,
      extra: { plate: 'W 3576 AB' },
      confirmOverwrite,
    });
    return {
      id: received.id as string,
      vehicleId: received.vehicle_id as string,
    };
  };
  const ledger = (vehicleId: string) =>
    suite.prisma.vehicleLedgerEntry.findMany({
      where: { vehicle_id: vehicleId },
      orderBy: { createdAt: 'asc' },
    });
  const vehicleOf = (id: string) =>
    suite.prisma.vehicle.findFirstOrThrow({ where: { id } });

  it('counter-books the purchase, takes the vehicle out of stock and clears plate and owner', async () => {
    const { id, vehicleId } = await receive('REV3576A', 'VENDOR');

    const offered = await status(id).expect(200);
    expect(offered.body).toMatchObject({ eligible: true, blockedCode: null });

    const done = await reverse(id, owner(), {
      reason: '  Tippfehler beim Preis  ',
    }).expect(201);
    expect(done.body).toMatchObject({ status: 'CANCELLED', eligible: false });

    expect(await vehicleOf(vehicleId)).toMatchObject({
      inventory_role: 'CUSTOMER',
      stock_status: null,
      stock_cost_basis: null,
      stock_received_at: null,
      location_id: null,
      plate: null,
      plate_normalized: null,
      customer_id: null,
    });
    const rows = await ledger(vehicleId);
    expect(rows.map((r) => r.amount.toFixed(2))).toEqual(['12.50', '-12.50']);
    expect(rows[1]).toMatchObject({
      entry_type: 'PURCHASE',
      reversal_of_id: rows[0].id,
      vehicle_purchase_id: id,
      notes: 'Tippfehler beim Preis',
    });
    const audit = await suite.prisma.auditLog.findFirstOrThrow({
      where: {
        entity_type: 'VehiclePurchase',
        entity_id: id,
        action: 'UPDATE',
      },
      orderBy: { occurred_at: 'desc' },
    });
    expect(audit.after).toMatchObject({ reason: 'Tippfehler beim Preis' });
    await request(http())
      .get(`/api/vehicle-stock/${vehicleId}`)
      .set('Authorization', owner())
      .expect(404);

    const again = await reverse(id).expect(409);
    expect(again.body.code).toBe('VEHICLE_PURCHASE_REVERSAL_NOT_RECEIVED');
    expect(await ledger(vehicleId)).toHaveLength(2);
  });

  const patchOwner = (vehicleId: string, customerId: string | null) =>
    request(http())
      .patch(`/api/vehicles/${vehicleId}`)
      .set('Authorization', owner())
      .send({ customer_id: customerId })
      .expect(200);

  /** A customer vehicle whose owner has had it since an earlier day. */
  const ownedSinceEarlier = async (tag: string) => {
    const created = await request(http())
      .post('/api/vehicles')
      .set('Authorization', owner())
      .send({
        vin: vin(tag),
        make: 'Volkswagen',
        model: 'Golf',
        year: 2018,
        customer_id: suite.sellerCustomerId,
      })
      .expect(201);
    const vehicleId = created.body.id as string;
    await suite.prisma.vehicleParty.updateMany({
      where: { tenant_id: suite.tenantId, vehicle_id: vehicleId },
      data: { valid_from: new Date(Date.now() - 30 * 24 * 60 * 60 * 1000) },
    });
    return vehicleId;
  };

  it.each([
    ['assigned on the receipt day', 'REV3576J', 'same-day'],
    ['since an earlier day', 'REV3576K', 'earlier'],
    ['changed on the receipt day', 'REV3576L', 'changed'],
    ['cleared on the receipt day', 'REV3576M', 'cleared'],
  ])(
    'restores exactly the owner at intake: %s',
    async (_label, tag, history) => {
      let vehicleId: string;
      let expected: string | null = suite.sellerCustomerId;
      if (history === 'same-day') {
        const created = await request(http())
          .post('/api/vehicles')
          .set('Authorization', owner())
          .send({
            vin: vin(tag),
            make: 'Volkswagen',
            model: 'Golf',
            year: 2018,
            customer_id: suite.sellerCustomerId,
          })
          .expect(201);
        vehicleId = created.body.id as string;
      } else {
        vehicleId = await ownedSinceEarlier(tag);
      }
      if (history === 'changed') {
        await patchOwner(vehicleId, suite.buyerId);
        expected = suite.buyerId;
      }
      if (history === 'cleared') {
        await patchOwner(vehicleId, null);
        expected = null;
      }
      // The vendor is not the owner on file, so the intake asks for confirmation.
      const { id } = await receive(tag, 'VENDOR', true);
      expect((await vehicleOf(vehicleId)).customer_id).toBeNull();

      await reverse(id).expect(201);

      expect((await vehicleOf(vehicleId)).customer_id).toBe(expected);
    },
  );

  /** A customer's car with plate and mileage, then bought from that customer. */
  const buyCustomerCar = async (
    tag: string,
    plate: string,
    extra: Record<string, unknown>,
  ) => {
    const created = await request(http())
      .post('/api/vehicles')
      .set('Authorization', owner())
      .send({
        vin: vin(tag),
        make: 'Volkswagen',
        model: 'Golf',
        year: 2018,
        plate,
        customer_id: suite.sellerCustomerId,
      })
      .expect(201);
    await suite.prisma.vehicle.update({
      where: { id: created.body.id as string },
      data: { mileage: 40000 },
    });
    const { received } = await suite.createAndReceive({
      vin: vin(tag),
      sellerType: 'CUSTOMER',
      extra,
      confirmOverwrite: true,
    });
    return { id: received.id as string, vehicleId: created.body.id as string };
  };
  const plateHits = async (plate: string) => {
    const found = await request(http())
      .get('/api/vehicles')
      .query({ search: plate })
      .set('Authorization', owner())
      .expect(200);
    return (found.body.data as { id: string }[]).map((row) => row.id);
  };

  it.each([
    ['the purchase changed the plate', 'REV4446A', 'W 4446 AA', 'W 9999 ZZ'],
    ['the purchase left the plate empty', 'REV4446B', 'W 4446 BB', undefined],
  ])(
    'gives the car back owner and plate when %s',
    async (_label, tag, plate, purchasePlate) => {
      const { id, vehicleId } = await buyCustomerCar(tag, plate, {
        plate: purchasePlate,
        mileage: 41000,
      });

      const done = await reverse(id).expect(201);

      expect(done.body.plateNotRestored).toBeUndefined();
      expect(await vehicleOf(vehicleId)).toMatchObject({
        customer_id: suite.sellerCustomerId,
        plate,
        plate_normalized: plate.replace(/ /g, ''),
        // Not restored; the dialog says that these keep the purchase values.
        mileage: 41000,
      });
      expect(await plateHits(plate)).toContain(vehicleId);
    },
  );

  it('leaves the plate with the car that has it by now and reports it', async () => {
    const { id, vehicleId } = await buyCustomerCar('REV4446C', 'W 4446 CC', {
      plate: 'W 8888 ZZ',
    });
    const other = await request(http())
      .post('/api/vehicles')
      .set('Authorization', owner())
      .send({
        vin: vin('REV4446D'),
        make: 'Volkswagen',
        model: 'Polo',
        year: 2020,
        plate: 'W-4446 CC',
        customer_id: suite.buyerId,
      })
      .expect(201);

    const done = await reverse(id).expect(201);

    expect(done.body.plateNotRestored).toBe('W 4446 CC');
    expect(await vehicleOf(vehicleId)).toMatchObject({
      customer_id: suite.sellerCustomerId,
      plate: null,
      plate_normalized: null,
    });
    expect((await vehicleOf(other.body.id as string)).plate).toBe('W-4446 CC');
  });

  it('requires a reason', async () => {
    const { id, vehicleId } = await receive('REV3576C', 'VENDOR');
    await reverse(id, owner(), {}).expect(400);
    await reverse(id, owner(), { reason: '   ' }).expect(400);
    expect(await ledger(vehicleId)).toHaveLength(1);
  });

  const draftSale = (vehicleId: string) =>
    request(http())
      .post('/api/vehicle-sales')
      .set('Authorization', owner())
      .send({
        vehicle_id: vehicleId,
        customer_id: suite.buyerId,
        sale_price: 100,
      })
      .expect(201);

  it('refuses a reserved vehicle with its own code', async () => {
    const { id, vehicleId } = await receive('REV3576D', 'VENDOR');
    await suite.prisma.vehicle.update({
      where: { id: vehicleId },
      data: { stock_status: 'RESERVED' },
    });
    const reserved = await reverse(id).expect(409);
    expect(reserved.body.code).toBe('VEHICLE_PURCHASE_REVERSAL_RESERVED');
    expect(await ledger(vehicleId)).toHaveLength(1);
  });

  it('leaves an open sale draft that can no longer be invoiced', async () => {
    const { id, vehicleId } = await receive('REV3576H', 'VENDOR');
    const sale = await draftSale(vehicleId);

    await reverse(id).expect(201);

    const refused = await request(http())
      .post(`/api/vehicle-sales/${sale.body.id}/finalize`)
      .set('Authorization', owner());
    expect(refused.status).toBe(409);
    expect(await ledger(vehicleId)).toHaveLength(2);
  });

  it('refuses a sold vehicle with its own code', async () => {
    const { id, vehicleId } = await receive('REV3576E', 'VENDOR');
    const sale = await draftSale(vehicleId);
    await request(http())
      .post(`/api/vehicle-sales/${sale.body.id}/finalize`)
      .set('Authorization', owner())
      .expect(201);

    expect((await status(id).expect(200)).body.blockedCode).toBe(
      'VEHICLE_PURCHASE_REVERSAL_VEHICLE_SOLD',
    );
    const sold = await reverse(id).expect(409);
    expect(sold.body.code).toBe('VEHICLE_PURCHASE_REVERSAL_VEHICLE_SOLD');
  });

  it('refuses a corrected purchase once an older draft sold the car and it came back', async () => {
    const first = await receive('REV3576N', 'VENDOR');
    const sale = await draftSale(first.vehicleId);
    await reverse(first.id).expect(201);
    const second = await receive('REV3576N', 'VENDOR');
    expect(second.vehicleId).toBe(first.vehicleId);

    const sold = await request(http())
      .post(`/api/vehicle-sales/${sale.body.id}/finalize`)
      .set('Authorization', owner())
      .expect(201);
    await creditInvoiceInFull(suite, sold.body.invoice.id as string);
    await request(http())
      .post(`/api/vehicle-sales/${sale.body.id}/reverse`)
      .set('Authorization', owner())
      .expect(201);
    expect((await vehicleOf(second.vehicleId)).stock_status).toBe('IN_STOCK');

    const refused = await reverse(second.id).expect(409);
    expect(refused.body.code).toBe('VEHICLE_PURCHASE_REVERSAL_VEHICLE_SOLD');
  });

  it('refuses a locked period and changes nothing', async () => {
    const { id, vehicleId } = await receive('REV3576F', 'VENDOR');
    const lock = (lock_date: Date | null) =>
      Promise.all([
        suite.prisma.legalEntityFinanceSettings.updateMany({
          where: { tenant_id: suite.tenantId },
          data: { lock_date },
        }),
        suite.prisma.financeSettings.updateMany({
          where: { tenant_id: suite.tenantId },
          data: { lock_date },
        }),
      ]);
    await lock(new Date(fiscalLockDate));
    try {
      expect((await status(id).expect(200)).body.blockedCode).toBe(
        'FISCAL_PERIOD_LOCKED',
      );
      const locked = await reverse(id).expect(422);
      expect(locked.body.code).toBe('FISCAL_PERIOD_LOCKED');
      expect((await vehicleOf(vehicleId)).stock_status).toBe('IN_STOCK');
      expect(await ledger(vehicleId)).toHaveLength(1);
    } finally {
      await lock(null);
    }
  });

  // Months relative to the clock the receipt uses, so "expired" and "valid" stay true.
  const stickerYear = new Date().getUTCFullYear();
  it.each([
    ['another valid month', 'PKLV', `${stickerYear + 1}-05`],
    ['an expired month', 'PKLE', `${stickerYear - 1}-02`],
  ])(
    'WHEN a purchase is cancelled and received again the same day with %s THEN only the corrected Pickerl record remains (AUT-3604)',
    async (_case, tag, corrected) => {
      const receiveWith = (month: string) =>
        suite.createAndReceive({
          vin: vin(tag),
          sellerType: 'VENDOR',
          extra: { pickerl_valid_until: month },
        });
      const first = await receiveWith(`${stickerYear + 2}-05`);
      await reverse(first.received.id as string).expect(201);
      const second = await receiveWith(corrected);
      const vehicleId = second.received.vehicle_id as string;

      const records = await suite.prisma.vehicleInspectionRecord.findMany({
        where: { vehicle_id: vehicleId },
      });
      expect(records.map((r) => r.vehicle_purchase_id)).toEqual([
        second.received.id,
      ]);
      const detail = await request(http())
        .get(`/api/vehicle-stock/${vehicleId}`)
        .set('Authorization', owner())
        .expect(200);
      expect(detail.body.pickerl_due.due_month).toBe(corrected);
    },
  );

  it('lets owner and admin only reverse, and only inside their tenant', async () => {
    const { id } = await receive('REV3576G', 'VENDOR');
    for (const role of ['SALES', 'ACCOUNTING'] as const) {
      await reverse(id, `${bearers[role]}`).expect(403);
      await request(http())
        .get(`/api/vehicle-purchases/${id}/reversal`)
        .set('Authorization', `${bearers[role]}`)
        .expect(403);
    }
    await reverse(id, `Bearer ${suite.otherAuthToken}`).expect(404);
    await reverse(id, `${bearers.ADMIN}`).expect(201);
  });
});
