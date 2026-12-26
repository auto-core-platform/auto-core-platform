import { TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { createMemberBearer } from './tenant-test-utils.js';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
  type VehicleStockSuite,
} from './helpers/vehicle-stock-suite.js';
import { configureArrivalCheckBodyParser } from '../src/common/http/arrival-check-body-parser.js';

const PHOTO = `data:image/jpeg;base64,${'A'.repeat(200_000)}`;

/** AUT-4603: arrival check, "not deliverable", claims, repair cost and refund. */
describe('Vehicle arrival check (e2e)', () => {
  let suite: VehicleStockSuite;
  beforeAll(async () => {
    // The photos need the body limit the server installs before init.
    suite = await createVehicleStockSuite({
      configureApp: configureArrivalCheckBodyParser,
    });
  });
  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });
  const api = () => request(suite.app.getHttpServer());
  const bearer = () => `Bearer ${suite.authToken}`;
  let requestNo = 0;
  const requestId = () => `arrival-request-${++requestNo}`;

  async function car(tag: string) {
    const { received } = await suite.createAndReceive({
      vin: vin(tag),
      sellerType: 'VENDOR',
      price: 10000,
    });
    return received.vehicle_id as string;
  }

  async function check(body: Record<string, unknown>) {
    return api()
      .post('/api/vehicle-arrival-checks')
      .set('Authorization', bearer())
      .send({ client_request_id: requestId(), ...body });
  }

  async function listRow(vehicleId: string) {
    const res = await api()
      .get('/api/vehicle-stock?pageSize=100')
      .set('Authorization', bearer())
      .expect(200);
    return res.body.data.find((row: { id: string }) => row.id === vehicleId);
  }

  it('a check without a finding marks nothing and opens no claim', async () => {
    const vehicleId = await car('ARRIVEOK1');
    const res = await check({ vehicle_id: vehicleId, mileage: 12 });

    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ has_findings: false, claims: [] });
    expect((await listRow(vehicleId)).not_deliverable).toBeUndefined();
    const candidates = await api()
      .get('/api/vehicle-arrival-checks/candidates')
      .set('Authorization', bearer())
      .expect(200);
    expect(candidates.body.map((row: { id: string }) => row.id)).not.toContain(
      vehicleId,
    );
  });

  it('a damaged car is marked, claimed against the carrier, and a repeated send creates one check', async () => {
    const vehicleId = await car('ARRIVEDMG1');
    await suite.prisma.vendor.updateMany({
      where: { id: suite.vendorId, tenant_id: suite.tenantId },
      data: { claim_follow_up_days: 5 },
    });
    const salesperson = await suite.basePrisma.user.findFirstOrThrow({
      where: { firebaseUid: `e2e-user-${suite.tenantId}` },
      select: { id: true },
    });
    await suite.prisma.vehicle.updateMany({
      where: { id: vehicleId, tenant_id: suite.tenantId },
      data: { reserved_by_user_id: salesperson.id },
    });
    const body = {
      client_request_id: 'arrival-retry-0001',
      vehicle_id: vehicleId,
      carrier_vendor_id: suite.vendorId,
      damages: [{ place: 'Door left', photo_data_url: PHOTO }],
    };
    const first = await api()
      .post('/api/vehicle-arrival-checks')
      .set('Authorization', bearer())
      .send(body)
      .expect(201);
    const second = await api()
      .post('/api/vehicle-arrival-checks')
      .set('Authorization', bearer())
      .send(body)
      .expect(201);

    expect(second.body.id).toBe(first.body.id);
    const pushes = await suite.prisma.notificationOutbox.findMany({
      where: {
        tenant_id: suite.tenantId,
        event_type: 'VEHICLE_ARRIVAL_FINDING',
        source_entity_id: first.body.id,
      },
    });
    expect(pushes.map((row) => row.recipient_user_id)).toEqual([
      salesperson.id,
    ]);
    expect(first.body.claims).toHaveLength(1);
    const [claim] = first.body.claims;
    expect(claim.against).toBe('CARRIER');
    const days =
      (Date.parse(claim.follow_up_on) - Date.parse(claim.reported_on)) /
      86_400_000;
    expect(days).toBe(5);
    expect((await listRow(vehicleId)).not_deliverable).toBe(true);
    const detail = await api()
      .get(`/api/vehicle-stock/${vehicleId}`)
      .set('Authorization', bearer())
      .expect(200);
    expect(detail.body.not_deliverable).toBe(true);
    expect(detail.body.arrivalChecks).toBeUndefined();

    await api()
      .post(`/api/vehicle-arrival-checks/${first.body.id}/clear`)
      .set('Authorization', bearer())
      .expect(201);
    expect((await listRow(vehicleId)).not_deliverable).toBeUndefined();
  });

  it('a missing tow bar is compared with the ordered options and claimed from the manufacturer', async () => {
    const { received } = await suite.createAndReceive({
      vin: vin('ARRIVETOW1'),
      sellerType: 'VENDOR',
    });
    await suite.prisma.vehicleEquipmentFreeTextItem.create({
      data: {
        tenant_id: suite.tenantId,
        vehicle_id: received.vehicle_id,
        stock_purchase_id: received.id,
        text: 'Tow bar',
      },
    });
    const candidates = await api()
      .get(`/api/vehicle-arrival-checks/candidates?search=${vin('ARRIVETOW1')}`)
      .set('Authorization', bearer())
      .expect(200);
    expect(candidates.body[0].ordered_options).toEqual([
      { label_de: 'Tow bar', label_en: 'Tow bar' },
    ]);

    await check({
      vehicle_id: received.vehicle_id,
      missing_items: ['Tow bar'],
    }).then((res) => expect(res.status).toBe(201));

    const claims = await api()
      .get('/api/vehicle-arrival-checks/claims')
      .set('Authorization', bearer())
      .expect(200);
    const mine = claims.body.data.filter(
      (claim: { check: { vehicle: { id: string } } }) =>
        claim.check.vehicle.id === received.vehicle_id,
    );
    expect(mine).toEqual([
      expect.objectContaining({ against: 'MANUFACTURER', status: 'OPEN' }),
    ]);
    expect(mine[0].check.missing_items).toEqual(['Tow bar']);
  });

  it('a car from another site is checked without carrier and claim', async () => {
    const vehicleId = await car('ARRIVEMOV1');
    const res = await check({
      vehicle_id: vehicleId,
      origin: 'TRANSFER',
      carrier_vendor_id: suite.vendorId,
      damages: [{ place: 'Bumper' }],
    });

    expect(res.body).toMatchObject({
      origin: 'TRANSFER',
      carrier_vendor_id: null,
      has_findings: true,
      claims: [],
    });
  });

  it('a repair of 600.00 and a refund of 550.00 leave 50.00 on the car', async () => {
    const vehicleId = await car('ARRIVEFIX1');
    const created = await check({
      vehicle_id: vehicleId,
      damages: [{ place: 'Door' }],
    });
    const order = await api()
      .post('/api/workshop/orders')
      .set('Authorization', bearer())
      .send({ vehicleId, purpose: 'STOCK_PREP', odometer: 10 })
      .expect(201);
    await api()
      .post(`/api/vehicle-arrival-checks/${created.body.id}/repair-order`)
      .set('Authorization', bearer())
      .send({ workshop_order_id: order.body.id })
      .expect(201);
    // The completion of a preparation order books this row.
    await suite.prisma.vehicleLedgerEntry.create({
      data: {
        tenant_id: suite.tenantId,
        vehicle_id: vehicleId,
        workshop_order_id: order.body.id,
        entry_type: 'WORKSHOP_COST',
        amount: 600,
        posting_date: new Date(),
      },
    });
    await suite.prisma.vehicle.updateMany({
      where: { id: vehicleId, tenant_id: suite.tenantId },
      data: { stock_cost_basis: { increment: 600 } },
    });

    const claimId = created.body.claims[0].id as string;
    const refund = () =>
      api()
        .post(`/api/vehicle-arrival-checks/claims/${claimId}/refund`)
        .set('Authorization', bearer())
        .send({
          amount: 550,
          received_on: created.body.createdAt.slice(0, 10),
        });
    const res = await refund().expect(201);

    expect(res.body).toMatchObject({
      repair_cost: '600.00',
      difference: '50.00',
    });
    expect(res.body.refund_ledger_entry_id).toBeTruthy();
    const vehicle = await suite.prisma.vehicle.findFirstOrThrow({
      where: { id: vehicleId, tenant_id: suite.tenantId },
    });
    expect(Number(vehicle.stock_cost_basis)).toBe(10050);
    const again = await refund().expect(409);
    expect(again.body.code).toBe('VEHICLE_TRANSPORT_CLAIM_REFUND_EXISTS');
  });

  it('a refund after the sale stays on the claim and leaves the car cost alone', async () => {
    const vehicleId = await car('ARRIVESLD1');
    const created = await check({
      vehicle_id: vehicleId,
      damages: [{ place: 'Door' }],
    });
    await suite.prisma.vehicle.updateMany({
      where: { id: vehicleId, tenant_id: suite.tenantId },
      data: { stock_status: 'SOLD' },
    });

    const res = await api()
      .post(
        `/api/vehicle-arrival-checks/claims/${created.body.claims[0].id}/refund`,
      )
      .set('Authorization', bearer())
      .send({ amount: 100, received_on: created.body.createdAt.slice(0, 10) })
      .expect(201);

    expect(res.body).toMatchObject({
      refund_amount: '100',
      refund_ledger_entry_id: null,
    });
    const vehicle = await suite.prisma.vehicle.findFirstOrThrow({
      where: { id: vehicleId, tenant_id: suite.tenantId },
    });
    expect(Number(vehicle.stock_cost_basis)).toBe(10000);
  });

  it('a marked car that moved to another site is shown and cleared there', async () => {
    const vehicleId = await car('ARRIVEGONE1');
    const created = await check({
      vehicle_id: vehicleId,
      damages: [{ place: 'Door' }],
    });
    const vehicle = await suite.prisma.vehicle.findFirstOrThrow({
      where: { id: vehicleId, tenant_id: suite.tenantId },
    });
    const target = await suite.createAdditionalLotSite({
      code: 'ARRIVE-TARGET',
      grantMembership: true,
    });
    await api()
      .post(`/api/vehicle-stock/${vehicleId}/move-site`)
      .set('Authorization', bearer())
      .send({
        toSiteId: target.site.id,
        toLocationId: target.lot.id,
        expectedLocationId: vehicle.location_id,
      })
      .expect(201);
    const user = await suite.basePrisma.user.findFirstOrThrow({
      where: { firebaseUid: `e2e-user-${suite.tenantId}` },
      select: { id: true, active_site_id: true },
    });
    const useSite = (siteId: string | null) =>
      suite.basePrisma.user.update({
        where: { id: user.id },
        data: { active_site_id: siteId },
      });
    await useSite(target.site.id);
    try {
      const state = await api()
        .get(`/api/vehicle-arrival-checks/vehicle/${vehicleId}`)
        .set('Authorization', bearer())
        .expect(200);
      expect(state.body.delivery_blocked).toBe(true);
      expect(state.body.checks[0].id).toBe(created.body.id);

      await api()
        .post(`/api/vehicle-arrival-checks/${created.body.id}/clear`)
        .set('Authorization', bearer())
        .expect(201);
      expect((await listRow(vehicleId)).not_deliverable).toBeUndefined();
    } finally {
      await useSite(user.active_site_id);
    }
  });

  it('a carrier chosen later sets the follow-up date, and the list carries no photos', async () => {
    const vehicleId = await car('ARRIVELATE1');
    const created = await check({
      vehicle_id: vehicleId,
      damages: [{ place: 'Door', photo_data_url: PHOTO }],
    });
    expect(created.body.damages[0].photo_data_url).toBeUndefined();
    expect(created.body.signature_data_url).toBeUndefined();
    const claim = created.body.claims[0];
    expect(claim.follow_up_on).toBeNull();
    await suite.prisma.vendor.updateMany({
      where: { id: suite.vendorId, tenant_id: suite.tenantId },
      data: { claim_follow_up_days: 7 },
    });

    const updated = await api()
      .patch(`/api/vehicle-arrival-checks/claims/${claim.id}`)
      .set('Authorization', bearer())
      .send({ vendor_id: suite.vendorId })
      .expect(200);
    const days =
      (Date.parse(updated.body.follow_up_on) -
        Date.parse(updated.body.reported_on)) /
      86_400_000;
    expect(days).toBe(7);

    const list = await api()
      .get('/api/vehicle-arrival-checks/claims?page=1')
      .set('Authorization', bearer())
      .expect(200);
    expect(list.body.meta).toMatchObject({ page: 1, limit: 20 });
    expect(JSON.stringify(list.body)).not.toContain('data:image');
    const damageId = created.body.damages[0].id as string;
    const photo = await api()
      .get(`/api/vehicle-arrival-checks/damages/${damageId}/photo`)
      .set('Authorization', bearer())
      .expect(200);
    expect(photo.body.photo_data_url).toBe(PHOTO);
  });

  describe('access', () => {
    type Method = 'get' | 'post' | 'patch';
    let ids: {
      vehicle: string;
      check: string;
      claim: string;
      damage: string;
      order: string;
    };
    let mechanic: string;

    beforeAll(async () => {
      mechanic = await createMemberBearer(
        suite.basePrisma,
        suite.app.get(AuthService),
        {
          tenantId: suite.tenantId,
          firebaseUid: 'unused',
          email: 'unused@example.com',
          role: TenantMemberRole.OWNER,
        },
        TenantMemberRole.TECH,
      );
      const vehicle = await car('ARRIVEROLE1');
      const created = await check({
        vehicle_id: vehicle,
        damages: [{ place: 'Door', photo_data_url: PHOTO }],
      });
      ids = {
        vehicle,
        check: created.body.id,
        claim: created.body.claims[0].id,
        damage: created.body.damages[0].id,
        order: '00000000-0000-4000-8000-000000000000',
      };
    });

    const today = () => new Date().toISOString().slice(0, 10);
    // [route, method, path, body, status for a user of another tenant]
    const routes: [
      string,
      Method,
      () => string,
      () => object | undefined,
      number,
    ][] = [
      ['candidates', 'get', () => '/candidates', () => undefined, 200],
      ['claim list', 'get', () => '/claims', () => undefined, 200],
      [
        'car state',
        'get',
        () => `/vehicle/${ids.vehicle}`,
        () => undefined,
        200,
      ],
      [
        'photo',
        'get',
        () => `/damages/${ids.damage}/photo`,
        () => undefined,
        404,
      ],
      [
        'create',
        'post',
        () => '',
        () => ({ client_request_id: requestId(), vehicle_id: ids.vehicle }),
        404,
      ],
      ['clear', 'post', () => `/${ids.check}/clear`, () => undefined, 404],
      [
        'repair order',
        'post',
        () => `/${ids.check}/repair-order`,
        () => ({ workshop_order_id: ids.order }),
        404,
      ],
      [
        'change claim',
        'patch',
        () => `/claims/${ids.claim}`,
        () => ({ claim_number: 'X' }),
        404,
      ],
      [
        'refund',
        'post',
        () => `/claims/${ids.claim}/refund`,
        () => ({ amount: 1, received_on: today() }),
        404,
      ],
    ];
    const call = (
      method: Method,
      path: string,
      auth: string,
      body: object | undefined,
    ) =>
      api()
        [method](`/api/vehicle-arrival-checks${path}`)
        .set('Authorization', auth)
        .send(body);

    it.each(routes)(
      'a mechanic may not use %s',
      async (_name, method, path, body) => {
        await call(method, path(), mechanic, body()).expect(403);
      },
    );

    it.each(routes)(
      'another tenant gets nothing from %s',
      async (_name, method, path, body, status) => {
        const res = await call(
          method,
          path(),
          `Bearer ${suite.otherAuthToken}`,
          body(),
        ).expect(status);
        if (status === 200) {
          const text = JSON.stringify(res.body);
          expect(text).not.toContain(ids.vehicle);
          expect(text).not.toContain(ids.claim);
        }
      },
    );
  });
});
