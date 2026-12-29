import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { OnlineBookingRequestService } from '../src/online-booking/online-booking-request.service.js';
import {
  OnlineBookingOtpDelivery,
  hashOtpCode,
  type OnlineBookingOtpMessage,
} from '../src/online-booking/online-booking-otp.js';
import { AuthService } from '../src/auth/auth.service.js';
import { DashboardRealtimeService } from '../src/dashboard-realtime/dashboard-realtime.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { WorkshopPlannerService } from '../src/workshop/workshop-planner.service.js';
import { zonedWallClockToUtc } from '../src/workshop/workshop-planner.time.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  clearCodeMailCounters,
  solveAltcha,
} from './helpers/online-booking-public.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { ThrottlerStorageService } from './support/throttler.shim.js';
import { teardownTestApp } from './test-lifecycle.js';

const CODE = '123456';
const TIME_ZONE = 'Europe/Vienna';

/** Records the codes the customer would receive by email. */
class CapturingOtpDelivery extends OnlineBookingOtpDelivery {
  readonly sent = new Map<string, OnlineBookingOtpMessage>();
  deliver(message: OnlineBookingOtpMessage): Promise<void> {
    this.sent.set(message.requestId, message);
    return Promise.resolve();
  }
}

/**
 * The `weekdays`-th weekday from two days ahead (so it clears the 24 h lead time), at a Vienna wall-clock time.
 * Each `weekdays` value is a distinct calendar day.
 */
function slotAt(weekdays: number, hour: number, minute = 0): Date {
  const day = new Date(Date.now() + 2 * 86_400_000);
  let remaining = weekdays;
  while (remaining > 0 || [0, 6].includes(day.getUTCDay())) {
    day.setUTCDate(day.getUTCDate() + 1);
    if (![0, 6].includes(day.getUTCDay())) {
      remaining -= 1;
    }
  }
  return zonedWallClockToUtc(
    TIME_ZONE,
    day.getUTCFullYear(),
    day.getUTCMonth() + 1,
    day.getUTCDate(),
    hour,
    minute,
  );
}

