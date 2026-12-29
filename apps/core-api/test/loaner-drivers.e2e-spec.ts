import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { siteDay } from '../src/common/i18n/vienna-date-time.js';
import { CustomerConsentRetentionService } from '../src/customer-consent/customer-consent-retention.service.js';
import { setLoanerNowForTests } from '../src/loaner-vehicles/loaner-clock.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  createMemberBearer,
  createTenantAwarePrisma,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

const DAY = 24 * 60 * 60 * 1000;

describe('Loaner drivers and licence data (AUT-3990, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let admin: string;
  let accounting: string;
  let otherAdmin: string;
  let bookingId: string;
  /** All loan and licence dates derive from this clock. */
  const now = new Date();
  const at = (days: number) => new Date(now.getTime() + days * DAY);

  const http = () => request(app.getHttpServer());
  const daughter = {
    name: 'Anna Beispiel',
    addressStreet: 'Ringstraße 1',
    addressZip: '1010',
    addressCity: 'Wien',
    licenceClass: 'B',
    licenceValidUntil: siteDay(at(400)),
  };
  const handOver = (body: Record<string, unknown>, id = bookingId) =>
    http()
      .post(`/api/workshop/loaner-bookings/${id}/hand-over`)
      .set('Authorization', admin)
      .send({
        odometerOut: 100,
        fuelOut: 80,
        driverLicenceChecked: true,
        ...body,
      });
  const detail = (auth = admin) =>
    http()
      .get(`/api/workshop/loaner-bookings/${bookingId}`)
      .set('Authorization', auth);
  const driverRows = () =>
    prisma.loanerBookingDriver.findMany({
      where: { tenant_id: tenantId, booking_id: bookingId },
      orderBy: { position: 'asc' },
    });
  const purge = (when: Date) =>
    runWithTenantContext(tenantId, () =>
      app.get(CustomerConsentRetentionService).purgeForTenant(tenantId, when),
    );
  const returnLoan = (damage: Record<string, unknown> = {}) =>
    http()
      .post(`/api/workshop/loaner-bookings/${bookingId}/return`)
      .set('Authorization', admin)
      .send({ odometerIn: 200, fuelIn: 80, ...damage })
      .expect(201);

  async function activateSite(firebaseUid: string, tenant: string) {
    const siteId = await resolveTestMainSiteId(basePrisma, tenant);
    const user = await basePrisma.user.update({
      where: { firebaseUid },
      data: { active_site_id: siteId },
    });
    await createTenantAwarePrisma(basePrisma, tenant).siteMembership.create({
      data: {
        tenant_id: tenant,
        user_id: user.id,
        site_id: siteId,
        is_active: true,
      },
    });
  }

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
  });

  beforeEach(async () => {
    setLoanerNowForTests(now);
    const tenant = await createTestTenant(basePrisma, 'aut3990');
    const other = await createTestTenant(basePrisma, 'aut3990x');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    const auth = app.get(AuthService);
    admin = await createMemberBearer(basePrisma, auth, tenant, 'OWNER');
    accounting = await createMemberBearer(
      basePrisma,
      auth,
      tenant,
      'ACCOUNTING',
    );
    otherAdmin = await createMemberBearer(basePrisma, auth, other, 'OWNER');
    // Loaner routes are site-scoped: give every member an active site.
    for (const role of ['owner', 'accounting']) {
      await activateSite(`e2e-${role}-${tenantId}`, tenantId);
    }
    await activateSite(`e2e-owner-${other.tenantId}`, other.tenantId);

    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2021,
        plate: 'W-LEIH1',
      },
    });
    const loanerVehicle = await prisma.loanerVehicle.create({
      data: {
        tenant_id: tenantId,
        site_id: await resolveTestMainSiteId(basePrisma, tenantId),
        vehicle_id: vehicle.id,
        display_name: 'Pool Octavia',
      },
    });
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        type: 'PRIVATE',
        first_name: 'Erika',
        last_name: 'Lenkerin',
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
      },
    });
    bookingId = (
      await prisma.loanerBooking.create({
        data: {
          tenant_id: tenantId,
          loaner_vehicle_id: loanerVehicle.id,
          customer_id: customer.id,
          planned_from: now,
          planned_to: at(2),
        },
      })
    ).id;
  });

  afterAll(async () => {
    setLoanerNowForTests(undefined);
    await teardownTestApp(app);
  });

  it('records drivers, licence data and the trip abroad and shows them on the protocol', async () => {
    await handOver({
      drivers: [daughter, { ...daughter, name: 'Ben Beispiel' }],
      abroadAllowed: true,
      abroadCountries: 'Kroatien, Slowenien',
    }).expect(201);

    const { body } = await detail().expect(200);
    expect(body).toMatchObject({
      abroadAllowed: true,
      abroadCountries: 'Kroatien, Slowenien',
      drivers: [
        { ...daughter, isCustomer: false, licenceNoExpiry: false },
        { name: 'Ben Beispiel', addressCity: 'Wien' },
      ],
    });
  });

  it('accepts "no expiry" for the customer and stores no name or address for them', async () => {
    await handOver({
      drivers: [{ isCustomer: true, licenceNoExpiry: true }],
    }).expect(201);

    await expect(driverRows()).resolves.toMatchObject([
      { is_customer: true, name: null, licence_no_expiry: true },
    ]);
  });

  it.each([
    [
      'an expired licence',
      { drivers: [{ ...daughter, licenceValidUntil: siteDay(at(-1)) }] },
      'LOANER_LICENCE_EXPIRED',
    ],
    [
      'a driver without address',
      { drivers: [{ ...daughter, addressStreet: undefined }] },
      'LOANER_DRIVER_DETAILS_REQUIRED',
    ],
    [
      'a trip abroad without countries',
      { drivers: [daughter], abroadAllowed: true },
      'LOANER_ABROAD_COUNTRIES_REQUIRED',
    ],
  ])(
    'refuses the hand-over for %s and saves nothing',
    async (_, body, code) => {
      const response = await handOver(body).expect(400);
      expect(response.body.code).toBe(code);
      await expect(driverRows()).resolves.toEqual([]);
      const { body: booking } = await detail().expect(200);
      expect(booking.status).toBe('RESERVED');
    },
  );

  it('refuses a hand-over without drivers and a licence number', async () => {
    await handOver({}).expect(400);
    await handOver({ drivers: [] }).expect(400);
    await handOver({
      drivers: [{ ...daughter, licenceNumber: '12345678' }],
    }).expect(400);
  });

  it('hides drivers from roles that cannot edit loaner bookings and from other tenants', async () => {
    await handOver({ drivers: [daughter] }).expect(201);

    const { body } = await detail(accounting).expect(200);
    expect(body).not.toHaveProperty('drivers');
    expect(JSON.stringify(body)).not.toContain('Anna Beispiel');
    await handOver({ drivers: [daughter] })
      .set('Authorization', accounting)
      .expect(403);
    await detail(otherAdmin).expect(404);
  });

  it('keeps driver and licence data out of the audit log', async () => {
    await handOver({
      drivers: [daughter],
      abroadAllowed: true,
      abroadCountries: 'Kroatien',
    }).expect(201);
    await returnLoan();

    const logs = await prisma.auditLog.findMany({
      where: { tenant_id: tenantId },
    });
    const text = JSON.stringify(logs);
    for (const value of [
      'Anna Beispiel',
      'Ringstraße',
      daughter.licenceValidUntil,
    ]) {
      expect(text).not.toContain(value);
    }
  });

  it('removes class and validity 30 days after the return, name and address after the retention', async () => {
    await handOver({ drivers: [daughter] }).expect(201);
    await returnLoan();

    await purge(at(29));
    await expect(driverRows()).resolves.toMatchObject([{ licence_class: 'B' }]);
    await purge(at(31));
    await expect(driverRows()).resolves.toMatchObject([
      {
        licence_class: null,
        licence_valid_until: null,
        name: 'Anna Beispiel',
        address_city: 'Wien',
      },
    ]);
    // The longest default retention is 13 months.
    await purge(at(14 * 31));
    await expect(driverRows()).resolves.toMatchObject([
      { name: null, address_street: null, address_city: null },
    ]);
  });

  it.each([
    ['with a position', { newDamages: [{ zone: 'ROOF', note: 'Delle' }] }],
    ['as text', { damageNotesIn: 'Delle Tür links' }],
  ])(
    'keeps the licence data while a damage from the return, noted %s, is open',
    async (_, damage) => {
      await handOver({ drivers: [daughter] }).expect(201);
      await returnLoan(damage);

      await purge(at(31));
      await expect(driverRows()).resolves.toMatchObject([
        { licence_class: 'B', name: 'Anna Beispiel' },
      ]);
    },
  );

  it('removes the licence data when the return only repeats the hand-over text', async () => {
    const text = 'Kratzer Heck';
    await handOver({ drivers: [daughter], damageNotesOut: text }).expect(201);
    await returnLoan({ damageNotesIn: text });

    await purge(at(31));
    await expect(driverRows()).resolves.toMatchObject([
      { licence_class: null },
    ]);
  });
});
