import { INestApplication } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import request from 'supertest';
import { OnlineBookingMailBrakes } from '../src/online-booking/online-booking-mail-brakes.js';
import { OnlineBookingRequestExpiryService } from '../src/online-booking/online-booking-request-expiry.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SystemPrismaService } from '../src/prisma/system-prisma.service.js';
import { zonedWallClockToUtc } from '../src/workshop/workshop-planner.time.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { ThrottlerStorageService } from './support/throttler.shim.js';
import { teardownTestApp } from './test-lifecycle.js';

type Workshop = {
  tenantId: string;
  siteId: string;
  slug: string;
  typeId: string;
  prisma: PrismaService;
};

/** The next weekday at least three days ahead, 10:00 Vienna: clears the 24 h lead time. */
function slot(): Date {
  const day = new Date(Date.now() + 3 * 86_400_000);
  while ([0, 6].includes(day.getUTCDay())) {
    day.setUTCDate(day.getUTCDate() + 1);
  }
  return zonedWallClockToUtc(
    'Europe/Vienna',
    day.getUTCFullYear(),
    day.getUTCMonth() + 1,
    day.getUTCDate(),
    10,
    0,
  );
}

/** A fresh address per scenario: the recipient counters are platform-wide and outlive the tenant. */
const address = () => `brake-${randomUUID().slice(0, 12)}@example.com`;