describe('Online booking requests, OTP, ALTCHA and holds (AUT-1151 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let tenantId: string;
  let siteId: string;
  let slug: string;
  let typeId: string;
  let delivery: CapturingOtpDelivery;
  let bayId: string;
  let adminToken: string;

  const api = (path: string) => `/api/public/online-booking/${slug}${path}`;

  function submitBody(altcha: string, email: string, plate: string) {
    return {
      altcha,
      appointmentTypeId: typeId,
      customerName: 'Max Muster',
      email,
      plate,
    };
  }

  /** A request that passed submit: pending, code known. Written directly so the per-IP submit limit never matters. */
  async function pendingRequest(
    email: string,
    plate: string,
    appointmentTypeId = typeId,
  ): Promise<string> {
    const id = randomUUID();
    await prisma.workshopBookingRequest.create({
      data: {
        id,
        tenant_id: tenantId,
        site_id: siteId,
        appointment_type_id: appointmentTypeId,
        // Unique: a same name would be a candidate on accept (AUT-3780).
        customer_name: `Max Muster ${id.slice(0, 8)}`,
        email,
        email_normalized: email.trim().toLowerCase(),
        plate,
        plate_normalized: plate.replace(/[\s-]+/g, '').toUpperCase(),
        otp_hash: hashOtpCode(id, CODE),
        otp_issued_at: new Date(),
        pending_expires_at: new Date(Date.now() + 15 * 60_000),
      },
    });
    return id;
  }

  function verify(
    requestId: string,
    slot: Date,
    key = `key-${randomUUID()}`,
    code = CODE,
  ) {
    return request(app.getHttpServer())
      .post(api(`/requests/${requestId}/verify`))
      .set('Idempotency-Key', key)
      .send({ code, slotStartAt: slot.toISOString() });
  }

  const holdCount = () =>
    prisma.workshopBookingRequest.count({
      where: { tenant_id: tenantId, status: 'HELD' },
    });

  async function freeSlotStarts(
    around: Date,
    durationMinutes: number,
  ): Promise<number[]> {
    return runWithTenantContext(
      tenantId,
      async () => {
        const planner = app.get(WorkshopPlannerService);
        const result = await planner.listAvailableSlots({
          tenantId,
          siteId,
          from: new Date(around.getTime() - 3_600_000).toISOString(),
          to: new Date(around.getTime() + 86_400_000).toISOString(),
          durationMinutes,
        });
        return result.slots.map((slot) => slot.startAt.getTime());
      },
      { userId: tenant.firebaseUid, activeSiteId: siteId },
    );
  }

  beforeAll(async () => {
    delivery = new CapturingOtpDelivery();
    app = await createE2eApp(
      (builder) =>
        builder.overrideProvider(OnlineBookingOtpDelivery).useValue(delivery),
      { productionErrorFilter: true },
    );
    basePrisma = app.get(PrismaService);
    await clearCodeMailCounters(app);
    tenant = await createTestTenant(basePrisma, 'aut1151');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    slug = `aut1151-${randomUUID().slice(0, 8)}`;

    await prisma.tenant.update({
      where: { id: tenantId },
      data: { online_booking_enabled: true },
    });
    await prisma.workshopOnlineBookingSettings.create({
      data: { tenant_id: tenantId, site_id: siteId, public_slug: slug },
    });
    const type = await prisma.workshopAppointmentType.create({
      data: {
        tenant_id: tenantId,
        name: 'Hour',
        default_duration_minutes: 60,
        is_online_bookable: true,
      },
    });
    typeId = type.id;
    bayId = (
      await prisma.bay.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          name: 'Bay 1',
          sort_order: 1,
        },
      })
    ).id;
    adminToken = createTestAuthToken(app.get(AuthService), tenant);
  });

  beforeEach(() => {
    // The public verify route allows 20 calls per hour and IP; this spec makes more across its scenarios.
    app.get(ThrottlerStorageService).reset();
  });

  afterAll(async () => {
    if (tenantId) {
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  it('Scenario 1: WHEN a verified customer posts a free slot THEN a hold exists, no order exists and the slot is not free', async () => {
    const slot = slotAt(3, 10);
    expect(await freeSlotStarts(slot, 60)).toContain(slot.getTime());

    const altcha = await solveAltcha(app, api('/altcha-challenge'));
    const submitted = await request(app.getHttpServer())
      .post(api('/requests'))
      .send(submitBody(altcha, 'one@example.com', 'W 111 AA'))
      .expect(202);
    const requestId = (submitted.body as { requestId: string }).requestId;
    const code = delivery.sent.get(requestId)?.code;
    expect(code).toMatch(/^\d{6}$/);
    expect(await holdCount()).toBe(0);

    const emit = jest.spyOn(
      app.get(DashboardRealtimeService),
      'emitEntityUpdated',
    );
    let res: request.Response;
    try {
      res = await verify(requestId, slot, 'key-scenario-one', code).expect(200);
      // AUT-1885: a new hold reaches open lists without a reload.
      expect(emit).toHaveBeenCalledWith(
        tenantId,
        expect.objectContaining({
          type: 'WORKSHOP_BOOKING_REQUEST',
          action: 'CREATED',
          entityId: requestId,
          status: 'HELD',
        }),
      );
    } finally {
      emit.mockRestore();
    }
    expect(res.body).toMatchObject({
      requestId,
      status: 'HELD',
      slotStartAt: slot.toISOString(),
    });
    expect(res.headers['cache-control']).toBe('no-store');
    expect(res.body).not.toHaveProperty('bayId');
    expect(await holdCount()).toBe(1);
    expect(
      await prisma.workshopOrder.count({ where: { tenant_id: tenantId } }),
    ).toBe(0);
    expect(await freeSlotStarts(slot, 60)).not.toContain(slot.getTime());
  });

  it('Scenario 2: WHEN two parallel POSTs target the same bay and time THEN one returns the hold and the other 409', async () => {
    const slot = slotAt(4, 10);
    const first = await pendingRequest('par1@example.com', 'W 201 AA');
    const second = await pendingRequest('par2@example.com', 'W 202 AA');
    const before = await holdCount();

    const [a, b] = await Promise.all([
      verify(first, slot),
      verify(second, slot),
    ]);

    expect([a.status, b.status].sort()).toEqual([200, 409]);
    const loser = a.status === 409 ? a : b;
    expect(loser.body.code).toBe('ONLINE_BOOKING_SLOT_TAKEN');
    expect(await holdCount()).toBe(before + 1);
  });

  it('Scenario 3: WHEN the same key is retried with the same payload THEN the first hold returns and no second row exists', async () => {
    const slot = slotAt(5, 10);
    const id = await pendingRequest('retry@example.com', 'W 301 AA');
    const first = await verify(id, slot, 'key-scenario-three').expect(200);
    const before = await holdCount();
    const again = await verify(id, slot, 'key-scenario-three').expect(200);
    expect(again.body).toEqual(first.body);
    expect(await holdCount()).toBe(before);
    expect(
      await prisma.workshopBookingRequestIdempotency.count({
        where: { tenant_id: tenantId, key: 'key-scenario-three' },
      }),
    ).toBe(1);

    const other = await verify(id, slotAt(5, 14), 'key-scenario-three').expect(
      409,
    );
    expect(other.body.code).toBe('ONLINE_BOOKING_IDEMPOTENCY_CONFLICT');
    expect(await holdCount()).toBe(before);
  });

  it('Scenario 4: WHEN a third hold is attempted for the same email or plate THEN it is rejected client-safe', async () => {
    const email = 'person@example.com';
    for (const [day, plate] of [
      [6, 'W 401 AA'],
      [7, 'W 402 AA'],
    ] as const) {
      const id = await pendingRequest(email, plate);
      await verify(id, slotAt(day, 10)).expect(200);
    }
    const third = await pendingRequest(email, 'W 403 AA');
    const byEmail = await verify(third, slotAt(8, 10)).expect(409);
    expect(byEmail.body.code).toBe('ONLINE_BOOKING_CONTACT_WORKSHOP');

    const samePlate = await pendingRequest('plate@example.com', 'W 402-AA');
    const byPlate = await verify(samePlate, slotAt(8, 12)).expect(200);
    expect(byPlate.body.status).toBe('HELD');
    const plateThree = await pendingRequest('plate2@example.com', 'w 402 aa');
    const rejected = await verify(plateThree, slotAt(9, 10)).expect(409);
    expect(rejected.body.code).toBe('ONLINE_BOOKING_CONTACT_WORKSHOP');
  });

  it('Scenario 5: WHEN the daily cap is reached THEN a further post is rejected and holds still occupy the bay', async () => {
    await prisma.workshopOnlineBookingSettings.updateMany({
      where: { tenant_id: tenantId, site_id: siteId },
      data: { daily_online_cap: 1 },
    });
    try {
      const day = 12;
      const first = await pendingRequest('cap1@example.com', 'W 501 AA');
      await verify(first, slotAt(day, 10)).expect(200);
      const second = await pendingRequest('cap2@example.com', 'W 502 AA');
      const capped = await verify(second, slotAt(day, 13)).expect(409);
      expect(capped.body.code).toBe('ONLINE_BOOKING_DAY_FULL');
    } finally {
      await prisma.workshopOnlineBookingSettings.updateMany({
        where: { tenant_id: tenantId, site_id: siteId },
        data: { daily_online_cap: 4 },
      });
    }

    const held = slotAt(12, 10);
    const customer = await prisma.customer.create({
      data: {
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
        tenant_id: tenantId,
        first_name: 'Staff',
        last_name: 'Booker',
        email: `staff-${randomUUID()}@example.com`,
        type: 'PRIVATE',
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customer.id,
        make: 'VW',
        model: 'Golf',
        year: 2021,
        vin: `VIN-${randomUUID()}`,
      },
    });
    const staff = await request(app.getHttpServer())
      .post('/api/workshop/orders')
      .set('Authorization', `Bearer ${adminToken}`)
      .send({
        customerId: customer.id,
        vehicleId: vehicle.id,
        status: 'SCHEDULED',
        bayId,
        scheduledStartAt: new Date(held.getTime() + 15 * 60_000).toISOString(),
        scheduledEndAt: new Date(held.getTime() + 45 * 60_000).toISOString(),
      })
      .expect(409);
    expect(staff.body.message).toMatch(/online booking request/);
  });

  it('AUT-2181: WHEN staff change the rules THEN the public profile and the booking check use them at once', async () => {
    const patchRules = (data: Record<string, number>) =>
      request(app.getHttpServer())
        .patch('/api/online-booking/settings')
        .set('Authorization', `Bearer ${adminToken}`)
        .send(data)
        .expect(200);
    const slot = slotAt(15, 10);
    const before = await holdCount();

    await patchRules({ minLeadHours: 720, holdTtlHours: 12 });
    try {
      const profile = await request(app.getHttpServer())
        .get(api(''))
        .expect(200);
      expect(profile.body).toMatchObject({
        minLeadHours: 720,
        holdTtlHours: 12,
      });
      const tooSoon = await pendingRequest('lead1@example.com', 'W 701 AA');
      const rejected = await verify(tooSoon, slot).expect(409);
      expect(rejected.body.code).toBe('ONLINE_BOOKING_SLOT_TAKEN');
      expect(await holdCount()).toBe(before);
    } finally {
      await patchRules({ minLeadHours: 24, holdTtlHours: 24 });
    }

    const profile = await request(app.getHttpServer()).get(api('')).expect(200);
    expect(profile.body).toMatchObject({ minLeadHours: 24, holdTtlHours: 24 });
    const allowed = await pendingRequest('lead2@example.com', 'W 702 AA');
    await verify(allowed, slot).expect(200);
  });

  it('AUT-2516 / anti-criterion: WHEN the list is compared with verify THEN every listed slot verifies and a window the rules exclude lists nothing that verify accepts', async () => {
    const patchRules = (data: Record<string, number>) =>
      request(app.getHttpServer())
        .patch('/api/online-booking/settings')
        .set('Authorization', `Bearer ${adminToken}`)
        .send(data)
        .expect(200);
    const listWindow = async (around: Date) => {
      const res = await request(app.getHttpServer())
        .get(api('/slots'))
        .query({
          appointmentTypeId: typeId,
          from: new Date(around.getTime() - 3_600_000).toISOString(),
          to: new Date(around.getTime() + 86_400_000).toISOString(),
        })
        .expect(200);
      return (res.body.slots as { startAt: string }[]).map(
        (slot) => new Date(slot.startAt),
      );
    };

    // Default limits: the earliest listed slot is accepted by verify.
    const listed = await listWindow(slotAt(26, 10));
    expect(listed.length).toBeGreaterThan(0);
    const accepted = await pendingRequest('cmp1@example.com', 'W 801 AA');
    await verify(accepted, listed[0]).expect(200);

    // A lead time that rules out the window: the list is empty and verify refuses the same start.
    const excluded = slotAt(6, 10);
    await patchRules({ minLeadHours: 720 });
    try {
      expect(await listWindow(excluded)).toEqual([]);
      const refused = await pendingRequest('cmp2@example.com', 'W 802 AA');
      const rejected = await verify(refused, excluded).expect(409);
      expect(rejected.body.code).toBe('ONLINE_BOOKING_SLOT_TAKEN');
    } finally {
      await patchRules({ minLeadHours: 24 });
    }
  });

  it('Scenario 6 / anti-criterion: WHEN ALTCHA or the code is missing or wrong THEN no hold is written and the slot stays free', async () => {
    const slot = slotAt(10, 10);
    const before = await holdCount();
    const requests = await prisma.workshopBookingRequest.count({
      where: { tenant_id: tenantId },
    });

    const noAltcha = await request(app.getHttpServer())
      .post(api('/requests'))
      .send({ ...submitBody('', 'x@example.com', 'W 601 AA') })
      .expect(400);
    expect(noAltcha.body.code).toBe('VALIDATION_FAILED');
    expect(
      (noAltcha.body.field_issues as { field: string }[]).map((i) => i.field),
    ).toContain('altcha');
    expect(noAltcha.body.code).not.toBe('ONLINE_BOOKING_CAPTCHA_INVALID');
    const forged = await request(app.getHttpServer())
      .post(api('/requests'))
      .send(
        submitBody(
          Buffer.from(
            JSON.stringify({
              algorithm: 'SHA-256',
              challenge: 'x',
              number: 1,
              salt: 'y?expires=9999999999',
              signature: 'z',
            }),
          ).toString('base64'),
          'x@example.com',
          'W 601 AA',
        ),
      )
      .expect(400);
    expect(forged.body.code).toBe('ONLINE_BOOKING_CAPTCHA_INVALID');

    const altcha = await solveAltcha(app, api('/altcha-challenge'));
    await request(app.getHttpServer())
      .post(api('/requests'))
      .send(submitBody(altcha, 'x@example.com', 'W 601 AA'))
      .expect(202);
    await request(app.getHttpServer())
      .post(api('/requests'))
      .send(submitBody(altcha, 'x@example.com', 'W 601 AA'))
      .expect(400);

    const id = await pendingRequest('wrong@example.com', 'W 602 AA');
    const wrong = await verify(id, slot, undefined, '000000').expect(400);
    expect(wrong.body.code).toBe('ONLINE_BOOKING_OTP_INVALID');
    await request(app.getHttpServer())
      .post(api(`/requests/${id}/verify`))
      .send({ code: CODE, slotStartAt: slot.toISOString() })
      .expect(400);

    expect(await holdCount()).toBe(before);
    expect(
      await prisma.workshopBookingRequest.count({
        where: { tenant_id: tenantId },
      }),
    ).toBe(requests + 2);
    expect(await freeSlotStarts(slot, 60)).toContain(slot.getTime());
  });

  it('Flag off or unknown slug is a 404, not a hold', async () => {
    const altcha = await solveAltcha(app, api('/altcha-challenge'));
    await request(app.getHttpServer())
      .post('/api/public/online-booking/no-such-slug/requests')
      .send(submitBody(altcha, 'n@example.com', 'W 701 AA'))
      .expect(404);

    const id = await pendingRequest('off@example.com', 'W 702 AA');
    await prisma.tenant.update({
      where: { id: tenantId },
      data: { online_booking_enabled: false },
    });
    try {
      const off = await verify(id, slotAt(11, 10)).expect(404);
      const unknown = await request(app.getHttpServer())
        .post(`/api/public/online-booking/unknown-slug/requests/${id}/verify`)
        .set('Idempotency-Key', 'key-unknown-slug')
        .send({ code: CODE, slotStartAt: slotAt(11, 10).toISOString() })
        .expect(404);
      expect(off.body).toEqual({ ...unknown.body, path: off.body.path });
      await request(app.getHttpServer())
        .get(api('/altcha-challenge'))
        .expect(404);
    } finally {
      await prisma.tenant.update({
        where: { id: tenantId },
        data: { online_booking_enabled: true },
      });
    }
    const row = await prisma.workshopBookingRequest.findFirstOrThrow({
      where: { id },
    });
    expect(row.status).toBe('PENDING_VERIFICATION');
  });

  it('AUT-2153: WHEN the type requires an alignment rig THEN a hold fails while only another bay is free and lands on the rig once it exists', async () => {
    const rigType = await prisma.workshopAppointmentType.create({
      data: {
        tenant_id: tenantId,
        name: 'Alignment',
        default_duration_minutes: 60,
        is_online_bookable: true,
        required_bay_kind: 'ALIGNMENT',
      },
    });
    const slot = slotAt(14, 10);
    const rejected = await pendingRequest(
      'rig1@example.com',
      'W 601 AA',
      rigType.id,
    );

    const res = await verify(rejected, slot).expect(409);
    expect(res.body.code).toBe('ONLINE_BOOKING_SLOT_TAKEN');

    const rig = await prisma.bay.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        name: 'Rig 1',
        kind: 'ALIGNMENT',
        sort_order: 2,
      },
    });
    const accepted = await pendingRequest(
      'rig2@example.com',
      'W 602 AA',
      rigType.id,
    );
    await verify(accepted, slot).expect(200);

    const held = await prisma.workshopBookingRequest.findFirstOrThrow({
      where: { id: accepted, tenant_id: tenantId },
    });
    expect(held.bay_id).toBe(rig.id);
    expect(held.bay_id).not.toBe(bayId);
  });

  it('AUT-3842: WHEN the type requires no bay kind THEN the hold takes a lift before an earlier listed wash bay', async () => {
    const extra = (name: string, kind: 'LIFT' | 'WASH', sort_order: number) =>
      prisma.bay.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          name,
          kind,
          sort_order,
        },
      });
    const wash = await extra('Wash 3842', 'WASH', 0);
    const lift = await extra('Lift 3842', 'LIFT', 9);
    try {
      const id = await pendingRequest('lift3842@example.com', 'W 603 AA');

      await verify(id, slotAt(16, 10)).expect(200);

      const held = await prisma.workshopBookingRequest.findFirstOrThrow({
        where: { id, tenant_id: tenantId },
      });
      expect(held.bay_id).toBe(lift.id);
    } finally {
      // The hold points at the lift, so both bays are switched off instead of deleted.
      await prisma.bay.updateMany({
        where: { tenant_id: tenantId, id: { in: [wash.id, lift.id] } },
        data: { is_active: false },
      });
    }
  });

  describe('AUT-3781: accepted requests count through their order', () => {
    const staffPost = (path: string, body: object = {}) =>
      request(app.getHttpServer())
        .post(path)
        .set('Authorization', `Bearer ${adminToken}`)
        .send(body);
    const setLimits = (data: {
      daily_online_cap?: number;
      online_share_percent?: number;
    }) =>
      prisma.workshopOnlineBookingSettings.updateMany({
        where: { tenant_id: tenantId, site_id: siteId },
        data,
      });
    let serial = 0;

    /** A verified hold for a new person and plate. */
    async function hold(slot: Date, plate?: string) {
      serial += 1;
      const id = await pendingRequest(
        `aut3781-${serial}@example.com`,
        plate ?? `W 9${serial} ZZ`,
      );
      return { id, res: await verify(id, slot) };
    }

    async function accept(requestId: string, body: object = {}) {
      const res = await staffPost(
        `/api/online-booking/requests/${requestId}/accept`,
        body,
      ).expect(200);
      return (res.body as { orderId: string }).orderId;
    }

    async function booked(slot: Date): Promise<string> {
      const { id, res } = await hold(slot);
      expect(res.status).toBe(200);
      return accept(id);
    }

    const cancel = (orderId: string) =>
      staffPost(`/api/workshop/orders/${orderId}/cancel`)
        .send({ reason: 'DUPLICATE' })
        .expect(200);

    async function expectFull(slot: Date) {
      const { res } = await hold(slot);
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('ONLINE_BOOKING_DAY_FULL');
    }

    async function expectBookable(slot: Date) {
      const { res } = await hold(slot);
      expect(res.status).toBe(200);
    }

    afterEach(async () => {
      await setLimits({ daily_online_cap: 4, online_share_percent: 50 });
    });

    it('WHEN four accepted online appointments of a day are cancelled THEN a fifth customer can book that day', async () => {
      await setLimits({ online_share_percent: 100 });
      const orders: string[] = [];
      for (const hour of [9, 10, 11, 14]) {
        orders.push(await booked(slotAt(17, hour)));
      }
      await expectFull(slotAt(17, 15));

      for (const orderId of orders) {
        await cancel(orderId);
      }

      await expectBookable(slotAt(17, 15));
    });

    it('WHEN an accepted appointment is moved THEN it counts on the new day and frees the old one', async () => {
      await setLimits({ daily_online_cap: 1 });
      const orderId = await booked(slotAt(18, 10));
      const moved = slotAt(19, 10);

      await request(app.getHttpServer())
        .patch(`/api/workshop/orders/${orderId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          scheduledStartAt: moved.toISOString(),
          scheduledEndAt: new Date(moved.getTime() + 3_600_000).toISOString(),
        })
        .expect(200);

      await expectFull(slotAt(19, 14));
      await expectBookable(slotAt(18, 14));
    });

    it('WHEN a request is added to an existing order THEN it does not count on the released wish day', async () => {
      await setLimits({ daily_online_cap: 1 });
      const customer = await prisma.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: 'Attach',
          last_name: 'Target',
          type: 'PRIVATE',
          address_street: 'Teststraße 1',
          address_zip: '1010',
          address_city: 'Wien',
          address_country: 'AT',
        },
      });
      const vehicle = await prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          customer_id: customer.id,
          make: 'VW',
          model: 'Golf',
          year: 2021,
          plate: 'W 990 AT',
          plate_normalized: 'W990AT',
          vin: `VIN-${randomUUID()}`,
        },
      });
      const existing = slotAt(21, 10);
      const order = await staffPost('/api/workshop/orders', {
        customerId: customer.id,
        vehicleId: vehicle.id,
        status: 'SCHEDULED',
        bayId,
        scheduledStartAt: existing.toISOString(),
        scheduledEndAt: new Date(existing.getTime() + 3_600_000).toISOString(),
      }).expect(201);
      const { id, res } = await hold(slotAt(20, 10), 'W 990 AT');
      expect(res.status).toBe(200);

      await accept(id, {
        attachToOrderId: (order.body as { id: string }).id,
        confirmOtherRequester: true,
      });

      await expectBookable(slotAt(20, 14));
    });

    it('WHEN the online share of a day is used by an accepted appointment THEN cancelling it frees the minutes', async () => {
      // 15 % of one bay's opening day holds one 60-minute appointment, not two. An earlier case adds a second bay.
      await prisma.bay.updateMany({
        where: { tenant_id: tenantId, id: { not: bayId } },
        data: { is_active: false },
      });
      await setLimits({ online_share_percent: 15 });
      const orderId = await booked(slotAt(22, 10));
      await expectFull(slotAt(22, 14));

      await cancel(orderId);

      await expectBookable(slotAt(22, 14));
    });
  });

  describe('AUT-3432: full days', () => {
    const rules = (data: {
      daily_online_cap?: number;
      online_share_percent?: number;
    }) =>
      prisma.workshopOnlineBookingSettings.updateMany({
        where: { tenant_id: tenantId, site_id: siteId },
        data,
      });

    /** Listed starts of one local day. */
    async function listedOn(day: Date): Promise<number[]> {
      const res = await request(app.getHttpServer())
        .get(api('/slots'))
        .query({
          appointmentTypeId: typeId,
          from: new Date(day.getTime() - 12 * 3_600_000).toISOString(),
          to: new Date(day.getTime() + 12 * 3_600_000).toISOString(),
        })
        .expect(200);
      const dayOf = (date: Date) =>
        date.toLocaleDateString('en-CA', { timeZone: TIME_ZONE });
      return (res.body.slots as { startAt: string }[])
        .map((slot) => new Date(slot.startAt))
        .filter((start) => dayOf(start) === dayOf(day))
        .map((start) => start.getTime());
    }

    // Holds of the earlier cases stay open; keep the open-hold limit out of the way.
    const openHolds = (max_open_holds: number) =>
      prisma.workshopOnlineBookingSettings.updateMany({
        where: { tenant_id: tenantId, site_id: siteId },
        data: { max_open_holds },
      });

    beforeAll(async () => {
      await openHolds(200);
    });

    afterAll(async () => {
      await openHolds(20);
    });

    afterEach(async () => {
      await rules({ daily_online_cap: 4, online_share_percent: 50 });
    });

    it('WHEN the cap is 1 and two customers verify the same day at once THEN one gets the hold, the other DAY_FULL, and the list drops the day', async () => {
      const day = slotAt(24, 10);
      await rules({ daily_online_cap: 1 });
      expect(await listedOn(day)).toContain(day.getTime());
      const first = await pendingRequest('full1@example.com', 'W 801 AA');
      const second = await pendingRequest('full2@example.com', 'W 802 AA');

      const answers = await Promise.all([
        verify(first, day),
        verify(second, slotAt(24, 13)),
      ]);

      expect(answers.map((a) => a.status).sort()).toEqual([200, 409]);
      const lost = answers[0].status === 409 ? first : second;
      expect(answers.find((a) => a.status === 409)?.body.code).toBe(
        'ONLINE_BOOKING_DAY_FULL',
      );
      expect(await listedOn(day)).toEqual([]);
      // The request stays open: the same code books another day.
      await verify(lost, slotAt(25, 10)).expect(200);
    });

    it('WHEN the online share of a day is used up THEN the list drops the day, like verify', async () => {
      const day = slotAt(27, 10);
      const first = await pendingRequest('share1@example.com', 'W 811 AA');
      await verify(first, day).expect(200);
      expect(await listedOn(day)).not.toEqual([]);

      // 10 % of the bookable minutes of one or two bays is below two bookings of 60 minutes.
      await rules({ online_share_percent: 10 });

      expect(await listedOn(day)).toEqual([]);
      const second = await pendingRequest('share2@example.com', 'W 812 AA');
      const res = await verify(second, slotAt(27, 13)).expect(409);
      expect(res.body.code).toBe('ONLINE_BOOKING_DAY_FULL');
    });
  });

  it('AUT-3805: WHEN the hold would end on a closed day THEN it runs until 09:30 on the next working day of this site only', async () => {
    const localDate = (at: Date) =>
      new Intl.DateTimeFormat('en-CA', { timeZone: TIME_ZONE }).format(at);
    const weekend = (day: string) => [0, 6].includes(new Date(day).getUTCDay());
    const closedDay = localDate(new Date(Date.now() + 24 * 3_600_000));
    const next = new Date(closedDay);
    do {
      next.setUTCDate(next.getUTCDate() + 1);
    } while (weekend(localDate(next)));
    const main = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId, id: siteId },
    });
    const otherSite = await prisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: main.legal_entity_id,
        code: 'A3805',
        name: 'AUT-3805 other site',
      },
    });
    // The fixture opens Saturday mornings; close them so the next opening is a weekday at 07:30.
    const saturday = { tenant_id: tenantId, site_id: siteId, weekday: 6 };
    const before = await prisma.workshopOpeningHour.findFirstOrThrow({
      where: saturday,
    });
    await prisma.workshopOpeningHour.updateMany({
      where: saturday,
      data: { is_closed: true },
    });
    // The other site is closed on the expected day; that must not move this site's hold.
    await prisma.workshopHoliday.createMany({
      data: [
        { site_id: siteId, observed_on: new Date(closedDay) },
        { site_id: otherSite.id, observed_on: next },
      ].map((row) => ({ ...row, tenant_id: tenantId, name: 'Closed' })),
    });
    try {
      const id = await pendingRequest('hold-3805@example.com', 'W 3805 AA');
      const res = await verify(id, slotAt(19, 15)).expect(200);
      expect((res.body as { holdExpiresAt: string }).holdExpiresAt).toBe(
        zonedWallClockToUtc(
          TIME_ZONE,
          next.getUTCFullYear(),
          next.getUTCMonth() + 1,
          next.getUTCDate(),
          9,
          30,
        ).toISOString(),
      );
    } finally {
      await prisma.workshopHoliday.deleteMany({
        where: { tenant_id: tenantId, name: 'Closed' },
      });
      await prisma.workshopOpeningHour.updateMany({
        where: saturday,
        data: { is_closed: before.is_closed },
      });
    }
  });

  it('AUT-3440: WHEN 5 hours are held at 08:00 with a 12-13 break THEN the hold ends at 14:00', async () => {
    const long = await prisma.workshopAppointmentType.create({
      data: {
        tenant_id: tenantId,
        name: 'Five hours',
        default_duration_minutes: 300,
        is_online_bookable: true,
      },
    });
    await prisma.workshopOpeningHour.updateMany({
      where: { tenant_id: tenantId, site_id: siteId, is_closed: false },
      data: { break_start: '12:00', break_end: '13:00' },
    });
    // Five hours are more than the default online share of one bay's day.
    await prisma.workshopOnlineBookingSettings.updateMany({
      where: { tenant_id: tenantId, site_id: siteId },
      data: { online_share_percent: 100 },
    });
    const slot = slotAt(20, 8);
    expect(await freeSlotStarts(slot, 300)).toContain(slot.getTime());

    const id = await pendingRequest('long@example.com', 'W 901 AA', long.id);
    const res = await verify(id, slot).expect(200);

    expect(res.body.slotEndAt).toBe(slotAt(20, 14).toISOString());
  });

  it('AUT-3807: WHEN staff accept with corrected values THEN the new customer and vehicle carry them in the tenant', async () => {
    // Holds of the earlier cases stay open; keep the open-hold limit out of the way.
    const openHolds = (max_open_holds: number) =>
      prisma.workshopOnlineBookingSettings.updateMany({
        where: { tenant_id: tenantId, site_id: siteId },
        data: { max_open_holds },
      });
    await openHolds(200);
    const id = await pendingRequest('typo@example.com', 'W 380 ZZ');
    await verify(id, slotAt(16, 10)).expect(200);
    await openHolds(20);
    const post = (body: object) =>
      request(app.getHttpServer())
        .post(`/api/online-booking/requests/${id}/accept`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send(body);

    const refused = await post({
      createCustomer: true,
      newCustomer: { email: 'nope' },
    }).expect(400);
    expect(refused.body.code).toBe('CUSTOMER_VALIDATION_FAILED');

    const res = await post({
      createCustomer: true,
      newCustomer: { firstName: 'Maxi', phone: '0660 3807380' },
      newVehicle: { plate: 'w 381 zz' },
    }).expect(200);

    const order = await prisma.workshopOrder.findFirstOrThrow({
      where: {
        id: (res.body as { orderId: string }).orderId,
        tenant_id: tenantId,
      },
      include: { customer: true, vehicle: true },
    });
    expect(order.customer).toMatchObject({
      tenant_id: tenantId,
      first_name: 'Maxi',
      // Not corrected: the requested last name stays (pendingRequest makes it unique).
      last_name: id.slice(0, 8),
      phone: '0660 3807380',
      email: 'typo@example.com',
    });
    expect(order.vehicle).toMatchObject({
      tenant_id: tenantId,
      plate: 'W 381 ZZ',
      plate_normalized: 'W381ZZ',
    });
    expect(order.callback_phone).toBeNull();
  });
});
