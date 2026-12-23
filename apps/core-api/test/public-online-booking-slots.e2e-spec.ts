import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

const DAY_MS = 24 * 60 * 60 * 1000;
const PII = {
  firstName: 'Zebulon',
  lastName: 'Quarkmann',
  plate: 'W-PII-777',
  orderNumber: 'WO-PII-SECRET',
};

type Fixture = {
  tenantId: string;
  siteId: string;
  slug: string;
  typeId: string;
  token: string;
};

describe('Public online booking slots (AUT-1150 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let a: Fixture;
  let b: Fixture;

  const from = new Date(Date.now() + DAY_MS).toISOString();
  const to = new Date(Date.now() + 7 * DAY_MS).toISOString();

  const slotsUrl = (slug: string) => `/api/public/online-booking/${slug}/slots`;
  const getSlots = (slug: string, typeId: string, window = { from, to }) =>
    request(app.getHttpServer())
      .get(slotsUrl(slug))
      .query({ appointmentTypeId: typeId, ...window });

  async function seedTenant(label: string, slug: string): Promise<Fixture> {
    const tenant = await createTestTenant(basePrisma, label);
    const db = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    const siteId = await resolveTestMainSiteId(basePrisma, tenant.tenantId);
    await db.bay.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        name: `${label} Bay`,
        sort_order: 0,
      },
    });
    const token = createTestAuthToken(app.get(AuthService), tenant, {
      role: 'ADMIN',
    });
    await db.tenant.update({
      where: { id: tenant.tenantId },
      data: { online_booking_enabled: true },
    });
    await db.workshopOnlineBookingSettings.create({
      data: { tenant_id: tenant.tenantId, site_id: siteId, public_slug: slug },
    });
    const type = await db.workshopAppointmentType.create({
      data: {
        tenant_id: tenant.tenantId,
        name: `${label} 60`,
        default_duration_minutes: 60,
        is_online_bookable: true,
      },
    });
    return {
      tenantId: tenant.tenantId,
      siteId,
      slug,
      typeId: type.id,
      token,
    };
  }

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    const unique = Date.now().toString(36);
    a = await seedTenant('aut1150a', `slots-a-${unique}`);
    b = await seedTenant('aut1150b', `slots-b-${unique}`);
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, a.tenantId);
    await cleanupTestTenantGraph(basePrisma, b.tenantId);
    await teardownTestApp(app, basePrisma);
  });

  it('Scenario 1: WHEN the flag is on and the slug is valid THEN free grid-aligned slots of the type duration are returned without auth', async () => {
    const res = await getSlots(a.slug, a.typeId).expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body.appointmentType).toEqual({
      id: a.typeId,
      name: 'aut1150a 60',
      durationMinutes: 60,
    });
    expect(res.body.slots.length).toBeGreaterThan(0);
    const starts = new Set<string>();
    for (const slot of res.body.slots as { startAt: string; endAt: string }[]) {
      expect(Object.keys(slot).sort()).toEqual(['endAt', 'startAt']);
      expect(Date.parse(slot.endAt) - Date.parse(slot.startAt)).toBe(
        60 * 60_000,
      );
      expect(Date.parse(slot.startAt) % (30 * 60_000)).toBe(0);
      starts.add(slot.startAt);
    }
    expect(starts.size).toBe(res.body.slots.length);
    expect(Object.keys(res.body).sort()).toEqual([
      'appointmentType',
      'slots',
      'timezone',
    ]);
  });

  it('Scenario 2 / anti-criterion: WHEN the slug is unknown, the flag is off or the type is not bookable THEN every answer is the same 404', async () => {
    const unknown = await getSlots('no-such-slug-1150', a.typeId).expect(404);

    const malformed = await getSlots('Bad Slug!', a.typeId).expect(404);
    expect(malformed.body).toEqual(unknown.body);

    const foreignType = await getSlots(a.slug, b.typeId).expect(404);
    expect(foreignType.body).toEqual(unknown.body);

    const dbA = createTenantAwarePrisma(basePrisma, a.tenantId);
    await dbA.workshopAppointmentType.updateMany({
      where: { id: a.typeId, tenant_id: a.tenantId },
      data: { is_online_bookable: false },
    });
    const notBookable = await getSlots(a.slug, a.typeId).expect(404);
    expect(notBookable.body).toEqual(unknown.body);
    await dbA.workshopAppointmentType.updateMany({
      where: { id: a.typeId, tenant_id: a.tenantId },
      data: { is_online_bookable: true },
    });

    await dbA.tenant.update({
      where: { id: a.tenantId },
      data: { online_booking_enabled: false },
    });
    const flagOff = await getSlots(a.slug, a.typeId).expect(404);
    expect(flagOff.body).toEqual(unknown.body);
    await dbA.tenant.update({
      where: { id: a.tenantId },
      data: { online_booking_enabled: true },
    });
    await getSlots(a.slug, a.typeId).expect(200);
  });

  it('AUT-2516: WHEN the window holds past, too-early and too-late times THEN only slots inside [now+minLead, now+maxDays] are listed', async () => {
    const lead = 24 * 3_600_000;
    const horizon = 42 * DAY_MS;
    const at = (ms: number) => new Date(Date.now() + ms).toISOString();
    const startsOf = async (window: { from: string; to: string }) => {
      const res = await getSlots(a.slug, a.typeId, window).expect(200);
      return (res.body.slots as { startAt: string }[]).map((slot) =>
        Date.parse(slot.startAt),
      );
    };

    // Past days: nothing.
    expect(await startsOf({ from: at(-7 * DAY_MS), to: at(-DAY_MS) })).toEqual(
      [],
    );
    // Window starting in the past: nothing before now + minLead.
    const early = await startsOf({ from: at(-DAY_MS), to: at(6 * DAY_MS) });
    expect(early.length).toBeGreaterThan(0);
    expect(Math.min(...early)).toBeGreaterThanOrEqual(
      Date.now() - 5_000 + lead,
    );
    // Beyond the horizon: nothing.
    expect(
      await startsOf({
        from: at(horizon + 2 * DAY_MS),
        to: at(horizon + 8 * DAY_MS),
      }),
    ).toEqual([]);
    // Straddling the horizon: nothing after now + maxDays.
    const late = await startsOf({
      from: at(horizon - 2 * DAY_MS),
      to: at(horizon + 4 * DAY_MS),
    });
    expect(late.length).toBeGreaterThan(0);
    for (const start of late) {
      expect(start).toBeLessThanOrEqual(Date.now() + horizon);
    }
  });

  it('rejects a window wider than 8 days and a malformed query with 400', async () => {
    const tooWide = await getSlots(a.slug, a.typeId, {
      from,
      to: new Date(Date.now() + 10 * DAY_MS).toISOString(),
    }).expect(400);
    expect(tooWide.body.code).toBe('PLANNER_RANGE_TOO_LARGE');
    await request(app.getHttpServer())
      .get(slotsUrl(a.slug))
      .query({ appointmentTypeId: 'not-a-uuid', from, to })
      .expect(400);
  });

  it('Scenario 4: WHEN two tenants are queried THEN each answer comes from its own bays and orders', async () => {
    const first = (await getSlots(a.slug, a.typeId).expect(200)).body
      .slots[0] as { startAt: string; endAt: string };
    const dbA = createTenantAwarePrisma(basePrisma, a.tenantId);
    const bayA = await dbA.bay.findFirstOrThrow({
      where: { tenant_id: a.tenantId, site_id: a.siteId },
    });
    const customer = await dbA.customer.create({
      data: {
        tenant_id: a.tenantId,
        first_name: PII.firstName,
        last_name: PII.lastName,
        email: `pii-${Date.now()}@test.com`,
        type: 'PRIVATE',
      },
    });
    const vehicle = await dbA.vehicle.create({
      data: {
        tenant_id: a.tenantId,
        customer_id: customer.id,
        make: 'Skoda',
        model: 'Fabia',
        year: 2020,
        plate: PII.plate,
        vin: `VIN-1150-${Date.now()}`,
      },
    });
    await dbA.workshopOrder.create({
      data: {
        tenant_id: a.tenantId,
        site_id: a.siteId,
        order_number: PII.orderNumber,
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        bay_id: bayA.id,
        status: 'SCHEDULED',
        odometer: 1000,
        fuel_level: 50,
        scheduled_start_at: new Date(first.startAt),
        scheduled_end_at: new Date(first.endAt),
      },
    });

    const afterA = await getSlots(a.slug, a.typeId).expect(200);
    const startsA = (afterA.body.slots as { startAt: string }[]).map(
      (slot) => slot.startAt,
    );
    expect(startsA).not.toContain(first.startAt);

    // Tenant B has its own free bay: the same instant is still bookable there.
    const resB = await getSlots(b.slug, b.typeId).expect(200);
    const startsB = (resB.body.slots as { startAt: string }[]).map(
      (slot) => slot.startAt,
    );
    expect(startsB).toContain(first.startAt);
    expect(resB.body.appointmentType.id).toBe(b.typeId);

    // Anti-criterion: no PII of the scheduled customer in any public body.
    for (const body of [afterA.text, resB.text]) {
      for (const secret of Object.values(PII)) {
        expect(body).not.toContain(secret);
      }
      expect(body).not.toContain(bayA.id);
    }
  });

  it('AUT-3432: WHEN tenant A has a day at the daily cap THEN its list drops the day and tenant B keeps it', async () => {
    const dbA = createTenantAwarePrisma(basePrisma, a.tenantId);
    const startsOf = async (fixture: Fixture) =>
      (
        (await getSlots(fixture.slug, fixture.typeId).expect(200)).body
          .slots as { startAt: string }[]
      ).map((slot) => slot.startAt);
    const taken = (await startsOf(a))[0];
    const dayOf = (iso: string) =>
      new Date(iso).toLocaleDateString('en-CA', { timeZone: 'Europe/Vienna' });
    await dbA.workshopOnlineBookingSettings.updateMany({
      where: { tenant_id: a.tenantId, site_id: a.siteId },
      data: { daily_online_cap: 1 },
    });
    const booking = await dbA.workshopBookingRequest.create({
      data: {
        tenant_id: a.tenantId,
        site_id: a.siteId,
        appointment_type_id: a.typeId,
        status: 'HELD',
        hold_expires_at: new Date(Date.now() + DAY_MS),
        customer_name: 'Cap Customer',
        email: 'cap@example.com',
        email_normalized: 'cap@example.com',
        plate: 'W-3432',
        plate_normalized: 'W3432',
        pending_expires_at: new Date(),
        scheduled_start_at: new Date(taken),
        scheduled_end_at: new Date(Date.parse(taken) + 60 * 60_000),
      },
    });
    try {
      const onDay = (starts: string[]) =>
        starts.filter((start) => dayOf(start) === dayOf(taken));
      expect(onDay(await startsOf(a))).toEqual([]);
      expect(onDay(await startsOf(b))).not.toEqual([]);
    } finally {
      await dbA.workshopBookingRequest.deleteMany({
        where: { id: booking.id, tenant_id: a.tenantId },
      });
      await dbA.workshopOnlineBookingSettings.updateMany({
        where: { tenant_id: a.tenantId, site_id: a.siteId },
        data: { daily_online_cap: 4 },
      });
    }
  });

  it('AUT-2153: WHEN a type requires an alignment rig THEN a window with only the lift free is not offered, and is once the rig is free', async () => {
    const c = await seedTenant(
      'aut2153c',
      `slots-c-${Date.now().toString(36)}`,
    );
    try {
      const db = createTenantAwarePrisma(basePrisma, c.tenantId);
      const lift = await db.bay.findFirstOrThrow({
        where: { tenant_id: c.tenantId, site_id: c.siteId },
      });
      await db.bay.update({ where: { id: lift.id }, data: { kind: 'LIFT' } });
      const rig = await db.bay.create({
        data: {
          tenant_id: c.tenantId,
          site_id: c.siteId,
          name: 'aut2153c Rig',
          kind: 'ALIGNMENT',
          sort_order: 1,
        },
      });
      const rigType = await db.workshopAppointmentType.create({
        data: {
          tenant_id: c.tenantId,
          name: 'aut2153c Alignment',
          default_duration_minutes: 60,
          is_online_bookable: true,
          required_bay_kind: 'ALIGNMENT',
        },
      });
      const first = (await getSlots(c.slug, c.typeId).expect(200)).body
        .slots[0] as { startAt: string; endAt: string };
      const startsOf = async (typeId: string) =>
        (
          (await getSlots(c.slug, typeId).expect(200)).body.slots as {
            startAt: string;
          }[]
        ).map((slot) => slot.startAt);

      const customer = await db.customer.create({
        data: {
          tenant_id: c.tenantId,
          first_name: 'Kind',
          last_name: 'Filter',
          email: `kind-${Date.now()}@test.com`,
          type: 'PRIVATE',
        },
      });
      const vehicle = await db.vehicle.create({
        data: {
          tenant_id: c.tenantId,
          customer_id: customer.id,
          make: 'Skoda',
          model: 'Fabia',
          year: 2020,
          plate: 'W-2153-1',
          vin: `VIN-2153-${Date.now()}`,
        },
      });
      const rigOrder = await db.workshopOrder.create({
        data: {
          tenant_id: c.tenantId,
          site_id: c.siteId,
          order_number: `WO-2153-${Date.now()}`,
          customer_id: customer.id,
          vehicle_id: vehicle.id,
          bay_id: rig.id,
          status: 'SCHEDULED',
          odometer: 1000,
          fuel_level: 50,
          scheduled_start_at: new Date(first.startAt),
          scheduled_end_at: new Date(first.endAt),
        },
      });

      // The lift is free, the rig is booked: the unrestricted type still has the window, the rig type does not.
      expect(await startsOf(c.typeId)).toContain(first.startAt);
      expect(await startsOf(rigType.id)).not.toContain(first.startAt);

      await db.workshopOrder.delete({ where: { id: rigOrder.id } });
      expect(await startsOf(rigType.id)).toContain(first.startAt);
    } finally {
      await cleanupTestTenantGraph(basePrisma, c.tenantId);
    }
  });

  it('AUT-1154: WHEN the public profile is read THEN it lists the workshop and bookable types only, and unknown slug and flag off are the same 404', async () => {
    const profileUrl = (slug: string) => `/api/public/online-booking/${slug}`;
    const res = await request(app.getHttpServer())
      .get(profileUrl(a.slug))
      .expect(200);
    expect(res.headers['cache-control']).toBe('no-store');
    expect(typeof res.body.workshopName).toBe('string');
    expect(res.body.appointmentTypes).toEqual([
      { id: a.typeId, name: 'aut1150a 60', durationMinutes: 60 },
    ]);
    for (const secret of Object.values(PII)) {
      expect(res.text).not.toContain(secret);
    }

    const unknown = await request(app.getHttpServer())
      .get(profileUrl('no-such-shop-1154'))
      .expect(404);
    const dbA = createTenantAwarePrisma(basePrisma, a.tenantId);
    await dbA.tenant.update({
      where: { id: a.tenantId },
      data: { online_booking_enabled: false },
    });
    const flagOff = await request(app.getHttpServer())
      .get(profileUrl(a.slug))
      .expect(404);
    expect(flagOff.body).toEqual(unknown.body);
    await dbA.tenant.update({
      where: { id: a.tenantId },
      data: { online_booking_enabled: true },
    });
  });

  it('WHEN there is no session THEN the public route answers and the staff settings route stays 401', async () => {
    await request(app.getHttpServer())
      .get('/api/online-booking/settings')
      .expect(401);
    await getSlots(a.slug, a.typeId).expect(200);
  });
});