describe('Online booking code mail brakes (AUT-3783 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let own: Workshop;
  let other: Workshop;

  const api = (workshop: Workshop, path: string) =>
    `/api/public/online-booking/${workshop.slug}${path}`;

  async function createWorkshop(name: string): Promise<Workshop> {
    const { tenantId } = await createTestTenant(basePrisma, name);
    const prisma = createTenantAwarePrisma(basePrisma, tenantId);
    const siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const slug = `${name}-${randomUUID().slice(0, 8)}`;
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
    await prisma.bay.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        name: 'Bay 1',
        sort_order: 1,
      },
    });
    return { tenantId, siteId, slug, typeId: type.id, prisma };
  }

  async function solveAltcha(workshop: Workshop): Promise<string> {
    const res = await request(app.getHttpServer())
      .get(api(workshop, '/altcha-challenge'))
      .expect(200);
    const { challenge, salt, signature, maxnumber } = res.body as {
      challenge: string;
      salt: string;
      signature: string;
      maxnumber: number;
    };
    for (let number = 0; number <= maxnumber; number += 1) {
      if (
        createHash('sha256').update(`${salt}${number}`).digest('hex') ===
        challenge
      ) {
        return Buffer.from(
          JSON.stringify({
            algorithm: 'SHA-256',
            challenge,
            number,
            salt,
            signature,
          }),
        ).toString('base64');
      }
    }
    throw new Error('challenge not solvable');
  }

  async function submit(
    email: string,
    workshop = own,
    ip = '203.0.113.10',
  ): Promise<string> {
    const altcha = await solveAltcha(workshop);
    const res = await request(app.getHttpServer())
      .post(api(workshop, '/requests'))
      .set('X-Forwarded-For', ip)
      .send({
        altcha,
        appointmentTypeId: workshop.typeId,
        customerName: 'Max Muster',
        email,
        plate: 'W 3783 AA',
      })
      .expect(202);
    expect(Object.keys(res.body as object)).toEqual(['requestId']);
    return (res.body as { requestId: string }).requestId;
  }

  const resend = (requestId: string) =>
    request(app.getHttpServer()).post(
      api(own, `/requests/${requestId}/resend-code`),
    );

  const ageCode = (requestId: string) =>
    own.prisma.workshopBookingRequest.update({
      where: { id: requestId },
      data: { otp_issued_at: new Date(Date.now() - 61_000) },
    });

  const mails = (email: string, workshop = own) =>
    workshop.prisma.notificationOutbox.findMany({
      where: {
        tenant_id: workshop.tenantId,
        event_type: 'ONLINE_BOOKING_OTP',
        recipient_email: { equals: email, mode: 'insensitive' },
      },
      orderBy: { createdAt: 'asc' },
    });

  const storedCount = (workshop: Workshop) =>
    workshop.prisma.workshopBookingRequest.count({
      where: { tenant_id: workshop.tenantId },
    });

  async function fillPending(workshop: Workshop, rows: number): Promise<void> {
    await workshop.prisma.workshopBookingRequest.createMany({
      data: Array.from({ length: rows }, (_, index) => ({
        tenant_id: workshop.tenantId,
        site_id: workshop.siteId,
        appointment_type_id: workshop.typeId,
        customer_name: 'Max Muster',
        email: `fill-${index}@example.com`,
        email_normalized: `fill-${index}@example.com`,
        plate: 'W 1 AA',
        plate_normalized: 'W1AA',
        pending_expires_at: new Date(Date.now() + 15 * 60_000),
      })),
    });
  }

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    // Lets a test name the client IP, as the reverse proxy does in production.
    (
      app.getHttpAdapter().getInstance() as { set(k: string, v: number): void }
    ).set('trust proxy', 1);
    basePrisma = app.get(PrismaService);
    own = await createWorkshop('aut3783');
    other = await createWorkshop('aut3783b');
  });

  beforeEach(() => {
    app.get(ThrottlerStorageService).reset();
  });

  afterAll(async () => {
    for (const workshop of [own, other]) {
      if (workshop) {
        await cleanupTestTenantGraph(basePrisma, workshop.tenantId);
      }
    }
    await teardownTestApp(app, basePrisma);
  });

  it('WHEN 12 requests from two IPs name one address THEN all answer 202 and only 5 mails exist', async () => {
    const email = address();
    const ids: string[] = [];
    for (let n = 0; n < 12; n += 1) {
      // The spelling of the address does not open a new budget.
      ids.push(
        await submit(
          n % 2 ? email.toUpperCase() : email,
          own,
          n < 6 ? '203.0.113.1' : '198.51.100.2',
        ),
      );
    }

    expect(await mails(email)).toHaveLength(5);
    const rows = await own.prisma.workshopBookingRequest.findMany({
      where: { tenant_id: own.tenantId, id: { in: ids } },
      select: { otp_suppressed: true },
    });
    expect(rows).toHaveLength(12);
    expect(rows.filter((row) => row.otp_suppressed)).toHaveLength(7);

    // The cap holds for every workshop on the platform.
    await submit(email, other);
    expect(await mails(email, other)).toHaveLength(0);

    const counters = await app
      .get(SystemPrismaService)
      .publicRateLimitCounter.findMany({
        where: { scope: { startsWith: 'online-booking-otp:' } },
      });
    expect(counters.length).toBeGreaterThan(0);
    for (const counter of counters) {
      expect(counter.key).toMatch(/^[0-9a-f]{64}$/);
    }
  });

  it('WHEN an address had 10 mails in a day THEN no more until the day is over', async () => {
    const brakes = app.get(OnlineBookingMailBrakes);
    const email = address();
    const start = Date.now();
    const take = async (afterMs: number, times: number) => {
      const results: boolean[] = [];
      for (let n = 0; n < times; n += 1) {
        results.push(
          await brakes.takeRecipientMail(email, new Date(start + afterMs)),
        );
      }
      return results;
    };
    const hour = 3_600_000;

    expect(await take(0, 6)).toEqual([true, true, true, true, true, false]);
    expect(await take(hour + 1, 5)).toEqual([true, true, true, true, true]);
    expect(await take(2 * hour + 2, 1)).toEqual([false]);
    expect(await take(24 * hour + 1, 1)).toEqual([true]);
  });

  it('WHEN the day is over THEN the expiry job deletes the counters', async () => {
    const now = new Date();
    const key = randomUUID();
    await app.get(SystemPrismaService).publicRateLimitCounter.create({
      data: {
        scope: 'online-booking-otp:day',
        key,
        count: 10,
        window_start: new Date(now.getTime() - 25 * 3_600_000),
        expires_at: new Date(now.getTime() - 3_600_000),
      },
    });
    await app.get(OnlineBookingRequestExpiryService).run();
    expect(
      await app
        .get(SystemPrismaService)
        .publicRateLimitCounter.count({ where: { key } }),
    ).toBe(0);
  });

  it('WHEN resends use up the budget THEN no further mail leaves for that address', async () => {
    const email = address();
    const requestId = await submit(email);
    for (let n = 0; n < 3; n += 1) {
      await ageCode(requestId);
      await resend(requestId).expect(204);
    }
    await submit(email);
    expect(await mails(email)).toHaveLength(5);
    await submit(email);
    expect(await mails(email)).toHaveLength(5);
  });

  it('WHEN a capped address asks for a resend THEN the answers match an uncapped one and the mailed code stays valid', async () => {
    const email = address();
    const requestId = await submit(email);
    const [first] = await mails(email);
    const code = /\b(\d{6})\b/.exec(first?.body ?? '')?.[1] ?? '';
    for (let n = 0; n < 5; n += 1) {
      await submit(email);
    }
    expect(await mails(email)).toHaveLength(5);

    const throttled = await resend(requestId).expect(429);
    expect((throttled.body as { code: string }).code).toBe(
      'ONLINE_BOOKING_OTP_RESEND_THROTTLED',
    );
    for (let n = 0; n < 3; n += 1) {
      await ageCode(requestId);
      await resend(requestId).expect(204);
    }
    await ageCode(requestId);
    const limited = await resend(requestId).expect(429);
    expect((limited.body as { code: string }).code).toBe(
      'ONLINE_BOOKING_OTP_RESEND_LIMIT',
    );
    expect(await mails(email)).toHaveLength(5);

    await request(app.getHttpServer())
      .post(api(own, `/requests/${requestId}/verify`))
      .set('Idempotency-Key', `key-${randomUUID()}`)
      .send({ code, slotStartAt: slot().toISOString() })
      .expect(200);
  });

  it('WHEN a site holds 1000 unverified requests THEN the next is neither stored nor mailed, and another tenant is unaffected', async () => {
    await own.prisma.workshopBookingRequest.updateMany({
      where: { tenant_id: own.tenantId },
      data: { status: 'EXPIRED' },
    });
    await fillPending(own, 999);
    const warn = jest.spyOn(
      app.get(OnlineBookingMailBrakes),
      'warnOnPendingRequests',
    );

    const last = address();
    await submit(last);
    expect(await mails(last)).toHaveLength(1);
    expect(warn).toHaveBeenLastCalledWith(expect.anything(), 1000);

    const before = await storedCount(own);
    const over = address();
    const requestId = await submit(over);
    expect(requestId).toMatch(/^[0-9a-f-]{36}$/);
    expect(await storedCount(own)).toBe(before);
    expect(await mails(over)).toHaveLength(0);

    const elsewhere = address();
    await submit(elsewhere, other);
    expect(await mails(elsewhere, other)).toHaveLength(1);
    warn.mockRestore();
  });
});
