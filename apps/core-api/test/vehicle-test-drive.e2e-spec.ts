import request from 'supertest';
import { TenantMemberRole } from '@prisma/client';
import { AuthService } from '../src/auth/auth.service.js';
import { CustomerConsentRetentionService } from '../src/customer-consent/customer-consent-retention.service.js';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
} from './helpers/vehicle-stock-suite.js';
import {
  createSiteMemberBearer,
  resolveTestMainSiteId,
  runWithTenantContext,
} from './tenant-test-utils.js';

jest.setTimeout(60000);

const HOUR = 60 * 60 * 1000;

describe('Test drives of stock vehicles (AUT-3595, e2e)', () => {
  let suite: Awaited<ReturnType<typeof createVehicleStockSuite>>;
  let sales: string;
  let tech: string;
  let vehicleId: string;
  const now = new Date();

  const http = () => request(suite.app.getHttpServer());
  const body = (over: Record<string, unknown> = {}) => ({
    customerId: suite.buyerId,
    driverName: 'Buyer Person',
    startsAt: new Date(now.getTime() - HOUR).toISOString(),
    endsAt: now.toISOString(),
    plate: 'W-PROBE1',
    licenceChecked: true,
    ...over,
  });
  const create = (auth: string, payload = body()) =>
    http()
      .post(`/api/vehicle-stock/${vehicleId}/test-drives`)
      .set('Authorization', auth)
      .send(payload);
  const list = (auth: string) =>
    http()
      .get(`/api/vehicle-stock/${vehicleId}/test-drives`)
      .set('Authorization', auth);
  const protocol = (auth: string, id: string) =>
    http()
      .get(`/api/vehicle-stock/test-drives/${id}`)
      .set('Authorization', auth);

  beforeAll(async () => {
    suite = await createVehicleStockSuite();
    const auth = suite.app.get(AuthService);
    const tenant = await suite.basePrisma.tenant.findUniqueOrThrow({
      where: { id: suite.tenantId },
    });
    const testTenant = { tenantId: tenant.id, slug: tenant.slug };
    const siteId = await resolveTestMainSiteId(suite.prisma, suite.tenantId);
    sales = await createSiteMemberBearer(
      suite.basePrisma,
      auth,
      testTenant as never,
      TenantMemberRole.SALES,
      siteId,
    );
    tech = await createSiteMemberBearer(
      suite.basePrisma,
      auth,
      testTenant as never,
      TenantMemberRole.TECH,
      siteId,
    );
    const created = await suite.createAndReceive({
      vin: vin('TD-1'),
      sellerType: 'VENDOR',
    });
    vehicleId = created.received.vehicle_id;
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  it('records a test drive and serves its protocol with driver, car and operator', async () => {
    const created = await create(sales).expect(201);
    expect(created.body).toMatchObject({
      driverName: 'Buyer Person',
      driverAddress: 'Käufergasse 1, 1010 Wien',
      plate: 'W-PROBE1',
      licenceChecked: true,
    });

    const sheet = await protocol(sales, created.body.id).expect(200);
    expect(sheet.body).toMatchObject({
      make: 'Volkswagen',
      model: 'Golf',
      operator: { name: expect.any(String) },
    });
    const listed = await list(sales).expect(200);
    expect(listed.body.data.map((row: { id: string }) => row.id)).toEqual([
      created.body.id,
    ]);
  });

  it('refuses a drive without a checked licence or with the return before the start', async () => {
    const unchecked = await create(
      sales,
      body({ licenceChecked: false }),
    ).expect(422);
    expect(unchecked.body.code).toBe('VEHICLE_TEST_DRIVE_LICENCE_UNCHECKED');
    const backwards = await create(
      sales,
      body({ endsAt: new Date(now.getTime() - 2 * HOUR).toISOString() }),
    ).expect(422);
    expect(backwards.body.code).toBe('VEHICLE_TEST_DRIVE_PERIOD_INVALID');
  });

  it('answers 403 to a mechanic on list, create and protocol', async () => {
    const created = await create(sales).expect(201);
    await list(tech).expect(403);
    await create(tech).expect(403);
    await protocol(tech, created.body.id).expect(403);
  });

  it('keeps vehicles and protocols of another tenant out of reach', async () => {
    const created = await create(sales).expect(201);
    const foreign = `Bearer ${suite.otherAuthToken}`;
    await create(foreign).expect(404);
    await protocol(foreign, created.body.id).expect(404);
    const listed = await list(foreign).expect(200);
    expect(listed.body.data).toEqual([]);
  });

  it('keeps the driver after a GDPR erasure until the retention period ends', async () => {
    const customer = await suite.prisma.customer.create({
      data: {
        tenant_id: suite.tenantId,
        first_name: 'Erna',
        last_name: 'Erasable',
        type: 'PRIVATE',
      },
    });
    const created = await create(
      sales,
      body({ customerId: customer.id, driverName: 'Erna Erasable' }),
    ).expect(201);
    await http()
      .post(`/api/customers/${customer.id}/erase`)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .send({})
      .expect(201);

    const drive = () =>
      suite.prisma.vehicleTestDrive.findFirstOrThrow({
        where: { id: created.body.id, tenant_id: suite.tenantId },
      });
    const kept = await drive();
    expect(kept.driver_name).toBe('Erna Erasable');
    expect(kept.erase_after).not.toBeNull();
    expect(kept.driver_phone).toBeNull();
    expect(kept.known_damages).toBeNull();

    const noDriver = {
      driverName: null,
      driverCompanyName: null,
      driverAddress: null,
      driverPhone: null,
      knownDamages: null,
    };
    const listed = await list(sales).expect(200);
    expect(
      listed.body.data.find((r: { id: string }) => r.id === created.body.id),
    ).toMatchObject(noDriver);
    const sheet = await protocol(sales, created.body.id).expect(200);
    expect(sheet.body).toMatchObject(noDriver);

    const records = `/api/vehicle-stock/${vehicleId}/test-drives/driver-records`;
    await http().get(records).set('Authorization', sales).expect(403);
    const retained = await http()
      .get(records)
      .set('Authorization', `Bearer ${suite.authToken}`)
      .expect(200);
    expect(retained.body.data).toEqual([
      expect.objectContaining({ driverName: 'Erna Erasable' }),
    ]);
    await create(sales, body({ customerId: customer.id })).expect(409);

    await runWithTenantContext(suite.tenantId, () =>
      suite.app
        .get(CustomerConsentRetentionService)
        .purgeForTenant(suite.tenantId, kept.erase_after!),
    );
    expect((await drive()).driver_name).toBeNull();
  });
});
