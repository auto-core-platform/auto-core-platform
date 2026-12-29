import { createE2eApp, deleteDocumentBrandRows } from './helpers/e2e-suite.js';
import { installFakeInvoiceArchiveStorage } from './invoice-branding-archive-test-utils.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  LOANER_ALREADY_RETURNED,
  LOANER_BOOKING_OVERLAP,
  LOANER_FLEET_DELETE_BLOCKED,
  LOANER_INVALID_HANDOVER_STATE,
  LOANER_ODOMETER_IN_INVALID,
  LOANER_RETURN_BEFORE_HANDOVER,
  LOANER_FLEET_NOT_BOOKABLE,
  LOANER_VEHICLE_ON_LOAN,
} from '../src/loaner-vehicles/loaner.constants.js';
import { setLoanerNowForTests } from '../src/loaner-vehicles/loaner-clock.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
  seedTestEmployee,
  seedTestTenantMember,
  type TestTenantResult,
} from './tenant-test-utils.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

/** New bookings may not end in the past (AUT-2006): create the Oct-Dec 2026 fixtures at a clock before them. */
const CREATE_CLOCK = new Date('2026-09-30T00:00:00.000Z');

describe('Loaner vehicles (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let authService: AuthService;
  let tenant: TestTenantResult;
  let prisma: PrismaService;
  let authToken: string;
  let advisorToken: string;
  let salesToken: string;
  let mechanicToken: string;
  let mechanicUserId: string;
  let siteId: string;
  let customerId: string;
  let loanerVehicleId: string;
  let otherSiteId: string;
  let adminUserId: string;

  beforeAll(async () => {
    app = await createE2eApp();
    // Issuing an invoice archives it.
    installFakeInvoiceArchiveStorage(app);

    basePrisma = app.get(PrismaService);
    authService = app.get(AuthService);
  });

  beforeEach(async () => {
    setLoanerNowForTests(CREATE_CLOCK);
    tenant = await createTestTenant(basePrisma, 'loaner-vehicles');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    authToken = createTestAuthToken(authService, tenant);
    siteId = await resolveTestMainSiteId(basePrisma, tenant.tenantId);

    const customer = await prisma.customer.create({
      data: {
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
        tenant_id: tenant.tenantId,
        first_name: 'demo',
        last_name: 'customer',
        type: 'PRIVATE',
      },
    });
    customerId = customer.id;

    const loanerVehicleRecord = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2021,
        plate: 'W-LOANER1',
        vin: 'LOANERVIN00000001',
      },
    });

    const fleetResponse = await request(app.getHttpServer())
      .post('/api/workshop/loaner-vehicles')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        vehicleId: loanerVehicleRecord.id,
        displayName: 'Pool Octavia',
      })
      .expect(201);

    loanerVehicleId = fleetResponse.body.id;

    const legalEntity = await prisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
    });
    const otherSite = await prisma.site.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: legalEntity.id,
        code: 'WEST',
        name: 'West site',
        timezone: 'Europe/Vienna',
        slot_minutes: 30,
        holiday_country_iso: 'AT',
        is_active: true,
      },
    });
    otherSiteId = otherSite.id;

    await runWithTenantContext(tenant.tenantId, async () => {
      const adminUser = await basePrisma.user.findFirstOrThrow({
        where: { firebaseUid: tenant.firebaseUid },
        select: { id: true },
      });
      adminUserId = adminUser.id;

      await prisma.siteMembership.create({
        data: {
          tenant_id: tenant.tenantId,
          user_id: adminUserId,
          site_id: otherSiteId,
          is_active: true,
        },
      });

      const advisorUid = `loaner-advisor-${Date.now()}`;
      const advisorUser = await basePrisma.user.create({
        data: {
          firebaseUid: advisorUid,
          email: `loaner-advisor-${Date.now()}@test.local`,
        },
      });
      await seedTestTenantMember(basePrisma, {
        tenantId: tenant.tenantId,
        userId: advisorUser.id,
        role: 'SALES',
      });
      await seedTestEmployee(basePrisma, {
        tenantId: tenant.tenantId,
        name: 'Loaner Advisor',
        role: 'SERVICE_ADVISOR',
        userId: advisorUser.id,
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenant.tenantId,
          user_id: advisorUser.id,
          site_id: siteId,
          is_active: true,
        },
      });
      await basePrisma.user.update({
        where: { id: advisorUser.id },
        data: { active_site_id: siteId },
      });
      advisorToken = authService.createTestToken({
        sub: advisorUid,
        email: advisorUser.email,
        tenantId: tenant.tenantId,
        role: 'SALES',
      });

      const salesUid = `loaner-sales-${Date.now()}`;
      const salesUser = await basePrisma.user.create({
        data: {
          firebaseUid: salesUid,
          email: `loaner-sales-${Date.now()}@test.local`,
        },
      });
      await seedTestTenantMember(basePrisma, {
        tenantId: tenant.tenantId,
        userId: salesUser.id,
        role: 'SALES',
      });
      // SALES without an employee record, but on the same site (AUT-2009).
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenant.tenantId,
          user_id: salesUser.id,
          site_id: siteId,
          is_active: true,
        },
      });
      await basePrisma.user.update({
        where: { id: salesUser.id },
        data: { active_site_id: siteId },
      });
      salesToken = authService.createTestToken({
        sub: salesUid,
        email: salesUser.email,
        tenantId: tenant.tenantId,
        role: 'SALES',
      });

      const mechanicUid = `loaner-mech-${Date.now()}`;
      const mechanicUser = await basePrisma.user.create({
        data: {
          firebaseUid: mechanicUid,
          email: `loaner-mech-${Date.now()}@test.local`,
        },
      });
      mechanicUserId = mechanicUser.id;
      await seedTestTenantMember(basePrisma, {
        tenantId: tenant.tenantId,
        userId: mechanicUser.id,
        role: 'TECH',
      });
      await seedTestEmployee(basePrisma, {
        tenantId: tenant.tenantId,
        name: 'Loaner Mechanic',
        role: 'MECHANIC',
        userId: mechanicUser.id,
      });
      mechanicToken = authService.createTestToken({
        sub: mechanicUid,
        email: mechanicUser.email,
        tenantId: tenant.tenantId,
        role: 'TECH',
      });
    });
  });

  afterEach(async () => {
    setLoanerNowForTests(undefined);
    if (tenant?.tenantId) {
      await deleteDocumentBrandRows(basePrisma, prisma, tenant.tenantId);
      await cleanupTestTenantGraph(basePrisma, tenant.tenantId).catch(
        () => undefined,
      );
    }
  });

  afterAll(async () => {
    await teardownTestApp(app, basePrisma);
  });

  /** A hand-over well before the planned start needs a confirmation (AUT-2019): run the clock to the start. */
  function moveClockToStart(booking: { plannedFrom: string }) {
    setLoanerNowForTests(new Date(booking.plannedFrom));
  }

  function bookingPayload(overrides: Record<string, unknown> = {}) {
    return {
      loanerVehicleId,
      customerId,
      plannedFrom: '2026-10-10T08:00:00.000Z',
      plannedTo: '2026-10-12T18:00:00.000Z',
      ...overrides,
    };
  }

  async function createReservedBooking(
    overrides: Record<string, unknown> = {},
  ) {
    const response = await request(app.getHttpServer())
      .post('/api/workshop/loaner-bookings')
      .set('Authorization', `Bearer ${authToken}`)
      .send(bookingPayload(overrides))
      .expect(201);
    return response.body;
  }

  const post = (path: string, body: unknown, token = authToken) =>
    request(app.getHttpServer())
      .post(`/api/workshop/loaner-bookings/${path}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body as object);

  /** A loan that runs past its end: handed over at the start (AUT-4002), then the clock moves on. */
  async function handOverThenWait(
    booking: { id: string; plannedFrom: string },
    later: string,
    odometerOut: number,
    fuelOut: number,
  ) {
    moveClockToStart(booking);
    await post(`${booking.id}/hand-over`, {
      odometerOut,
      fuelOut,
      driverLicenceChecked: true,
      drivers: [{ isCustomer: true, licenceNoExpiry: true }],
    }).expect(201);
    setLoanerNowForTests(new Date(later));
  }

  it('returns 409 for overlapping concurrent booking creates', async () => {
    const responses = await Promise.all([
      request(app.getHttpServer())
        .post('/api/workshop/loaner-bookings')
        .set('Authorization', `Bearer ${authToken}`)
        .send(bookingPayload()),
      request(app.getHttpServer())
        .post('/api/workshop/loaner-bookings')
        .set('Authorization', `Bearer ${authToken}`)
        .send(bookingPayload()),
    ]);

    const statuses = responses.map((response) => response.status).sort();
    expect(statuses).toEqual([201, 409]);
    const conflict = responses.find((response) => response.status === 409);
    expect(conflict?.body.code ?? conflict?.body.message).toEqual(
      expect.stringMatching(new RegExp(LOANER_BOOKING_OVERLAP)),
    );

    const count = await prisma.loanerBooking.count({
      where: { tenant_id: tenant.tenantId, loaner_vehicle_id: loanerVehicleId },
    });
    expect(count).toBe(1);
  });

  it('rejects a workshop order from another site', async () => {
    const foreignCustomer = await prisma.customer.create({
      data: {
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
        tenant_id: tenant.tenantId,
        first_name: 'demo',
        last_name: 'customer',
        type: 'PRIVATE',
      },
    });
    const foreignVehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: foreignCustomer.id,
        make: 'Ford',
        model: 'Focus',
        year: 2019,
        plate: 'W-OTHER1',
      },
    });
    const foreignOrder = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: otherSiteId,
        customer_id: foreignCustomer.id,
        vehicle_id: foreignVehicle.id,
        order_number: `WO-LOANER-OTHER-${Date.now()}`,
        odometer: 1000,
        fuel_level: 50,
      },
    });

    await request(app.getHttpServer())
      .post('/api/workshop/loaner-bookings')
      .set('Authorization', `Bearer ${authToken}`)
      .send(
        bookingPayload({
          workshopOrderId: foreignOrder.id,
        }),
      )
      .expect(404);
  });

  it('rejects a workshop order from another tenant', async () => {
    const otherTenant = await createTestTenant(basePrisma, 'loaner-order-x');
    const otherPrisma = createTenantAwarePrisma(
      basePrisma,
      otherTenant.tenantId,
    );
    const otherSiteId = await resolveTestMainSiteId(
      basePrisma,
      otherTenant.tenantId,
    );
    const foreignCustomer = await otherPrisma.customer.create({
      data: {
        tenant_id: otherTenant.tenantId,
        first_name: 'demo',
        last_name: 'customer',
        type: 'PRIVATE',
      },
    });
    const foreignVehicle = await otherPrisma.vehicle.create({
      data: {
        tenant_id: otherTenant.tenantId,
        customer_id: foreignCustomer.id,
        make: 'Seat',
        model: 'Leon',
        year: 2020,
        plate: 'X-TENANT',
      },
    });
    const foreignOrder = await otherPrisma.workshopOrder.create({
      data: {
        tenant_id: otherTenant.tenantId,
        site_id: otherSiteId,
        customer_id: foreignCustomer.id,
        vehicle_id: foreignVehicle.id,
        order_number: `WO-FOREIGN-TENANT-${Date.now()}`,
        odometer: 1000,
        fuel_level: 50,
      },
    });

    await request(app.getHttpServer())
      .post('/api/workshop/loaner-bookings')
      .set('Authorization', `Bearer ${authToken}`)
      .send(
        bookingPayload({
          workshopOrderId: foreignOrder.id,
        }),
      )
      .expect(404);

    const created = await createReservedBooking();
    await request(app.getHttpServer())
      .patch(`/api/workshop/loaner-bookings/${created.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ workshopOrderId: foreignOrder.id })
      .expect(404);

    await cleanupTestTenantGraph(basePrisma, otherTenant.tenantId).catch(
      () => undefined,
    );
  });

  it('rejects a customer from another tenant', async () => {
    const otherTenant = await createTestTenant(basePrisma, 'loaner-other');
    const otherPrisma = createTenantAwarePrisma(
      basePrisma,
      otherTenant.tenantId,
    );
    const foreignCustomer = await otherPrisma.customer.create({
      data: {
        tenant_id: otherTenant.tenantId,
        first_name: 'demo',
        last_name: 'customer',
        type: 'PRIVATE',
      },
    });

    await request(app.getHttpServer())
      .post('/api/workshop/loaner-bookings')
      .set('Authorization', `Bearer ${authToken}`)
      .send(
        bookingPayload({
          customerId: foreignCustomer.id,
        }),
      )
      .expect(404);

    await cleanupTestTenantGraph(basePrisma, otherTenant.tenantId).catch(
      () => undefined,
    );
  });

  it('validates return odometer against handover reading', async () => {
    const created = await createReservedBooking();

    moveClockToStart(created);
    await request(app.getHttpServer())
      .post(`/api/workshop/loaner-bookings/${created.id}/hand-over`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        odometerOut: 50000,
        fuelOut: 80,
        driverLicenceChecked: true,
        drivers: [{ isCustomer: true, licenceNoExpiry: true }],
      })
      .expect(201);

    const invalidReturn = await request(app.getHttpServer())
      .post(`/api/workshop/loaner-bookings/${created.id}/return`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        odometerIn: 49999,
        fuelIn: 70,
      })
      .expect(400);

    expect(invalidReturn.body.code ?? invalidReturn.body.message).toEqual(
      expect.stringMatching(new RegExp(LOANER_ODOMETER_IN_INVALID)),
    );

    await request(app.getHttpServer())
      .post(`/api/workshop/loaner-bookings/${created.id}/return`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        odometerIn: 50100,
        fuelIn: 70,
      })
      .expect(201);
  });

  it('carries the return reading to the vehicle record and checks the next handover against it', async () => {
    const first = await createReservedBooking();
    const handOver = (id: string, body: Record<string, unknown>) =>
      request(app.getHttpServer())
        .post(`/api/workshop/loaner-bookings/${id}/hand-over`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          fuelOut: 80,
          driverLicenceChecked: true,
          drivers: [{ isCustomer: true, licenceNoExpiry: true }],
          ...body,
        });
    moveClockToStart(first);
    await handOver(first.id, { odometerOut: 18000 }).expect(201);
    await request(app.getHttpServer())
      .post(`/api/workshop/loaner-bookings/${first.id}/return`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ odometerIn: 18712, fuelIn: 70 })
      .expect(201);

    const fleet = await prisma.loanerVehicle.findFirstOrThrow({
      where: { id: loanerVehicleId },
      select: { vehicle: { select: { mileage: true } } },
    });
    expect(fleet.vehicle.mileage).toBe(18712);

    const last = await request(app.getHttpServer())
      .get(`/api/workshop/loaner-vehicles/${loanerVehicleId}/last-odometer`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(last.body.odometer).toBe(18712);

    const second = await createReservedBooking({
      plannedFrom: '2026-10-25T08:00:00.000Z',
      plannedTo: '2026-10-26T08:00:00.000Z',
    });
    moveClockToStart(second);
    const below = await handOver(second.id, { odometerOut: 1871 }).expect(400);
    expect(below.body.code).toBe('LOANER_ODOMETER_OUT_BELOW_LAST');
    const jump = await handOver(second.id, { odometerOut: 20000 }).expect(409);
    expect(jump.body.code).toBe('LOANER_ODOMETER_JUMP_CONFIRM_REQUIRED');
    await handOver(second.id, {
      odometerOut: 20000,
      confirmOdometerJump: true,
    }).expect(201);
  });

  describe('implausible return and correction of the last return (AUT-3978)', () => {
    const lastReturn = (token = authToken) =>
      request(app.getHttpServer())
        .get(`/api/workshop/loaner-vehicles/${loanerVehicleId}/last-return`)
        .set('Authorization', `Bearer ${token}`);
    const vehicleMileage = async () =>
      (
        await prisma.loanerVehicle.findFirstOrThrow({
          where: { id: loanerVehicleId },
          select: { vehicle: { select: { mileage: true } } },
        })
      ).vehicle.mileage;

    async function handOver(
      odometerOut: number,
      overrides: Record<string, unknown> = {},
    ) {
      const booking = await createReservedBooking(overrides);
      moveClockToStart(booking);
      await post(`${booking.id}/hand-over`, {
        odometerOut,
        fuelOut: 80,
        driverLicenceChecked: true,
        drivers: [{ isCustomer: true, licenceNoExpiry: true }],
      }).expect(201);
      return booking;
    }

    const nextPeriod = {
      plannedFrom: '2026-10-25T08:00:00.000Z',
      plannedTo: '2026-10-26T08:00:00.000Z',
    };

    /** The ticket's typo: 101000 instead of 10100, saved with the confirmation. */
    async function returnWithTypo() {
      const booking = await handOver(10000);
      await post(`${booking.id}/return`, {
        odometerIn: 101000,
        fuelIn: 50,
        confirmOdometerJump: true,
      }).expect(201);
      return booking;
    }

    const correction = {
      odometerIn: 10100,
      fuelIn: 75,
      reason: 'Eine Null zu viel',
    };

    it('asks to confirm an implausible return reading, also per API', async () => {
      const booking = await handOver(10000);
      const rejected = await post(`${booking.id}/return`, {
        odometerIn: 101000,
        fuelIn: 50,
      }).expect(409);
      expect(rejected.body).toMatchObject({
        code: 'LOANER_ODOMETER_IN_CONFIRM_REQUIRED',
      });
      await expect(
        prisma.loanerBooking.findFirstOrThrow({ where: { id: booking.id } }),
      ).resolves.toMatchObject({ status: 'HANDED_OVER', odometer_in: null });
      expect(await vehicleMileage()).not.toBe(101000);
    });

    it('corrects km, fuel and forgotten damage, so record and next hand-over fit again', async () => {
      const booking = await returnWithTypo();
      expect(await vehicleMileage()).toBe(101000);
      const found = await lastReturn().expect(200);
      expect(found.body.booking).toMatchObject({
        id: booking.id,
        odometerIn: 101000,
      });

      const corrected = await post(`${booking.id}/return-correction`, {
        ...correction,
        damageNotesIn: 'Felge zerkratzt',
        newDamages: [{ zone: 'WHEELS', note: 'Felge vorne' }],
      }).expect(201);
      expect(corrected.body).toMatchObject({
        status: 'RETURNED',
        odometerIn: 10100,
        fuelIn: 75,
        damageNotesIn: 'Felge zerkratzt',
      });
      // The old values stay in the history.
      expect(corrected.body.notes).toContain('km 101000 → 10100');
      expect(corrected.body.notes).toContain('Tank 50% → 75%');
      expect(corrected.body.notes).toContain('Eine Null zu viel');
      expect(await vehicleMileage()).toBe(10100);
      await expect(
        prisma.loanerVehicleDamage.count({
          where: { tenant_id: tenant.tenantId, booking_id: booking.id },
        }),
      ).resolves.toBe(1);

      const audit = await prisma.auditLog.findMany({
        where: { tenant_id: tenant.tenantId, entity_id: booking.id },
      });
      expect(JSON.stringify(audit.map((row) => row.before))).toContain(
        '101000',
      );

      const next = await createReservedBooking(nextPeriod);
      moveClockToStart(next);
      await post(`${next.id}/hand-over`, {
        odometerOut: 10150,
        fuelOut: 75,
        driverLicenceChecked: true,
        drivers: [{ isCustomer: true, licenceNoExpiry: true }],
      }).expect(201);
    });

    it('keeps a vehicle reading that did not come from the corrected return', async () => {
      const booking = await returnWithTypo();
      const fleet = await prisma.loanerVehicle.findFirstOrThrow({
        where: { id: loanerVehicleId },
        select: { vehicle_id: true },
      });
      await prisma.vehicle.update({
        where: { id: fleet.vehicle_id },
        data: { mileage: 120000 },
      });
      await post(`${booking.id}/return-correction`, correction).expect(201);
      expect(await vehicleMileage()).toBe(120000);
    });

    it('rejects a missing reason, no change, low and implausible readings', async () => {
      const booking = await returnWithTypo();
      const send = (body: Record<string, unknown>, status: number) =>
        post(`${booking.id}/return-correction`, body).expect(status);
      expect((await send({ ...correction, reason: '  ' }, 400)).body.code).toBe(
        'LOANER_CORRECTION_REASON_REQUIRED',
      );
      expect(
        (await send({ odometerIn: 101000, fuelIn: 50, reason: 'x' }, 400)).body
          .code,
      ).toBe('LOANER_CORRECTION_EMPTY');
      expect(
        (await send({ ...correction, odometerIn: 9999 }, 400)).body.code,
      ).toBe('LOANER_ODOMETER_IN_INVALID');
      expect(
        (await send({ ...correction, odometerIn: 910100 }, 409)).body.code,
      ).toBe('LOANER_ODOMETER_IN_CONFIRM_REQUIRED');
    });

    it('corrects only the last return and never above the following hand-over', async () => {
      const first = await handOver(10000);
      const notReturned = await post(
        `${first.id}/return-correction`,
        correction,
      ).expect(409);
      expect(notReturned.body.code).toBe('LOANER_RETURN_NOT_CORRECTABLE');
      await post(`${first.id}/return`, {
        odometerIn: 10100,
        fuelIn: 50,
      }).expect(201);
      const second = await handOver(10200, nextPeriod);
      const above = await post(`${first.id}/return-correction`, {
        ...correction,
        odometerIn: 10300,
      }).expect(409);
      expect(above.body.code).toBe('LOANER_CORRECTION_ABOVE_NEXT_HANDOVER');
      await post(`${second.id}/return`, {
        odometerIn: 10300,
        fuelIn: 50,
      }).expect(201);
      const older = await post(
        `${first.id}/return-correction`,
        correction,
      ).expect(409);
      expect(older.body.code).toBe('LOANER_RETURN_NOT_CORRECTABLE');
    });

    it('does not change the charged cost of the loan', async () => {
      await prisma.loanerVehicle.update({
        where: { id: loanerVehicleId },
        data: { daily_rate_cents: 3900 },
      });
      // The loan's order is for the customer's own car (AUT-3996: an open order on the loaner blocks it).
      const customerCar = await prisma.vehicle.create({
        data: {
          tenant_id: tenant.tenantId,
          customer_id: customerId,
          make: 'VW',
          model: 'Golf',
          year: 2020,
          plate: 'W-KUNDE1',
          vin: 'CUSTOMERVIN000001',
        },
      });
      const order = await prisma.workshopOrder.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: siteId,
          customer_id: customerId,
          vehicle_id: customerCar.id,
          order_number: `WO-LOANER-FEE-${Date.now()}`,
          odometer: 10000,
          fuel_level: 50,
        },
      });
      const booking = await handOver(10000, { workshopOrderId: order.id });
      await post(`${booking.id}/return`, {
        odometerIn: 10900,
        fuelIn: 50,
      }).expect(201);
      const lines = () =>
        prisma.workshopTaskLineItem.findMany({
          where: {
            tenant_id: tenant.tenantId,
            workshop_task: { workshop_order_id: order.id },
          },
        });
      const charged = await lines();
      expect(charged).toHaveLength(1);
      await post(`${booking.id}/return-correction`, correction).expect(201);
      expect(await lines()).toEqual(charged);
    });

    it('answers an empty last return for a vehicle that never came back', async () => {
      const response = await lastReturn().expect(200);
      expect(response.body).toEqual({ booking: null });
    });

    it('allows the advisor and SALES and answers 403 to the mechanic', async () => {
      const booking = await returnWithTypo();
      await lastReturn(mechanicToken).expect(403);
      await post(
        `${booking.id}/return-correction`,
        correction,
        mechanicToken,
      ).expect(403);
      await lastReturn(advisorToken).expect(200);
      await post(
        `${booking.id}/return-correction`,
        correction,
        advisorToken,
      ).expect(201);
      await post(
        `${booking.id}/return-correction`,
        { ...correction, fuelIn: 100 },
        salesToken,
      ).expect(201);
    });

    it('does not find the booking of another tenant', async () => {
      const booking = await returnWithTypo();
      const other = await createTestTenant(basePrisma, 'loaner-correct-x');
      const otherToken = createTestAuthToken(authService, other);
      await post(
        `${booking.id}/return-correction`,
        correction,
        otherToken,
      ).expect(404);
      await lastReturn(otherToken).expect(404);
      await cleanupTestTenantGraph(basePrisma, other.tenantId).catch(
        () => undefined,
      );
    });
  });

  describe('known damages of the loaner (AUT-2014)', () => {
    const photoDataUrl = `data:image/jpeg;base64,${Buffer.alloc(200_000, 7).toString('base64')}`;

    async function returnWithDamage() {
      const booking = await createReservedBooking();
      moveClockToStart(booking);
      await request(app.getHttpServer())
        .post(`/api/workshop/loaner-bookings/${booking.id}/hand-over`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          odometerOut: 100,
          fuelOut: 80,
          driverLicenceChecked: true,
          drivers: [{ isCustomer: true, licenceNoExpiry: true }],
        })
        .expect(201);
      const returned = await request(app.getHttpServer())
        .post(`/api/workshop/loaner-bookings/${booking.id}/return`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          odometerIn: 150,
          fuelIn: 60,
          newDamages: [
            {
              zone: 'REAR_RIGHT',
              note: 'Kratzer Stoßstange hinten rechts',
              photoDataUrl,
            },
          ],
        })
        .expect(201);
      return { booking, returned };
    }

    it('stores a realistic 200 KB photo with the return and lists it without the photo', async () => {
      const { booking, returned } = await returnWithDamage();
      expect(returned.body.newDamageCount).toBe(1);

      const list = await request(app.getHttpServer())
        .get(`/api/workshop/loaner-vehicles/${loanerVehicleId}/damages`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(list.body.data).toHaveLength(1);
      expect(list.body.data[0]).toMatchObject({
        loanerVehicleId,
        bookingId: booking.id,
        phase: 'RETURN',
        zone: 'REAR_RIGHT',
        note: 'Kratzer Stoßstange hinten rechts',
        hasPhoto: true,
      });
      expect(list.body.data[0]).not.toHaveProperty('photoDataUrl');

      const photo = await request(app.getHttpServer())
        .get(
          `/api/workshop/loaner-vehicles/${loanerVehicleId}/damages/${list.body.data[0].id}/photo`,
        )
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(photo.body.photoDataUrl).toBe(photoDataUrl);

      await expect(
        prisma.loanerVehicleDamage.count({
          where: {
            tenant_id: tenant.tenantId,
            loaner_vehicle_id: loanerVehicleId,
          },
        }),
      ).resolves.toBe(1);
    });

    it('accepts a repair order for the loaner vehicle of the returned booking (damage follow-up)', async () => {
      const { booking } = await returnWithDamage();
      const fleet = await prisma.loanerVehicle.findFirstOrThrow({
        where: { id: loanerVehicleId },
        select: { vehicle_id: true },
      });
      const order = await request(app.getHttpServer())
        .post('/api/workshop/orders')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          vehicleId: fleet.vehicle_id,
          customerId,
          odometer: 150,
          fuelLevel: 60,
          reportedIssue: 'Hinten rechts: Kratzer Stoßstange hinten rechts',
        })
        .expect(201);
      expect(order.body.purpose).toBe('CUSTOMER_REPAIR');
      expect(booking.id).toBeDefined();
    });

    const vehicleRoute = (path: string, body: object, token = authToken) =>
      request(app.getHttpServer())
        .post(`/api/workshop/loaner-vehicles/${loanerVehicleId}/${path}`)
        .set('Authorization', `Bearer ${token}`)
        .send(body);

    const availability = async (from: string, to: string) => {
      const response = await request(app.getHttpServer())
        .get('/api/workshop/loaner-vehicles/availability')
        .query({ from, to })
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      return response.body.data[0] as {
        available: boolean;
        openOrderNumber?: string;
        vehicle: { status: string };
      };
    };

    async function createDamageOrder() {
      const { booking } = await returnWithDamage();
      const fleet = await prisma.loanerVehicle.findFirstOrThrow({
        where: { id: loanerVehicleId },
        select: { vehicle_id: true },
      });
      const order = await request(app.getHttpServer())
        .post('/api/workshop/orders')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          vehicleId: fleet.vehicle_id,
          customerId,
          odometer: 150,
          fuelLevel: 60,
          reportedIssue: 'Kostenträger: Versicherung',
        })
        .expect(201);
      return { booking, order: order.body };
    }

    it('damage order needs a cost bearer, puts the car into the workshop and blocks booking (AUT-3996)', async () => {
      const { booking, order } = await createDamageOrder();
      const link = { bookingId: booking.id, orderId: order.id };

      await vehicleRoute('damage-order', link).expect(400);
      await vehicleRoute(
        'damage-order',
        { ...link, costBearer: 'INSURANCE' },
        mechanicToken,
      ).expect(403);
      const linked = await vehicleRoute('damage-order', {
        ...link,
        costBearer: 'INSURANCE',
      }).expect(201);
      expect(linked.body).toEqual({ updated: 1 });

      await expect(
        prisma.loanerVehicleDamage.findFirstOrThrow({
          where: { loaner_vehicle_id: loanerVehicleId },
          select: { repair_order_id: true, cost_bearer: true },
        }),
      ).resolves.toEqual({
        repair_order_id: order.id,
        cost_bearer: 'INSURANCE',
      });
      const blocked = await availability(
        '2026-11-02T08:00:00.000Z',
        '2026-11-03T18:00:00.000Z',
      );
      expect(blocked).toMatchObject({
        available: false,
        openOrderNumber: order.order_number,
        vehicle: { status: 'MAINTENANCE' },
      });
    });

    it('marks a damage repaired, frees the car and leaves it out of new protocols (AUT-3996)', async () => {
      const { booking, order } = await createDamageOrder();
      await vehicleRoute('damage-order', {
        bookingId: booking.id,
        orderId: order.id,
        costBearer: 'COMPANY',
      }).expect(201);
      const damage = await prisma.loanerVehicleDamage.findFirstOrThrow({
        where: { loaner_vehicle_id: loanerVehicleId },
        select: { id: true },
      });
      const repair = { damageIds: [damage.id], release: true };

      await vehicleRoute('damage-repairs', repair, mechanicToken).expect(403);
      await vehicleRoute('damage-repairs', { damageIds: [] }).expect(400);
      await vehicleRoute('damage-repairs', repair).expect(201);

      const list = await request(app.getHttpServer())
        .get(`/api/workshop/loaner-vehicles/${loanerVehicleId}/damages`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(list.body.data).toEqual([]);
      await expect(
        prisma.loanerVehicle.findFirstOrThrow({
          where: { id: loanerVehicleId },
          select: { status: true },
        }),
      ).resolves.toEqual({ status: 'AVAILABLE' });
      // The protocol of the loan that found the damage still shows it.
      await expect(protocolDamages(booking.id)).resolves.toEqual({
        atHandover: [],
        newAtReturn: ['Kratzer Stoßstange hinten rechts'],
      });
    });

    it('rejects booking and hand-over while an open order occupies the car, names it, and keeps other periods free (AUT-3996)', async () => {
      const reserved = await createReservedBooking();
      const fleet = await prisma.loanerVehicle.findFirstOrThrow({
        where: { id: loanerVehicleId },
        select: { vehicle_id: true },
      });
      const order = await prisma.workshopOrder.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: siteId,
          vehicle_id: fleet.vehicle_id,
          order_number: 'WA-LOANER-1',
          status: 'SCHEDULED',
          scheduled_start_at: new Date('2026-10-11T08:00:00.000Z'),
          scheduled_end_at: new Date('2026-10-11T12:00:00.000Z'),
        },
      });

      await expect(
        availability('2026-10-11T07:00:00.000Z', '2026-10-11T09:00:00.000Z'),
      ).resolves.toMatchObject({
        available: false,
        openOrderNumber: order.order_number,
      });
      await expect(
        availability('2026-11-02T08:00:00.000Z', '2026-11-02T18:00:00.000Z'),
      ).resolves.toMatchObject({ available: true });

      const rejected = await request(app.getHttpServer())
        .post('/api/workshop/loaner-bookings')
        .set('Authorization', `Bearer ${authToken}`)
        .send(
          bookingPayload({
            plannedFrom: '2026-10-11T06:00:00.000Z',
            plannedTo: '2026-10-11T10:00:00.000Z',
          }),
        )
        .expect(409);
      expect(rejected.body.code).toBe('LOANER_VEHICLE_OPEN_ORDER');
      expect(rejected.body.orderNumber).toBe(order.order_number);

      moveClockToStart(reserved);
      const handOver = await post(`${reserved.id}/hand-over`, {
        odometerOut: 100,
        fuelOut: 80,
        driverLicenceChecked: true,
        drivers: [{ isCustomer: true, licenceNoExpiry: true }],
      }).expect(409);
      expect(handOver.body.code).toBe('LOANER_VEHICLE_OPEN_ORDER');
    });

    it('records damage found at hand-over with phase HANDOVER', async () => {
      const booking = await createReservedBooking();
      moveClockToStart(booking);
      await request(app.getHttpServer())
        .post(`/api/workshop/loaner-bookings/${booking.id}/hand-over`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          odometerOut: 100,
          fuelOut: 80,
          driverLicenceChecked: true,
          drivers: [{ isCustomer: true, licenceNoExpiry: true }],
          newDamages: [{ zone: 'ROOF', note: 'Delle Dach' }],
        })
        .expect(201);
      const list = await request(app.getHttpServer())
        .get(`/api/workshop/loaner-vehicles/${loanerVehicleId}/damages`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(list.body.data).toEqual([
        expect.objectContaining({
          phase: 'HANDOVER',
          zone: 'ROOF',
          hasPhoto: false,
        }),
      ]);
    });

    it.each(['advisor', 'sales'] as const)(
      'serves the damage list to %s',
      async (who) => {
        const token = { advisor: advisorToken, sales: salesToken }[who];
        const response = await request(app.getHttpServer())
          .get(`/api/workshop/loaner-vehicles/${loanerVehicleId}/damages`)
          .set('Authorization', `Bearer ${token}`)
          .expect(200);
        expect(response.body.data).toEqual([]);
      },
    );

    it('answers 403 to the mechanic (AUT-2493)', async () => {
      await request(app.getHttpServer())
        .get(`/api/workshop/loaner-vehicles/${loanerVehicleId}/damages`)
        .set('Authorization', `Bearer ${mechanicToken}`)
        .expect(403);
    });

    it('rejects an unauthenticated caller', async () => {
      await request(app.getHttpServer())
        .get(`/api/workshop/loaner-vehicles/${loanerVehicleId}/damages`)
        .expect(401);
    });

    it('returns 404 for the damage list and photo from another site context', async () => {
      await returnWithDamage();
      const list = await request(app.getHttpServer())
        .get(`/api/workshop/loaner-vehicles/${loanerVehicleId}/damages`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      const damageId = list.body.data[0].id as string;
      await runWithTenantContext(tenant.tenantId, async () => {
        await basePrisma.user.update({
          where: { id: adminUserId },
          data: { active_site_id: otherSiteId },
        });
      });
      try {
        await request(app.getHttpServer())
          .get(`/api/workshop/loaner-vehicles/${loanerVehicleId}/damages`)
          .set('Authorization', `Bearer ${authToken}`)
          .expect(404);
        await request(app.getHttpServer())
          .get(
            `/api/workshop/loaner-vehicles/${loanerVehicleId}/damages/${damageId}/photo`,
          )
          .set('Authorization', `Bearer ${authToken}`)
          .expect(404);
      } finally {
        await runWithTenantContext(tenant.tenantId, async () => {
          await basePrisma.user.update({
            where: { id: adminUserId },
            data: { active_site_id: siteId },
          });
        });
      }
    });

    async function handOverAt(
      booking: { id: string; plannedFrom: string },
      note: string,
    ) {
      moveClockToStart(booking);
      await request(app.getHttpServer())
        .post(`/api/workshop/loaner-bookings/${booking.id}/hand-over`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          odometerOut: 150,
          fuelOut: 80,
          driverLicenceChecked: true,
          drivers: [{ isCustomer: true, licenceNoExpiry: true }],
          newDamages: [{ zone: 'FRONT', note }],
        })
        .expect(201);
    }

    async function protocolDamages(bookingId: string) {
      const response = await request(app.getHttpServer())
        .get(`/api/workshop/loaner-bookings/${bookingId}/damages`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      const notes = (rows: Array<{ note: string }>) =>
        rows.map((row) => row.note);
      return {
        atHandover: notes(response.body.atHandover),
        newAtReturn: notes(response.body.newAtReturn),
      };
    }

    it('keeps an old protocol unchanged when a later loan adds damage (AUT-3991)', async () => {
      // First loan: damage found at hand-over and another one at return.
      const { booking: first } = await returnWithDamage();
      const second = await createReservedBooking({
        plannedFrom: '2026-11-02T08:00:00.000Z',
        plannedTo: '2026-11-03T18:00:00.000Z',
      });
      await handOverAt(second, 'Steinschlag Haube');

      await expect(protocolDamages(second.id)).resolves.toEqual({
        atHandover: ['Kratzer Stoßstange hinten rechts', 'Steinschlag Haube'],
        newAtReturn: [],
      });
      await expect(protocolDamages(first.id)).resolves.toEqual({
        atHandover: [],
        newAtReturn: ['Kratzer Stoßstange hinten rechts'],
      });
    });

    it('shows all known damages before the hand-over (AUT-3991)', async () => {
      await returnWithDamage();
      const next = await createReservedBooking({
        plannedFrom: '2026-11-02T08:00:00.000Z',
        plannedTo: '2026-11-03T18:00:00.000Z',
      });
      await expect(protocolDamages(next.id)).resolves.toEqual({
        atHandover: ['Kratzer Stoßstange hinten rechts'],
        newAtReturn: [],
      });
    });

    it('answers 403 to the mechanic and 404 from another site for protocol damages (AUT-3991)', async () => {
      const booking = await createReservedBooking();
      const url = `/api/workshop/loaner-bookings/${booking.id}/damages`;
      await request(app.getHttpServer())
        .get(url)
        .set('Authorization', `Bearer ${mechanicToken}`)
        .expect(403);
      const switchSite = (activeSiteId: string) =>
        runWithTenantContext(tenant.tenantId, () =>
          basePrisma.user.update({
            where: { id: adminUserId },
            data: { active_site_id: activeSiteId },
          }),
        );
      await switchSite(otherSiteId);
      try {
        await request(app.getHttpServer())
          .get(url)
          .set('Authorization', `Bearer ${authToken}`)
          .expect(404);
      } finally {
        await switchSite(siteId);
      }
    });

    it('rejects a damage list over the per-protocol maximum', async () => {
      const booking = await createReservedBooking();
      moveClockToStart(booking);
      await request(app.getHttpServer())
        .post(`/api/workshop/loaner-bookings/${booking.id}/hand-over`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          odometerOut: 100,
          fuelOut: 80,
          driverLicenceChecked: true,
          drivers: [{ isCustomer: true, licenceNoExpiry: true }],
          newDamages: Array.from({ length: 5 }, () => ({
            zone: 'ROOF',
            note: 'Delle',
          })),
        })
        .expect(400);
    });
  });

  it.each([
    ['advisor', 200],
    ['sales', 200],
    ['mechanic', 403],
  ] as const)(
    'sets the preparation flag on a fleet vehicle as %s with status %i (AUT-2018)',
    async (who, status) => {
      const token = {
        advisor: advisorToken,
        sales: salesToken,
        mechanic: mechanicToken,
      }[who];

      await request(app.getHttpServer())
        .patch(`/api/workshop/loaner-vehicles/${loanerVehicleId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ prepareAfterReturn: true })
        .expect(status);

      try {
        const vehicle = await prisma.loanerVehicle.findFirstOrThrow({
          where: { tenant_id: tenant.tenantId, id: loanerVehicleId },
        });
        expect(vehicle.prepare_after_return).toBe(status === 200);
      } finally {
        await prisma.loanerVehicle.updateMany({
          where: { tenant_id: tenant.tenantId, id: loanerVehicleId },
          data: { prepare_after_return: false },
        });
      }
    },
  );

  it('allows SALES write with and without an advisor employee and blocks MECHANIC', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/workshop/loaner-bookings')
      .set('Authorization', `Bearer ${advisorToken}`)
      .send(bookingPayload())
      .expect(201);

    // SALES without an employee record (AUT-2009): same result as /me/permissions promises.
    await request(app.getHttpServer())
      .post('/api/workshop/loaner-bookings')
      .set('Authorization', `Bearer ${salesToken}`)
      .send(
        bookingPayload({
          plannedFrom: '2026-10-20T08:00:00.000Z',
          plannedTo: '2026-10-21T08:00:00.000Z',
        }),
      )
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/workshop/loaner-bookings/${created.body.id}/cancel`)
      .set('Authorization', `Bearer ${mechanicToken}`)
      .expect(403);

    for (const token of [advisorToken, salesToken]) {
      await request(app.getHttpServer())
        .get(
          `/api/workshop/loaner-bookings/${created.body.id}/return-cost-preview`,
        )
        .set('Authorization', `Bearer ${token}`)
        .expect(200)
        .expect((res) => {
          expect(res.body).toMatchObject({
            actualDays: expect.any(Number),
            suggestedCents: expect.any(Number),
            splitInvoicingEnabled: false,
          });
        });
    }

    await request(app.getHttpServer())
      .get(
        `/api/workshop/loaner-bookings/${created.body.id}/return-cost-preview`,
      )
      .set('Authorization', `Bearer ${mechanicToken}`)
      .expect(403);

    await request(app.getHttpServer())
      .post(`/api/workshop/loaner-bookings/${created.body.id}/cancel`)
      .set('Authorization', `Bearer ${salesToken}`)
      .expect(201);
  });

  it.each([
    ['advisor', 201],
    ['sales', 201],
    ['mechanic', 403],
  ] as const)(
    'adds a house vehicle to the fleet as %s with status %i (AUT-2007)',
    async (who, status) => {
      const houseVehicle = await prisma.vehicle.create({
        data: {
          tenant_id: tenant.tenantId,
          make: 'Seat',
          model: 'Arona',
          year: 2023,
          plate: `W-HAUS-${who}`,
        },
      });
      const token = {
        advisor: advisorToken,
        sales: salesToken,
        mechanic: mechanicToken,
      }[who];

      await request(app.getHttpServer())
        .post('/api/workshop/loaner-vehicles')
        .set('Authorization', `Bearer ${token}`)
        .send({ vehicleId: houseVehicle.id, displayName: 'Haus Arona' })
        .expect(status);

      await expect(
        prisma.loanerVehicle.count({
          where: { tenant_id: tenant.tenantId, vehicle_id: houseVehicle.id },
        }),
      ).resolves.toBe(status === 201 ? 1 : 0);
    },
  );

  it('rejects a new booking that ends in the past and accepts a start in the past (AUT-2006)', async () => {
    setLoanerNowForTests(new Date('2026-10-15T12:00:00.000Z'));
    const rejected = await request(app.getHttpServer())
      .post('/api/workshop/loaner-bookings')
      .set('Authorization', `Bearer ${authToken}`)
      .send(
        bookingPayload({
          plannedFrom: '2026-10-01T08:00:00.000Z',
          plannedTo: '2026-10-02T16:00:00.000Z',
        }),
      )
      .expect(400);
    expect(rejected.body.code).toBe('LOANER_PERIOD_END_IN_PAST');

    await request(app.getHttpServer())
      .post('/api/workshop/loaner-bookings')
      .set('Authorization', `Bearer ${authToken}`)
      .send(
        bookingPayload({
          plannedFrom: '2026-10-15T10:00:00.000Z',
          plannedTo: '2026-10-16T16:00:00.000Z',
        }),
      )
      .expect(201);
  });

  describe('due dates of the loaner (AUT-3997)', () => {
    async function recordSticker(year: number, month: number) {
      const fleet = await prisma.loanerVehicle.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId, id: loanerVehicleId },
      });
      await prisma.vehicleInspectionRecord.create({
        data: {
          tenant_id: tenant.tenantId,
          vehicle_id: fleet.vehicle_id,
          inspection_type: 'PICKERL_57A',
          inspected_on: new Date(Date.UTC(year - 1, month - 1, 15)),
          plaketten_valid_until_year: year,
          plaketten_valid_until_month: month,
        },
      });
    }

    const handOver = (bookingId: string) =>
      post(`${bookingId}/hand-over`, {
        odometerOut: 1000,
        fuelOut: 50,
        driverLicenceChecked: true,
        drivers: [{ isCustomer: true, licenceNoExpiry: true }],
      });

    const fleetRow = async () => {
      const response = await request(app.getHttpServer())
        .get('/api/workshop/loaner-vehicles')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      return response.body.data[0];
    };

    it('books a car with a Pickerl of 01/2024 but refuses the hand-over', async () => {
      await recordSticker(2024, 1);
      expect((await fleetRow()).pickerl).toEqual({
        dueMonth: '2024-01',
        latestValidUntil: '2024-05-31',
      });

      const created = await createReservedBooking();
      moveClockToStart(created);
      const detail = await request(app.getHttpServer())
        .get(`/api/workshop/loaner-bookings/${created.id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(detail.body.loanerVehicle.pickerl.dueMonth).toBe('2024-01');

      const refused = await handOver(created.id).expect(409);
      expect(refused.body.code).toBe('LOANER_PICKERL_EXPIRED');
      await expect(
        prisma.loanerBooking.findFirstOrThrow({
          where: { tenant_id: tenant.tenantId, id: created.id },
        }),
      ).resolves.toMatchObject({ status: 'RESERVED', handed_over_at: null });
    });

    it('hands over an expired Pickerl inside the tolerance period', async () => {
      await recordSticker(2026, 8);
      const created = await createReservedBooking();
      moveClockToStart(created);
      await handOver(created.id).expect(201);
    });

    it('shows no due date without any inspection data', async () => {
      expect(await fleetRow()).toMatchObject({
        pickerl: null,
        insuranceValidUntil: null,
      });
    });

    it('saves, clears and validates the insurance end date', async () => {
      const patch = (insuranceValidUntil: string | null) =>
        request(app.getHttpServer())
          .patch(`/api/workshop/loaner-vehicles/${loanerVehicleId}`)
          .set('Authorization', `Bearer ${authToken}`)
          .send({ insuranceValidUntil });

      await patch('2026-12-31').expect(200);
      expect((await fleetRow()).insuranceValidUntil).toBe('2026-12-31');
      await patch('2026-02-30').expect(400);
      await patch(null).expect(200);
      expect((await fleetRow()).insuranceValidUntil).toBeNull();
    });
  });

  it('rejects return before handover', async () => {
    const created = await createReservedBooking();
    const response = await request(app.getHttpServer())
      .post(`/api/workshop/loaner-bookings/${created.id}/return`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ odometerIn: 1000, fuelIn: 50 })
      .expect(400);

    expect(response.body.code ?? response.body.message).toEqual(
      expect.stringMatching(new RegExp(LOANER_RETURN_BEFORE_HANDOVER)),
    );
  });

  it('rejects double return', async () => {
    const created = await createReservedBooking();
    moveClockToStart(created);
    await request(app.getHttpServer())
      .post(`/api/workshop/loaner-bookings/${created.id}/hand-over`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        odometerOut: 1000,
        fuelOut: 50,
        driverLicenceChecked: true,
        drivers: [{ isCustomer: true, licenceNoExpiry: true }],
      })
      .expect(201);

    await request(app.getHttpServer())
      .post(`/api/workshop/loaner-bookings/${created.id}/return`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ odometerIn: 1100, fuelIn: 40 })
      .expect(201);

    const secondReturn = await request(app.getHttpServer())
      .post(`/api/workshop/loaner-bookings/${created.id}/return`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ odometerIn: 1200, fuelIn: 30 })
      .expect(400);

    expect(secondReturn.body.code ?? secondReturn.body.message).toEqual(
      expect.stringMatching(new RegExp(LOANER_ALREADY_RETURNED)),
    );
  });

  it('handles parallel double return with a single success', async () => {
    const created = await createReservedBooking();
    moveClockToStart(created);
    await request(app.getHttpServer())
      .post(`/api/workshop/loaner-bookings/${created.id}/hand-over`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        odometerOut: 2000,
        fuelOut: 60,
        driverLicenceChecked: true,
        drivers: [{ isCustomer: true, licenceNoExpiry: true }],
      })
      .expect(201);

    const [first, second] = await Promise.all([
      request(app.getHttpServer())
        .post(`/api/workshop/loaner-bookings/${created.id}/return`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ odometerIn: 2100, fuelIn: 50 }),
      request(app.getHttpServer())
        .post(`/api/workshop/loaner-bookings/${created.id}/return`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ odometerIn: 2100, fuelIn: 50 }),
    ]);

    const statuses = [first.status, second.status].sort();
    expect(statuses).toEqual([201, 400]);
    const failed = first.status === 400 ? first : second;
    expect(failed.body.code ?? failed.body.message).toEqual(
      expect.stringMatching(new RegExp(LOANER_ALREADY_RETURNED)),
    );
  });

  it('rejects fleet create with a vehicle from another tenant', async () => {
    const otherTenant = await createTestTenant(basePrisma, 'loaner-fleet-x');
    const otherPrisma = createTenantAwarePrisma(
      basePrisma,
      otherTenant.tenantId,
    );
    const foreignVehicle = await otherPrisma.vehicle.create({
      data: {
        tenant_id: otherTenant.tenantId,
        make: 'Audi',
        model: 'A3',
        year: 2020,
        plate: 'X-FOREIGN',
      },
    });

    await request(app.getHttpServer())
      .post('/api/workshop/loaner-vehicles')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        vehicleId: foreignVehicle.id,
        displayName: 'Foreign fleet',
      })
      .expect(404);

    await cleanupTestTenantGraph(basePrisma, otherTenant.tenantId).catch(
      () => undefined,
    );
  });

  it('rejects fleet create for a customer-held vehicle and names the holder (AUT-2007)', async () => {
    const customerVehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: customerId,
        make: 'VW',
        model: 'Golf',
        year: 2019,
        plate: 'W-12345AB',
      },
    });

    const response = await request(app.getHttpServer())
      .post('/api/workshop/loaner-vehicles')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ vehicleId: customerVehicle.id, displayName: 'Kunden-Golf' })
      .expect(400);

    expect(response.body.code).toBe('LOANER_VEHICLE_CUSTOMER_OWNED');
    expect(response.body.ownerName).toBe('demo customer');
    await expect(
      prisma.loanerVehicle.count({
        where: { tenant_id: tenant.tenantId, vehicle_id: customerVehicle.id },
      }),
    ).resolves.toBe(0);
  });

  it('accepts a house vehicle without customer holder into the fleet (AUT-2007)', async () => {
    const houseVehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        make: 'Seat',
        model: 'Ibiza',
        year: 2023,
        plate: 'W-HAUS 1',
      },
    });

    const response = await request(app.getHttpServer())
      .post('/api/workshop/loaner-vehicles')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ vehicleId: houseVehicle.id, displayName: 'Haus Ibiza' })
      .expect(201);

    expect(response.body.status).toBe('AVAILABLE');
  });

  it('answers a duplicate fleet vehicle with LOANER_VEHICLE_ALREADY_IN_FLEET, never PRISMA_P2002 (AUT-2518)', async () => {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        make: 'Skoda',
        model: 'Fabia',
        year: 2023,
        plate: 'W-DUP 1',
      },
    });
    const otherVehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        make: 'Skoda',
        model: 'Scala',
        year: 2023,
        plate: 'W-DUP 2',
      },
    });
    const post = (vehicleId: string, displayName: string) =>
      request(app.getHttpServer())
        .post('/api/workshop/loaner-vehicles')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ vehicleId, displayName });

    await post(vehicle.id, 'Haus Fabia').expect(201);

    const duplicate = await post(vehicle.id, 'Haus Fabia 2').expect(409);
    expect(duplicate.body.code).toBe('LOANER_VEHICLE_ALREADY_IN_FLEET');
    expect(duplicate.body.displayName).toBe('Haus Fabia');
    expect(JSON.stringify(duplicate.body)).not.toContain('PRISMA_P2002');
    expect(JSON.stringify(duplicate.body)).not.toContain(
      'A record with this value already exists',
    );

    await post(otherVehicle.id, 'Haus Scala').expect(201);
  });

  it('returns 404 when fetching a booking from another site context', async () => {
    const created = await createReservedBooking();
    await runWithTenantContext(tenant.tenantId, async () => {
      await basePrisma.user.update({
        where: { id: adminUserId },
        data: { active_site_id: otherSiteId },
      });
    });

    await request(app.getHttpServer())
      .get(`/api/workshop/loaner-bookings/${created.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(404);

    await runWithTenantContext(tenant.tenantId, async () => {
      await basePrisma.user.update({
        where: { id: adminUserId },
        data: { active_site_id: siteId },
      });
    });
  });

  describe('real time of handover and return (AUT-4628)', () => {
    const HANDOUT = '2026-10-09T08:00:00.000Z';
    /** Friday 18:00 in Vienna; the adviser types it on Monday 08:00. */
    const FRIDAY = '2026-10-09T16:00:00.000Z';
    const SATURDAY = '2026-10-10T08:00:00.000Z';
    const SUNDAY = '2026-10-11T10:00:00.000Z';
    const MONDAY = new Date('2026-10-12T06:00:00.000Z');
    const period = { plannedFrom: HANDOUT, plannedTo: FRIDAY };
    const back = { odometerIn: 1200, fuelIn: 50 };

    const stored = (id: string) =>
      prisma.loanerBooking.findFirstOrThrow({ where: { id } });
    const driversAt = async (at: string) => {
      const response = await request(app.getHttpServer())
        .get('/api/workshop/loaner-bookings')
        .query({
          loanerVehicleId,
          from: at,
          to: at,
          status: 'HANDED_OVER,RETURNED',
        })
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      return response.body.data.map((row: { id: string }) => row.id);
    };

    async function lend(overrides: Record<string, unknown> = period) {
      const booking = await createReservedBooking(overrides);
      moveClockToStart(booking);
      await post(`${booking.id}/hand-over`, {
        odometerOut: 1000,
        fuelOut: 80,
        driverLicenceChecked: true,
        drivers: [{ isCustomer: true, licenceNoExpiry: true }],
      }).expect(201);
      return booking;
    }

    const setRate = () =>
      prisma.loanerVehicle.update({
        where: { id: loanerVehicleId },
        data: { daily_rate_cents: 3900 },
      });

    it('takes a return of Friday typed on Monday: price until Friday, no driver on Sunday, entry kept', async () => {
      await setRate();
      const booking = await lend();
      setLoanerNowForTests(MONDAY);

      const preview = await request(app.getHttpServer())
        .get(`/api/workshop/loaner-bookings/${booking.id}/return-cost-preview`)
        .query({ returnedAt: FRIDAY })
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(preview.body).toMatchObject({
        actualDays: 1,
        suggestedCents: 3900,
      });

      const missing = await post(`${booking.id}/return`, {
        ...back,
        returnedAt: FRIDAY,
      }).expect(400);
      expect(missing.body.code).toBe('LOANER_TIME_REASON_REQUIRED');

      await post(`${booking.id}/return`, {
        ...back,
        returnedAt: FRIDAY,
        timeReason: 'KEY_BOX',
      }).expect(201);

      expect(await stored(booking.id)).toMatchObject({
        returned_at: new Date(FRIDAY),
        return_entered_at: MONDAY,
        return_entered_by_user_id: adminUserId,
        return_time_reason: 'KEY_BOX',
        fee_quantity_days: 1,
      });
      expect(await driversAt(FRIDAY)).toEqual([booking.id]);
      expect(await driversAt(SUNDAY)).toEqual([]);
    });

    it('refuses a return before the handover and a time in the future', async () => {
      const booking = await lend();
      setLoanerNowForTests(MONDAY);

      const early = await post(`${booking.id}/return`, {
        ...back,
        returnedAt: '2026-10-09T07:00:00.000Z',
        timeReason: 'OTHER',
      }).expect(400);
      expect(early.body.code).toBe('LOANER_RETURN_TIME_BEFORE_HANDOVER');

      const future = await post(`${booking.id}/return`, {
        ...back,
        returnedAt: '2026-10-12T07:00:00.000Z',
      }).expect(400);
      expect(future.body.code).toBe('LOANER_TIME_IN_FUTURE');
      expect((await stored(booking.id)).status).toBe('HANDED_OVER');
    });

    it('keeps the loans of one car apart: the next one started on Saturday', async () => {
      const first = await lend();
      setLoanerNowForTests(new Date(SATURDAY));
      await post(`${first.id}/return`, back).expect(201);
      const next = await createReservedBooking({
        plannedFrom: SATURDAY,
        plannedTo: '2026-10-14T16:00:00.000Z',
      });
      setLoanerNowForTests(MONDAY);

      const handOut = {
        odometerOut: 1200,
        fuelOut: 50,
        driverLicenceChecked: true,
        drivers: [{ isCustomer: true, licenceNoExpiry: true }],
        timeReason: 'FORGOTTEN',
      };
      const tooEarly = await post(`${next.id}/hand-over`, {
        ...handOut,
        handedOverAt: FRIDAY,
      }).expect(409);
      expect(tooEarly.body.code).toBe('LOANER_TIME_OVERLAP');
      await post(`${next.id}/hand-over`, {
        ...handOut,
        handedOverAt: SATURDAY,
      }).expect(201);
      expect(await stored(next.id)).toMatchObject({
        handed_over_at: new Date(SATURDAY),
        handover_entered_at: MONDAY,
        handover_time_reason: 'FORGOTTEN',
      });

      const times = { ...back, reason: 'Schlüsselbox' };
      const sunday = await post(`${first.id}/return-correction`, {
        ...times,
        returnedAt: SUNDAY,
      }).expect(409);
      expect(sunday.body.code).toBe('LOANER_TIME_OVERLAP');
      await post(`${first.id}/return-correction`, {
        ...times,
        returnedAt: FRIDAY,
      }).expect(201);
      expect((await stored(first.id)).returned_at).toEqual(new Date(FRIDAY));
    });

    it('recalculates an open cost when the return time is corrected', async () => {
      await setRate();
      const booking = await lend();
      setLoanerNowForTests(MONDAY);
      await post(`${booking.id}/return`, back).expect(201);
      expect((await stored(booking.id)).fee_quantity_days).toBe(3);

      const response = await post(`${booking.id}/return-correction`, {
        ...back,
        returnedAt: FRIDAY,
        reason: 'Schlüsselbox',
      }).expect(201);

      expect(response.body.feeCorrection).toEqual({
        outcome: 'UPDATED',
        oldDays: 3,
        newDays: 1,
        oldCents: 11700,
        newCents: 3900,
      });
      expect((await stored(booking.id)).fee_quantity_days).toBe(1);
    });

    it('shows the difference and leaves the invoice unchanged when already billed', async () => {
      await setRate();
      const booking = await lend();
      setLoanerNowForTests(MONDAY);
      await post(`${booking.id}/return`, back).expect(201);
      const invoice = await request(app.getHttpServer())
        .post(`/api/workshop/loaner-fees/${booking.id}/invoice`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(201);
      const items = () =>
        prisma.invoice.findFirstOrThrow({
          where: { id: invoice.body.invoiceId },
          include: { sales_order: { include: { items: true } } },
        });
      const billed = await items();

      const response = await post(`${booking.id}/return-correction`, {
        ...back,
        returnedAt: FRIDAY,
        reason: 'Schlüsselbox',
      }).expect(201);

      expect(response.body.feeCorrection).toMatchObject({
        outcome: 'BILLED',
        oldCents: 11700,
        newCents: 3900,
      });
      expect(await items()).toEqual(billed);
      expect((await stored(booking.id)).fee_quantity_days).toBe(3);
    });

    /** A 3-day loan whose cost sits as a line on a finished workshop order of the customer. */
    async function returnOntoOrder(
      beforeReturn: (orderId: string) => Promise<void> = async () => {},
    ) {
      await setRate();
      await seedReadySellerAndAccountingProfile(basePrisma, tenant.tenantId);
      const payer = await seedInvoiceReadyCustomer(basePrisma, tenant.tenantId);
      const car = await prisma.vehicle.create({
        data: {
          tenant_id: tenant.tenantId,
          vin: 'LOANERVIN00004628',
          make: 'VW',
          model: 'Golf',
          year: 2022,
          customer_id: payer.id,
        },
      });
      const asAdmin = (method: 'post' | 'patch', path: string) =>
        request(app.getHttpServer())
          [method](`/api/${path}`)
          .set('Authorization', `Bearer ${authToken}`);
      const order = await asAdmin('post', 'workshop/orders')
        .send({
          customerId: payer.id,
          vehicleId: car.id,
          odometer: 1000,
          fuelLevel: 50,
        })
        .expect(201);
      const orderId = order.body.id as string;
      const booking = await lend({
        ...period,
        customerId: payer.id,
        workshopOrderId: orderId,
      });
      setLoanerNowForTests(MONDAY);
      await beforeReturn(orderId);
      await post(`${booking.id}/return`, back).expect(201);
      const line = () =>
        prisma.workshopTaskLineItem.findFirstOrThrow({
          where: {
            tenant_id: tenant.tenantId,
            workshop_task: { workshop_order_id: orderId },
          },
        });
      const correctToFriday = () =>
        post(`${booking.id}/return-correction`, {
          ...back,
          returnedAt: FRIDAY,
          reason: 'Schlüsselbox',
        }).expect(201);
      return { orderId, asAdmin, line, correctToFriday };
    }

    it('recalculates the loaner line of an order that is not billed yet', async () => {
      const { line, correctToFriday } = await returnOntoOrder();
      expect(Number((await line()).quantity)).toBe(3);

      const response = await correctToFriday();

      expect(response.body.feeCorrection).toMatchObject({ outcome: 'UPDATED' });
      expect(Number((await line()).quantity)).toBe(1);
    });

    it('keeps an invoiced loaner line after supplementary billing was started', async () => {
      const { orderId, asAdmin, line, correctToFriday } =
        await returnOntoOrder();
      const billed = await line();
      await asAdmin(
        'patch',
        `workshop/orders/${orderId}/tasks/${billed.workshop_task_id}`,
      )
        .send({ status: 'DONE' })
        .expect(200);
      const draft = await asAdmin(
        'post',
        `workshop/orders/${orderId}/create-invoice`,
      ).expect(201);
      await asAdmin('patch', `invoices/${draft.body.id}/issue`).expect(200);
      await asAdmin(
        'post',
        `workshop/orders/${orderId}/supplementary-billing`,
      ).expect(200);

      const response = await correctToFriday();

      expect(response.body.feeCorrection).toMatchObject({
        outcome: 'BILLED',
        oldCents: 11700,
        newCents: 3900,
      });
      expect(Number((await line()).quantity)).toBe(3);
    });

    /** What an order screen holds from the moment it was opened; saving it sends the list it knows. */
    async function openOrderScreen(orderId: string) {
      const task = await prisma.workshopTask.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId, workshop_order_id: orderId },
        include: { line_items: true },
      });
      const save = () =>
        request(app.getHttpServer())
          .patch(`/api/workshop/orders/${orderId}/tasks/${task.id}/line-items`)
          .set('Authorization', `Bearer ${authToken}`)
          .send({
            expectedLineItemsVersion: task.line_items_version,
            items: task.line_items.map((item) => ({
              id: item.id,
              type: item.type,
              itemNo: item.item_no,
              description: item.description,
              qty: Number(item.quantity),
              unitPrice: Number(item.unit_price),
            })),
          });
      return { task, save };
    }

    it('answers an order screen opened before the return with a conflict and keeps the fee (AUT-4693)', async () => {
      let screen: Awaited<ReturnType<typeof openOrderScreen>> | undefined;
      const { line } = await returnOntoOrder(async (orderId) => {
        await prisma.workshopTask.create({
          data: {
            tenant_id: tenant.tenantId,
            workshop_order_id: orderId,
            title: 'Service',
          },
        });
        screen = await openOrderScreen(orderId);
      });
      // The fee went to the task the screen shows.
      expect((await line()).workshop_task_id).toBe(screen!.task.id);

      const response = await screen!.save().expect(409);

      expect(response.body.code).toBe('WORKSHOP_LINE_ITEMS_VERSION_CONFLICT');
      expect(Number((await line()).quantity)).toBe(3);
    });

    it('answers an order screen opened before the time correction with a conflict (AUT-4693)', async () => {
      const { orderId, line, correctToFriday } = await returnOntoOrder();
      const screen = await openOrderScreen(orderId);
      await correctToFriday();

      const response = await screen.save().expect(409);

      expect(response.body.code).toBe('WORKSHOP_LINE_ITEMS_VERSION_CONFLICT');
      expect(Number((await line()).quantity)).toBe(1);
    });

    it('answers 403 to the mechanic for a backdated return and a time correction', async () => {
      const booking = await lend();
      setLoanerNowForTests(MONDAY);
      await post(
        `${booking.id}/return`,
        { ...back, returnedAt: FRIDAY, timeReason: 'KEY_BOX' },
        mechanicToken,
      ).expect(403);
      await post(
        `${booking.id}/return-correction`,
        { ...back, returnedAt: FRIDAY, reason: 'x' },
        mechanicToken,
      ).expect(403);
    });
  });

  describe('who had the car at a given time (AUT-3984)', () => {
    function queryAt(at: string, token = authToken) {
      return request(app.getHttpServer())
        .get('/api/workshop/loaner-bookings')
        .query({
          loanerVehicleId,
          from: at,
          to: at,
          status: 'HANDED_OVER,RETURNED',
        })
        .set('Authorization', `Bearer ${token}`);
    }

    async function idsAt(at: string) {
      const response = await queryAt(at).expect(200);
      return response.body.data.map((row: { id: string }) => row.id);
    }

    async function handOver(booking: { id: string; plannedFrom: string }) {
      moveClockToStart(booking);
      await request(app.getHttpServer())
        .post(`/api/workshop/loaner-bookings/${booking.id}/hand-over`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          odometerOut: 1000,
          fuelOut: 50,
          driverLicenceChecked: true,
          drivers: [{ isCustomer: true, licenceNoExpiry: true }],
        })
        .expect(201);
    }

    it('finds a late return on every day it was out, by real hand-over and return', async () => {
      const booking = await createReservedBooking();
      await handOver(booking);
      setLoanerNowForTests(new Date('2026-10-20T09:00:00.000Z'));
      await request(app.getHttpServer())
        .post(`/api/workshop/loaner-bookings/${booking.id}/return`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ odometerIn: 1500, fuelIn: 50 })
        .expect(201);

      for (let day = 13; day <= 19; day += 1) {
        expect(await idsAt(`2026-10-${day}T14:00:00.000Z`)).toEqual([
          booking.id,
        ]);
      }
      expect(await idsAt('2026-10-10T07:59:00.000Z')).toEqual([]);
      expect(await idsAt('2026-10-20T09:01:00.000Z')).toEqual([]);
    });

    it('counts an open loan until now and ignores a booking that was never handed over', async () => {
      const booking = await createReservedBooking();
      expect(await idsAt('2026-10-11T14:00:00.000Z')).toEqual([]);
      await handOver(booking);
      setLoanerNowForTests(new Date('2026-10-18T12:00:00.000Z'));

      expect(await idsAt('2026-10-17T14:00:00.000Z')).toEqual([booking.id]);
      expect(await idsAt('2026-10-18T12:01:00.000Z')).toEqual([]);
    });

    it('stays within the active site and answers 403 to the mechanic', async () => {
      const booking = await createReservedBooking();
      await handOver(booking);
      const at = '2026-10-10T08:00:00.000Z';

      await queryAt(at, mechanicToken).expect(403);

      await runWithTenantContext(tenant.tenantId, async () => {
        await basePrisma.user.update({
          where: { id: adminUserId },
          data: { active_site_id: otherSiteId },
        });
      });
      expect(await idsAt(at)).toEqual([]);
    });
  });

  it('lists overdue bookings using injected clock via asOf', async () => {
    const overdueBooking = await createReservedBooking({
      plannedFrom: '2026-10-01T08:00:00.000Z',
      plannedTo: '2026-10-05T18:00:00.000Z',
    });
    const notYetDue = await createReservedBooking({
      plannedFrom: '2026-11-01T08:00:00.000Z',
      plannedTo: '2026-11-10T18:00:00.000Z',
    });

    const boundaryBooking = await createReservedBooking({
      plannedFrom: '2026-10-14T08:00:00.000Z',
      plannedTo: '2026-10-15T12:00:00.000Z',
    });
    await handOverThenWait(
      overdueBooking,
      '2026-10-15T12:00:00.000Z',
      1000,
      50,
    );

    const overdue = await request(app.getHttpServer())
      .get('/api/workshop/loaner-bookings/overdue')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const overdueIds = overdue.body.data.map((row: { id: string }) => row.id);
    expect(overdueIds).toContain(overdueBooking.id);
    expect(overdueIds).not.toContain(notYetDue.id);
    expect(overdueIds).not.toContain(boundaryBooking.id);
    expect(overdue.body.asOf).toBe('2026-10-15T12:00:00.000Z');
  });

  it('keeps unpicked reservations out of overdue and lists them as not picked up until no-show frees the car', async () => {
    const unpicked = await createReservedBooking({
      plannedFrom: '2026-10-01T08:00:00.000Z',
      plannedTo: '2026-10-02T16:00:00.000Z',
    });
    setLoanerNowForTests(new Date('2026-10-15T12:00:00.000Z'));
    const ids = (body: { data: Array<{ id: string }> }) =>
      body.data.map((row) => row.id);

    const overdue = await request(app.getHttpServer())
      .get('/api/workshop/loaner-bookings/overdue')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(ids(overdue.body)).not.toContain(unpicked.id);

    const notPickedUp = await request(app.getHttpServer())
      .get('/api/workshop/loaner-bookings/not-picked-up')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(ids(notPickedUp.body)).toContain(unpicked.id);

    const noShow = await request(app.getHttpServer())
      .post(`/api/workshop/loaner-bookings/${unpicked.id}/no-show`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);
    expect(noShow.body.status).toBe('NO_SHOW');

    const after = await request(app.getHttpServer())
      .get('/api/workshop/loaner-bookings/not-picked-up')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(ids(after.body)).not.toContain(unpicked.id);

    // The car is free again: the same window can be booked right away.
    setLoanerNowForTests(CREATE_CLOCK);
    await request(app.getHttpServer())
      .post('/api/workshop/loaner-bookings')
      .set('Authorization', `Bearer ${authToken}`)
      .send(
        bookingPayload({
          plannedFrom: '2026-10-01T08:00:00.000Z',
          plannedTo: '2026-10-02T16:00:00.000Z',
        }),
      )
      .expect(201);
  });

  it('records who was called and when, only for open loans of the own site and not for the mechanic (AUT-3999)', async () => {
    const booking = await createReservedBooking();
    const calledAt = new Date('2026-10-10T09:00:00.000Z');
    setLoanerNowForTests(calledAt);
    const path = `${booking.id}/contact`;

    await post(path, { note: 'comes at 4 pm' }, mechanicToken).expect(403);
    await post(path, { note: 'x'.repeat(201) }).expect(400);

    const recorded = await post(path, { note: ' comes at 4 pm ' }).expect(201);
    expect(recorded.body.contact).toEqual({
      at: calledAt.toISOString(),
      by: expect.any(String),
      note: 'comes at 4 pm',
    });

    const listed = await request(app.getHttpServer())
      .get('/api/workshop/loaner-bookings/not-picked-up')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(listed.body.data[0].contact.note).toBe('comes at 4 pm');

    await runWithTenantContext(tenant.tenantId, async () => {
      await basePrisma.user.update({
        where: { id: adminUserId },
        data: { active_site_id: otherSiteId },
      });
    });
    await post(path, {}).expect(404);
    await runWithTenantContext(tenant.tenantId, async () => {
      await basePrisma.user.update({
        where: { id: adminUserId },
        data: { active_site_id: siteId },
      });
    });

    await post(`${booking.id}/cancel`, {}).expect(201);
    await post(path, {}).expect(400);
  });

  it('serves the not-picked-up and overdue lists to site members, only to authenticated callers and only for the active site', async () => {
    const unpicked = await createReservedBooking({
      plannedFrom: '2026-10-01T08:00:00.000Z',
      plannedTo: '2026-10-02T16:00:00.000Z',
    });
    setLoanerNowForTests(new Date('2026-10-15T12:00:00.000Z'));

    for (const path of ['not-picked-up', 'overdue']) {
      // Sales and mechanic fixtures have no site membership (site-scoped 422); their mapping is covered by the permission specs.
      for (const token of [authToken, advisorToken]) {
        await request(app.getHttpServer())
          .get(`/api/workshop/loaner-bookings/${path}`)
          .set('Authorization', `Bearer ${token}`)
          .expect(200);
      }
      await request(app.getHttpServer())
        .get(`/api/workshop/loaner-bookings/${path}`)
        .expect(401);
    }

    await runWithTenantContext(tenant.tenantId, async () => {
      await basePrisma.user.update({
        where: { id: adminUserId },
        data: { active_site_id: otherSiteId },
      });
    });
    const otherSite = await request(app.getHttpServer())
      .get('/api/workshop/loaner-bookings/not-picked-up')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(
      otherSite.body.data.map((row: { id: string }) => row.id),
    ).not.toContain(unpicked.id);
  });

  it('rejects an order of another customer and a closed order (AUT-2005)', async () => {
    const otherCustomer = await prisma.customer.create({
      data: {
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
        tenant_id: tenant.tenantId,
        first_name: 'other',
        last_name: 'customer',
        type: 'PRIVATE',
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: otherCustomer.id,
        make: 'VW',
        model: 'Golf',
        year: 2018,
        plate: 'W-ORD-MIS',
      },
    });
    const orderBase = {
      tenant_id: tenant.tenantId,
      site_id: siteId,
      vehicle_id: vehicle.id,
      odometer: 12000,
      fuel_level: 40,
    };
    const foreignOrder = await prisma.workshopOrder.create({
      data: {
        ...orderBase,
        customer_id: otherCustomer.id,
        order_number: `WO-LOANER-MIS-${Date.now()}`,
        status: 'SCHEDULED',
      },
    });
    const invoicedOrder = await prisma.workshopOrder.create({
      data: {
        ...orderBase,
        customer_id: customerId,
        order_number: `WO-LOANER-INV-${Date.now()}`,
        status: 'INVOICED',
      },
    });

    const mismatch = await request(app.getHttpServer())
      .post('/api/workshop/loaner-bookings')
      .set('Authorization', `Bearer ${authToken}`)
      .send(bookingPayload({ workshopOrderId: foreignOrder.id }))
      .expect(400);
    expect(mismatch.body.code).toBe('LOANER_ORDER_CUSTOMER_MISMATCH');

    const closed = await request(app.getHttpServer())
      .post('/api/workshop/loaner-bookings')
      .set('Authorization', `Bearer ${authToken}`)
      .send(bookingPayload({ workshopOrderId: invoicedOrder.id }))
      .expect(400);
    expect(closed.body.code).toBe('LOANER_ORDER_NOT_OPEN');

    const created = await createReservedBooking();
    const patched = await request(app.getHttpServer())
      .patch(`/api/workshop/loaner-bookings/${created.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ workshopOrderId: foreignOrder.id })
      .expect(400);
    expect(patched.body.code).toBe('LOANER_ORDER_CUSTOMER_MISMATCH');
  });

  it('clears workshop_order_id but keeps tenant when the order is deleted', async () => {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: customerId,
        make: 'VW',
        model: 'Polo',
        year: 2018,
        plate: 'W-ORD-DEL',
      },
    });
    const workshopOrder = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        customer_id: customerId,
        vehicle_id: vehicle.id,
        order_number: 'WO-LOANER-DEL',
        status: 'SCHEDULED',
        odometer: 12000,
        fuel_level: 40,
      },
    });

    const booking = await createReservedBooking({
      workshopOrderId: workshopOrder.id,
    });
    expect(booking.workshopOrderId).toBe(workshopOrder.id);

    await prisma.workshopOrder.delete({ where: { id: workshopOrder.id } });

    const refreshed = await prisma.loanerBooking.findFirstOrThrow({
      where: { id: booking.id, tenant_id: tenant.tenantId },
    });
    expect(refreshed.tenant_id).toBe(tenant.tenantId);
    expect(refreshed.workshop_order_id).toBeNull();
  });

  it('shows a handed-over car available for a later window when the loan is not overdue', async () => {
    setLoanerNowForTests(new Date('2026-10-10T08:00:00.000Z'));
    const booking = await createReservedBooking({
      plannedFrom: '2026-10-05T08:00:00.000Z',
      plannedTo: '2026-10-14T18:00:00.000Z',
    });
    await request(app.getHttpServer())
      .post(`/api/workshop/loaner-bookings/${booking.id}/hand-over`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        odometerOut: 4000,
        fuelOut: 70,
        driverLicenceChecked: true,
        drivers: [{ isCustomer: true, licenceNoExpiry: true }],
      })
      .expect(201);

    const availability = await request(app.getHttpServer())
      .get(
        '/api/workshop/loaner-vehicles/availability?from=2026-10-20T08:00:00.000Z&to=2026-10-22T18:00:00.000Z&asOf=2026-10-10T08:00:00.000Z',
      )
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const row = availability.body.data.find(
      (entry: { vehicle: { id: string } }) =>
        entry.vehicle.id === loanerVehicleId,
    );
    expect(row?.available).toBe(true);
  });

  it('blocks availability for an overdue handed-over loan outside its planned window', async () => {
    const booking = await createReservedBooking({
      plannedFrom: '2026-10-05T08:00:00.000Z',
      plannedTo: '2026-10-14T18:00:00.000Z',
    });
    await handOverThenWait(booking, '2026-10-16T08:00:00.000Z', 5000, 65);

    const availability = await request(app.getHttpServer())
      .get(
        '/api/workshop/loaner-vehicles/availability?from=2026-10-20T08:00:00.000Z&to=2026-10-22T18:00:00.000Z&asOf=2026-10-16T08:00:00.000Z',
      )
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const row = availability.body.data.find(
      (entry: { vehicle: { id: string } }) =>
        entry.vehicle.id === loanerVehicleId,
    );
    expect(row?.available).toBe(false);
  });

  it('marks reserved overlapping vehicles unavailable regardless of asOf', async () => {
    await createReservedBooking({
      plannedFrom: '2026-11-01T08:00:00.000Z',
      plannedTo: '2026-11-05T18:00:00.000Z',
    });

    const availability = await request(app.getHttpServer())
      .get(
        '/api/workshop/loaner-vehicles/availability?from=2026-11-02T08:00:00.000Z&to=2026-11-04T18:00:00.000Z&asOf=2026-10-01T08:00:00.000Z',
      )
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const row = availability.body.data.find(
      (entry: { vehicle: { id: string } }) =>
        entry.vehicle.id === loanerVehicleId,
    );
    expect(row?.available).toBe(false);
  });

  it('holds a returned vehicle in PREPARATION until it is set ready (AUT-2018)', async () => {
    const first = await createReservedBooking({
      plannedFrom: '2026-12-01T08:00:00.000Z',
      plannedTo: '2026-12-05T18:00:00.000Z',
    });
    const second = await createReservedBooking({
      plannedFrom: '2026-12-10T08:00:00.000Z',
      plannedTo: '2026-12-12T18:00:00.000Z',
    });
    const handOver = (id: string, odometerOut: number) =>
      request(app.getHttpServer())
        .post(`/api/workshop/loaner-bookings/${id}/hand-over`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          odometerOut,
          fuelOut: 70,
          driverLicenceChecked: true,
          drivers: [{ isCustomer: true, licenceNoExpiry: true }],
        });
    const patchVehicle = (data: Record<string, unknown>) =>
      request(app.getHttpServer())
        .patch(`/api/workshop/loaner-vehicles/${loanerVehicleId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send(data);

    await patchVehicle({ prepareAfterReturn: true }).expect(200);
    try {
      moveClockToStart(first);
      await handOver(first.id, 4000).expect(201);
      await request(app.getHttpServer())
        .post(`/api/workshop/loaner-bookings/${first.id}/return`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ odometerIn: 4100, fuelIn: 20 })
        .expect(201);

      const prepared = await request(app.getHttpServer())
        .get(`/api/workshop/loaner-vehicles/${loanerVehicleId}`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(prepared.body.status).toBe('PREPARATION');

      moveClockToStart(second);
      const blocked = await handOver(second.id, 4100).expect(400);
      expect(blocked.body.code).toBe(LOANER_FLEET_NOT_BOOKABLE);

      await patchVehicle({ status: 'AVAILABLE' }).expect(200);
      await handOver(second.id, 4100).expect(201);
    } finally {
      await patchVehicle({ prepareAfterReturn: false });
    }
  });

  it('returns a vehicle straight to AVAILABLE without the preparation flag (AUT-2018)', async () => {
    const booking = await createReservedBooking({
      plannedFrom: '2026-12-01T08:00:00.000Z',
      plannedTo: '2026-12-05T18:00:00.000Z',
    });
    moveClockToStart(booking);
    await request(app.getHttpServer())
      .post(`/api/workshop/loaner-bookings/${booking.id}/hand-over`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        odometerOut: 5000,
        fuelOut: 70,
        driverLicenceChecked: true,
        drivers: [{ isCustomer: true, licenceNoExpiry: true }],
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/workshop/loaner-bookings/${booking.id}/return`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ odometerIn: 5100, fuelIn: 20 })
      .expect(201);
    const vehicle = await request(app.getHttpServer())
      .get(`/api/workshop/loaner-vehicles/${loanerVehicleId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(vehicle.body.status).toBe('AVAILABLE');
  });

  describe('early hand-over (AUT-2019)', () => {
    const handOverBody = {
      odometerOut: 5000,
      fuelOut: 80,
      driverLicenceChecked: true,
      drivers: [{ isCustomer: true, licenceNoExpiry: true }],
    };
    const handOver = (id: string, body: Record<string, unknown>) =>
      request(app.getHttpServer())
        .post(`/api/workshop/loaner-bookings/${id}/hand-over`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ ...handOverBody, ...body });

    it('asks for confirmation, then moves plannedFrom to the hand-over time', async () => {
      const booking = await createReservedBooking();

      const rejected = await handOver(booking.id, {}).expect(409);
      expect(rejected.body.code).toBe('LOANER_EARLY_HANDOVER_CONFIRM_REQUIRED');
      expect(rejected.body.plannedFrom).toBe('10.10.2026 10:00');
      const untouched = await prisma.loanerBooking.findFirstOrThrow({
        where: { id: booking.id },
      });
      expect(untouched.status).toBe('RESERVED');
      expect(untouched.planned_from.toISOString()).toBe(booking.plannedFrom);

      const handed = await handOver(booking.id, {
        confirmEarlyHandover: true,
      }).expect(201);
      expect(handed.body.status).toBe('HANDED_OVER');
      expect(handed.body.plannedFrom).toBe(CREATE_CLOCK.toISOString());
      expect(handed.body.handedOverAt).toBe(CREATE_CLOCK.toISOString());
    });

    it.each([
      ['advisor', 201],
      ['sales', 201],
      ['mechanic', 403],
    ] as const)(
      'confirmed early hand-over as %s answers %i',
      async (who, status) => {
        const booking = await createReservedBooking();
        const token = {
          advisor: advisorToken,
          sales: salesToken,
          mechanic: mechanicToken,
        }[who];
        await request(app.getHttpServer())
          .post(`/api/workshop/loaner-bookings/${booking.id}/hand-over`)
          .set('Authorization', `Bearer ${token}`)
          .send({ ...handOverBody, confirmEarlyHandover: true })
          .expect(status);
        const row = await prisma.loanerBooking.findFirstOrThrow({
          where: { id: booking.id },
        });
        expect(row.planned_from.toISOString()).toBe(
          status === 403 ? booking.plannedFrom : CREATE_CLOCK.toISOString(),
        );
      },
    );

    it('reports the overlap the earlier start causes', async () => {
      const first = await createReservedBooking({
        plannedFrom: '2026-10-01T08:00:00.000Z',
        plannedTo: '2026-10-02T08:00:00.000Z',
      });
      const second = await createReservedBooking({
        plannedFrom: '2026-10-05T08:00:00.000Z',
        plannedTo: '2026-10-06T08:00:00.000Z',
      });
      moveClockToStart(first);
      const conflict = await handOver(second.id, {
        confirmEarlyHandover: true,
      }).expect(409);
      expect(conflict.body.code).toBe('LOANER_BOOKING_OVERLAP');
      const stillReserved = await prisma.loanerBooking.findFirstOrThrow({
        where: { id: second.id },
      });
      expect(stillReserved.status).toBe('RESERVED');
    });
  });

  it('rejects hand-over while the vehicle is already on loan', async () => {
    const first = await createReservedBooking({
      plannedFrom: '2026-12-01T08:00:00.000Z',
      plannedTo: '2026-12-05T18:00:00.000Z',
    });
    const second = await createReservedBooking({
      plannedFrom: '2026-12-10T08:00:00.000Z',
      plannedTo: '2026-12-12T18:00:00.000Z',
    });

    moveClockToStart(first);
    await request(app.getHttpServer())
      .post(`/api/workshop/loaner-bookings/${first.id}/hand-over`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        odometerOut: 3000,
        fuelOut: 70,
        driverLicenceChecked: true,
        drivers: [{ isCustomer: true, licenceNoExpiry: true }],
      })
      .expect(201);

    moveClockToStart(second);
    const conflict = await request(app.getHttpServer())
      .post(`/api/workshop/loaner-bookings/${second.id}/hand-over`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        odometerOut: 3100,
        fuelOut: 60,
        driverLicenceChecked: true,
        drivers: [{ isCustomer: true, licenceNoExpiry: true }],
      })
      .expect(409);

    expect(conflict.body.code ?? conflict.body.message).toEqual(
      expect.stringMatching(new RegExp(LOANER_VEHICLE_ON_LOAN)),
    );
  });

  it('rejects a new reservation while the vehicle is overdue on loan (AUT-1994)', async () => {
    const first = await createReservedBooking({
      plannedFrom: '2026-12-01T08:00:00.000Z',
      plannedTo: '2026-12-05T18:00:00.000Z',
    });
    await handOverThenWait(first, '2026-12-06T10:00:00.000Z', 3000, 70);

    const rejected = await request(app.getHttpServer())
      .post('/api/workshop/loaner-bookings')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        loanerVehicleId,
        customerId,
        plannedFrom: '2026-12-07T07:00:00.000Z',
        plannedTo: '2026-12-07T16:00:00.000Z',
      })
      .expect(409);
    expect(rejected.body.code).toBe('LOANER_VEHICLE_OVERDUE');
  });

  it('blocks fleet delete when booking history exists', async () => {
    const created = await createReservedBooking();
    await request(app.getHttpServer())
      .post(`/api/workshop/loaner-bookings/${created.id}/cancel`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);

    const response = await request(app.getHttpServer())
      .delete(`/api/workshop/loaner-vehicles/${loanerVehicleId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(409);

    expect(response.body.code ?? response.body.message).toEqual(
      expect.stringMatching(new RegExp(LOANER_FLEET_DELETE_BLOCKED)),
    );
  });

  describe('AUT-535 workshop.booking_package acceptance', () => {
    beforeEach(async () => {
      await request(app.getHttpServer())
        .put('/api/agent-policy/rules/workshop.booking_package')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ tier: 'PROPOSE', enabled: true })
        .expect(200);
    });

    async function createPackageBay(name: string) {
      return prisma.bay.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: siteId,
          name,
          is_active: true,
        },
      });
    }

    async function createPackageVehicle(plate: string) {
      return prisma.vehicle.create({
        data: {
          tenant_id: tenant.tenantId,
          customer_id: customerId,
          make: 'Seat',
          model: 'Leon',
          year: 2019,
          plate,
        },
      });
    }

    function bookingWindow(dayOffset: number) {
      // Relative to now: the API refuses SCHEDULED starts in the past (AUT-2062).
      const from = new Date();
      from.setUTCHours(8, 0, 0, 0);
      from.setUTCDate(from.getUTCDate() + 2 + dayOffset);
      const to = new Date(from.getTime() + 2 * 60 * 60 * 1000);
      return { from: from.toISOString(), to: to.toISOString() };
    }

    function packagePayload(input: {
      vehicleId: string;
      bayId: string;
      from: string;
      to: string;
      withLoaner?: boolean;
      extra?: Record<string, unknown>;
    }) {
      const base: Record<string, unknown> = {
        customer_id: customerId,
        vehicle_id: input.vehicleId,
        bay_id: input.bayId,
        scheduled_start_at: input.from,
        scheduled_end_at: input.to,
        ...input.extra,
      };
      if (input.withLoaner) {
        base.loaner_vehicle_id = loanerVehicleId;
        base.planned_from = input.from;
        base.planned_to = input.to;
      }
      return base;
    }

    function submitPackage(payload: Record<string, unknown>) {
      return request(app.getHttpServer())
        .post('/api/agent-proposals/submit')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          action_type: 'workshop.booking_package',
          payload_json: payload,
        });
    }

    async function countSiteOrders() {
      return prisma.workshopOrder.count({
        where: { tenant_id: tenant.tenantId, site_id: siteId },
      });
    }

    async function countSiteBookings() {
      return prisma.loanerBooking.count({
        where: {
          tenant_id: tenant.tenantId,
          loaner_vehicle: { site_id: siteId },
        },
      });
    }

    it('apply creates SCHEDULED order and RESERVED loaner linked together', async () => {
      const bay = await createPackageBay('Package Bay');
      const vehicle = await createPackageVehicle('W-PKG-535');
      const { from, to } = bookingWindow(0);
      const submitted = await submitPackage(
        packagePayload({
          vehicleId: vehicle.id,
          bayId: bay.id,
          from,
          to,
          withLoaner: true,
        }),
      ).expect(201);

      expect(
        await prisma.workshopOrder.findFirst({
          where: { vehicle_id: vehicle.id },
        }),
      ).toBeNull();

      await request(app.getHttpServer())
        .post(`/api/agent-proposals/${submitted.body.id}/apply`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);

      const order = await prisma.workshopOrder.findFirst({
        where: { vehicle_id: vehicle.id },
      });
      expect(order?.status).toBe('SCHEDULED');
      const booking = await prisma.loanerBooking.findFirst({
        where: { workshop_order_id: order!.id },
      });
      expect(booking?.status).toBe('RESERVED');
      expect(booking?.loaner_vehicle_id).toBe(loanerVehicleId);
    });

    it('rejects a partial loaner payload without creating order or booking rows', async () => {
      const bay = await createPackageBay('Partial loaner bay');
      const vehicle = await createPackageVehicle('W-PARTIAL');
      const { from, to } = bookingWindow(1);
      const ordersBefore = await countSiteOrders();
      const bookingsBefore = await countSiteBookings();

      await submitPackage({
        customer_id: customerId,
        vehicle_id: vehicle.id,
        bay_id: bay.id,
        schedule: { start_at: from, end_at: to },
        loaner: {
          loaner_vehicle_id: loanerVehicleId,
          planned_from: from,
        },
      }).expect(400);

      expect(await countSiteOrders()).toBe(ordersBefore);
      expect(await countSiteBookings()).toBe(bookingsBefore);
    });

    it('returns not found for foreign customer, vehicle, bay, and loaner ids', async () => {
      const bay = await createPackageBay('Foreign id bay');
      const vehicle = await createPackageVehicle('W-FOREIGN-PKG');
      const { from, to } = bookingWindow(2);
      const foreignId = randomUUID();

      await submitPackage(
        packagePayload({
          vehicleId: vehicle.id,
          bayId: bay.id,
          from,
          to,
          extra: { customer_id: foreignId },
        }),
      ).expect(404);

      await submitPackage(
        packagePayload({
          vehicleId: foreignId,
          bayId: bay.id,
          from,
          to,
        }),
      ).expect(404);

      await submitPackage(
        packagePayload({
          vehicleId: vehicle.id,
          bayId: foreignId,
          from,
          to,
        }),
      ).expect(404);

      await submitPackage(
        packagePayload({
          vehicleId: vehicle.id,
          bayId: bay.id,
          from,
          to,
          extra: {
            loaner_vehicle_id: foreignId,
            planned_from: from,
            planned_to: to,
          },
        }),
      ).expect(404);
    });

    it('refuses apply when the active site changed after simulation', async () => {
      const bay = await createPackageBay('Site switch bay');
      const vehicle = await createPackageVehicle('W-SITE-SW');
      const { from, to } = bookingWindow(3);
      const submitted = await submitPackage(
        packagePayload({ vehicleId: vehicle.id, bayId: bay.id, from, to }),
      ).expect(201);

      await runWithTenantContext(tenant.tenantId, async () => {
        await basePrisma.user.update({
          where: { id: adminUserId },
          data: { active_site_id: otherSiteId },
        });
      });

      await request(app.getHttpServer())
        .post(`/api/agent-proposals/${submitted.body.id}/apply`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(422);

      await runWithTenantContext(tenant.tenantId, async () => {
        await basePrisma.user.update({
          where: { id: adminUserId },
          data: { active_site_id: siteId },
        });
      });
      expect(
        await prisma.workshopOrder.findFirst({
          where: { vehicle_id: vehicle.id },
        }),
      ).toBeNull();
    });

    it('refuses apply when the simulation site was deactivated', async () => {
      const bay = await createPackageBay('Deactivated site bay');
      const vehicle = await createPackageVehicle('W-SITE-OFF');
      const { from, to } = bookingWindow(4);
      const submitted = await submitPackage(
        packagePayload({ vehicleId: vehicle.id, bayId: bay.id, from, to }),
      ).expect(201);

      await prisma.site.updateMany({
        where: { id: siteId, tenant_id: tenant.tenantId },
        data: { is_active: false },
      });

      await request(app.getHttpServer())
        .post(`/api/agent-proposals/${submitted.body.id}/apply`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(422);

      await prisma.site.updateMany({
        where: { id: siteId, tenant_id: tenant.tenantId },
        data: { is_active: true },
      });
    });

    it('refuses apply on an expired proposal', async () => {
      const bay = await createPackageBay('Expired proposal bay');
      const vehicle = await createPackageVehicle('W-EXPIRED');
      const { from, to } = bookingWindow(5);
      const submitted = await submitPackage(
        packagePayload({ vehicleId: vehicle.id, bayId: bay.id, from, to }),
      ).expect(201);

      await prisma.agentProposal.updateMany({
        where: { id: submitted.body.id, tenant_id: tenant.tenantId },
        data: { expires_at: new Date(Date.now() - 60_000) },
      });

      await request(app.getHttpServer())
        .post(`/api/agent-proposals/${submitted.body.id}/apply`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(422);
    });

    it('allows only one successful apply under concurrent approval', async () => {
      const bay = await createPackageBay('Double apply bay');
      const vehicle = await createPackageVehicle('W-DBL-APPLY');
      const { from, to } = bookingWindow(6);
      const submitted = await submitPackage(
        packagePayload({ vehicleId: vehicle.id, bayId: bay.id, from, to }),
      ).expect(201);

      const [first, second] = await Promise.all([
        request(app.getHttpServer())
          .post(`/api/agent-proposals/${submitted.body.id}/apply`)
          .set('Authorization', `Bearer ${authToken}`),
        request(app.getHttpServer())
          .post(`/api/agent-proposals/${submitted.body.id}/apply`)
          .set('Authorization', `Bearer ${authToken}`),
      ]);
      const statuses = [first.status, second.status];
      expect(statuses.some((status) => status === 200)).toBe(true);
      expect(statuses).not.toContain(409);
      expect(statuses.every((status) => status === 200)).toBe(true);
      expect(
        await prisma.workshopOrder.count({
          where: { vehicle_id: vehicle.id },
        }),
      ).toBe(1);
    });

    it('returns 409 on bay conflict after preview without new rows', async () => {
      const bay = await createPackageBay('Bay conflict');
      const vehicle = await createPackageVehicle('W-BAY-CONF');
      const blocker = await createPackageVehicle('W-BAY-BLOCK');
      const { from, to } = bookingWindow(7);
      const submitted = await submitPackage(
        packagePayload({ vehicleId: vehicle.id, bayId: bay.id, from, to }),
      ).expect(201);

      const ordersBefore = await countSiteOrders();
      await prisma.workshopOrder.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: siteId,
          customer_id: customerId,
          vehicle_id: blocker.id,
          order_number: `WO-BLOCK-${Date.now()}`,
          status: 'SCHEDULED',
          bay_id: bay.id,
          scheduled_start_at: new Date(from),
          scheduled_end_at: new Date(to),
          odometer: 1000,
          fuel_level: 50,
        },
      });

      await request(app.getHttpServer())
        .post(`/api/agent-proposals/${submitted.body.id}/apply`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(409);

      expect(await countSiteOrders()).toBe(ordersBefore + 1);
      expect(
        await prisma.workshopOrder.findFirst({
          where: { vehicle_id: vehicle.id },
        }),
      ).toBeNull();
    });

    it('returns 409 on loaner overlap after preview without new rows', async () => {
      const bay = await createPackageBay('Loaner conflict');
      const vehicle = await createPackageVehicle('W-LOAN-CONF');
      const { from, to } = bookingWindow(8);
      const submitted = await submitPackage(
        packagePayload({
          vehicleId: vehicle.id,
          bayId: bay.id,
          from,
          to,
          withLoaner: true,
        }),
      ).expect(201);

      const bookingsBefore = await countSiteBookings();
      await createReservedBooking({ plannedFrom: from, plannedTo: to });

      await request(app.getHttpServer())
        .post(`/api/agent-proposals/${submitted.body.id}/apply`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(409);

      expect(await countSiteBookings()).toBe(bookingsBefore + 1);
      expect(
        await prisma.workshopOrder.findFirst({
          where: { vehicle_id: vehicle.id },
        }),
      ).toBeNull();
      expect(
        await prisma.loanerBooking.findFirst({
          where: {
            loaner_vehicle_id: loanerVehicleId,
            workshop_order: { vehicle_id: vehicle.id },
          },
        }),
      ).toBeNull();
    });
  });

  describe('extending a handed-over booking', () => {
    async function createHandedOverBooking() {
      const created = await createReservedBooking();
      moveClockToStart(created);
      await request(app.getHttpServer())
        .post(`/api/workshop/loaner-bookings/${created.id}/hand-over`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          odometerOut: 1000,
          fuelOut: 80,
          driverLicenceChecked: true,
          drivers: [{ isCustomer: true, licenceNoExpiry: true }],
        })
        .expect(201);
      return created;
    }

    it('moves plannedTo and keeps plannedFrom and customer', async () => {
      const created = await createHandedOverBooking();
      const response = await request(app.getHttpServer())
        .patch(`/api/workshop/loaner-bookings/${created.id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ plannedTo: '2026-10-14T18:00:00.000Z' })
        .expect(200);

      expect(response.body.status).toBe('HANDED_OVER');
      expect(response.body.plannedTo).toBe('2026-10-14T18:00:00.000Z');
      expect(response.body.plannedFrom).toBe(created.plannedFrom);
      expect(response.body.customerId).toBe(customerId);
    });

    it('rejects changes to plannedFrom, customer and notes', async () => {
      const created = await createHandedOverBooking();
      for (const body of [
        { plannedFrom: '2026-10-09T08:00:00.000Z' },
        { customerId },
        { notes: 'changed' },
      ]) {
        await request(app.getHttpServer())
          .patch(`/api/workshop/loaner-bookings/${created.id}`)
          .set('Authorization', `Bearer ${authToken}`)
          .send(body)
          .expect(400)
          .expect((res) => {
            expect(res.body.code).toBe(LOANER_INVALID_HANDOVER_STATE);
          });
      }
    });

    it('names the follow-up customer in the 409 body the production filter sends', async () => {
      // Booking while the handed-over loan is overdue is rejected; keep the clock inside its window.
      setLoanerNowForTests(new Date('2026-10-11T08:00:00.000Z'));
      const created = await createHandedOverBooking();
      await createReservedBooking({
        plannedFrom: '2026-10-13T08:00:00.000Z',
        plannedTo: '2026-10-15T18:00:00.000Z',
      });

      // The default suite app skips the global filter, which hid that it dropped `conflict` (AUT-2349).
      const filteredApp = await createE2eApp(undefined, {
        productionErrorFilter: true,
      });
      let body: Record<string, unknown>;
      try {
        const response = await request(filteredApp.getHttpServer())
          .patch(`/api/workshop/loaner-bookings/${created.id}`)
          .set('Authorization', `Bearer ${authToken}`)
          .send({ plannedTo: '2026-10-14T18:00:00.000Z' })
          .expect(409);
        body = response.body as Record<string, unknown>;
      } finally {
        await filteredApp.close();
      }

      const expected = {
        bookedFrom: '13.10.2026 10:00',
        bookedTo: '15.10.2026 20:00',
        bookedBy: 'demo customer',
      };
      expect(body.code).toBe(LOANER_BOOKING_OVERLAP);
      expect(body).toMatchObject(expected);
      expect(body.params).toEqual(expected);
      expect(body).not.toHaveProperty('conflict');
    });

    it.each([
      ['advisor', 200],
      ['sales', 200],
      ['mechanic', 403],
    ] as const)('extends as %s with status %i', async (who, status) => {
      const created = await createHandedOverBooking();
      const token = {
        advisor: advisorToken,
        sales: salesToken,
        mechanic: mechanicToken,
      }[who];
      await request(app.getHttpServer())
        .patch(`/api/workshop/loaner-bookings/${created.id}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ plannedTo: '2026-10-14T18:00:00.000Z' })
        .expect(status);
    });

    it('returns 404 from another site and leaves the booking unchanged', async () => {
      const created = await createHandedOverBooking();
      await runWithTenantContext(tenant.tenantId, async () => {
        await basePrisma.user.update({
          where: { id: adminUserId },
          data: { active_site_id: otherSiteId },
        });
      });

      await request(app.getHttpServer())
        .patch(`/api/workshop/loaner-bookings/${created.id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ plannedTo: '2026-10-14T18:00:00.000Z' })
        .expect(404);

      await runWithTenantContext(tenant.tenantId, async () => {
        await basePrisma.user.update({
          where: { id: adminUserId },
          data: { active_site_id: siteId },
        });
      });
      const row = await prisma.loanerBooking.findFirstOrThrow({
        where: { id: created.id },
      });
      expect(row.planned_to.toISOString()).toBe(created.plannedTo);
    });

    it('drops an extended overdue booking from the overdue list', async () => {
      const created = await createReservedBooking({
        plannedFrom: '2026-10-01T08:00:00.000Z',
        plannedTo: '2026-10-05T18:00:00.000Z',
      });
      await handOverThenWait(created, '2026-10-15T12:00:00.000Z', 1000, 50);
      const idsOverdue = async () => {
        const res = await request(app.getHttpServer())
          .get('/api/workshop/loaner-bookings/overdue')
          .set('Authorization', `Bearer ${authToken}`)
          .expect(200);
        return res.body.data.map((row: { id: string }) => row.id);
      };
      expect(await idsOverdue()).toContain(created.id);

      await request(app.getHttpServer())
        .patch(`/api/workshop/loaner-bookings/${created.id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          plannedTo: '2026-10-17T18:00:00.000Z',
          confirmLongPeriod: true,
        })
        .expect(200);

      expect(await idsOverdue()).not.toContain(created.id);
    });

    it('does not extend a returned booking', async () => {
      const created = await createHandedOverBooking();
      await request(app.getHttpServer())
        .post(`/api/workshop/loaner-bookings/${created.id}/return`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ odometerIn: 1100, fuelIn: 70 })
        .expect(201);

      await request(app.getHttpServer())
        .patch(`/api/workshop/loaner-bookings/${created.id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ plannedTo: '2026-10-14T18:00:00.000Z' })
        .expect(400);
    });
  });

  it('rejects no-show before the planned pickup with its own code and keeps the booking reserved (AUT-2350)', async () => {
    const created = await createReservedBooking();
    setLoanerNowForTests(new Date('2026-10-09T08:00:00.000Z'));
    const rejected = await request(app.getHttpServer())
      .post(`/api/workshop/loaner-bookings/${created.id}/no-show`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(400);
    expect(rejected.body.code).toBe('LOANER_NO_SHOW_TOO_EARLY');

    const stored = await prisma.loanerBooking.findFirstOrThrow({
      where: { id: created.id },
    });
    expect(stored.status).toBe('RESERVED');
  });

  it.each([
    ['advisor', 201],
    ['sales', 201],
    ['mechanic', 403],
  ] as const)('no-show as %s answers %i (AUT-2350)', async (who, status) => {
    const created = await createReservedBooking();
    setLoanerNowForTests(new Date('2026-10-10T08:00:01.000Z'));
    const token = {
      advisor: advisorToken,
      sales: salesToken,
      mechanic: mechanicToken,
    }[who];
    await request(app.getHttpServer())
      .post(`/api/workshop/loaner-bookings/${created.id}/no-show`)
      .set('Authorization', `Bearer ${token}`)
      .expect(status);
  });

  it('marks a reserved booking as no-show', async () => {
    const created = await createReservedBooking();
    setLoanerNowForTests(new Date('2026-10-10T08:00:01.000Z'));
    const response = await request(app.getHttpServer())
      .post(`/api/workshop/loaner-bookings/${created.id}/no-show`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);

    expect(response.body.status).toBe('NO_SHOW');
  });

  describe('implausible periods (AUT-4002)', () => {
    // Dates are only compared with the injected loaner clock, never with the real one.
    const patch = (id: string, body: object) =>
      request(app.getHttpServer())
        .patch(`/api/workshop/loaner-bookings/${id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send(body);
    const protocol = {
      odometerOut: 1000,
      fuelOut: 80,
      driverLicenceChecked: true,
      drivers: [{ isCustomer: true, licenceNoExpiry: true }],
    };
    const storedPeriod = (id: string) =>
      prisma.loanerBooking.findFirstOrThrow({
        where: { id },
        select: { planned_from: true, planned_to: true, status: true },
      });

    it('rejects a past end when extending a handed-over booking and allows shortening', async () => {
      const booking = await createReservedBooking();
      moveClockToStart(booking);
      await post(`${booking.id}/hand-over`, protocol).expect(201);
      setLoanerNowForTests(new Date('2026-10-11T12:00:00.000Z'));

      const past = await patch(booking.id, {
        plannedTo: '2026-10-11T11:57:00.000Z',
      }).expect(400);
      expect(past.body.code).toBe('LOANER_PERIOD_END_IN_PAST');
      await patch(booking.id, {
        plannedTo: '2026-10-11T17:00:00.000Z',
      }).expect(200);
      expect((await storedPeriod(booking.id)).planned_to.toISOString()).toBe(
        '2026-10-11T17:00:00.000Z',
      );
    });

    it('rejects moving a reservation into the past', async () => {
      const booking = await createReservedBooking();
      setLoanerNowForTests(new Date('2026-10-09T08:00:00.000Z'));

      const rejected = await patch(booking.id, {
        plannedFrom: '2026-10-01T08:00:00.000Z',
        plannedTo: '2026-10-02T08:00:00.000Z',
      }).expect(400);

      expect(rejected.body.code).toBe('LOANER_PERIOD_END_IN_PAST');
      expect((await storedPeriod(booking.id)).planned_to.toISOString()).toBe(
        '2026-10-12T18:00:00.000Z',
      );
    });

    it('needs a new end in the future for a hand-over after the planned end', async () => {
      const booking = await createReservedBooking();
      setLoanerNowForTests(new Date('2026-10-13T09:00:00.000Z'));

      const missing = await post(`${booking.id}/hand-over`, protocol).expect(
        409,
      );
      expect(missing.body.code).toBe('LOANER_HANDOVER_END_REQUIRED');
      const past = await post(`${booking.id}/hand-over`, {
        ...protocol,
        plannedTo: '2026-10-13T08:00:00.000Z',
      }).expect(400);
      expect(past.body.code).toBe('LOANER_PERIOD_END_IN_PAST');
      expect((await storedPeriod(booking.id)).status).toBe('RESERVED');

      await post(`${booking.id}/hand-over`, {
        ...protocol,
        plannedTo: '2026-10-15T18:00:00.000Z',
      }).expect(201);
      expect(await storedPeriod(booking.id)).toMatchObject({
        status: 'HANDED_OVER',
        planned_to: new Date('2026-10-15T18:00:00.000Z'),
      });
    });

    it('refuses a new hand-over end that runs into the next booking', async () => {
      const booking = await createReservedBooking();
      await createReservedBooking({
        plannedFrom: '2026-10-14T08:00:00.000Z',
        plannedTo: '2026-10-15T08:00:00.000Z',
      });
      setLoanerNowForTests(new Date('2026-10-13T09:00:00.000Z'));

      const rejected = await post(`${booking.id}/hand-over`, {
        ...protocol,
        plannedTo: '2026-10-16T08:00:00.000Z',
      }).expect(409);

      expect(rejected.body.code).toBe(LOANER_BOOKING_OVERLAP);
    });

    it('needs a confirmation for a loan over 14 days on create, edit and hand-over', async () => {
      const long = { plannedTo: '2029-10-12T18:00:00.000Z' };
      const create = await request(app.getHttpServer())
        .post('/api/workshop/loaner-bookings')
        .set('Authorization', `Bearer ${authToken}`)
        .send(bookingPayload(long))
        .expect(409);
      expect(create.body.code).toBe('LOANER_LONG_PERIOD_CONFIRM_REQUIRED');

      const booking = await createReservedBooking();
      const edit = await patch(booking.id, long).expect(409);
      expect(edit.body.code).toBe('LOANER_LONG_PERIOD_CONFIRM_REQUIRED');
      setLoanerNowForTests(new Date('2026-10-13T09:00:00.000Z'));
      const handOver = await post(`${booking.id}/hand-over`, {
        ...protocol,
        ...long,
      }).expect(409);
      expect(handOver.body.code).toBe('LOANER_LONG_PERIOD_CONFIRM_REQUIRED');

      await post(`${booking.id}/hand-over`, {
        ...protocol,
        ...long,
        confirmLongPeriod: true,
      }).expect(201);
      // Shortening a confirmed long loan asks again for nothing.
      await patch(booking.id, {
        plannedTo: '2027-10-12T18:00:00.000Z',
      }).expect(200);
    });

    it('accepts a confirmed long reservation', async () => {
      await createReservedBooking({
        plannedTo: '2026-11-12T18:00:00.000Z',
        confirmLongPeriod: true,
      });
    });
  });
});
