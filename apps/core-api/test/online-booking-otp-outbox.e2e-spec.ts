import { INestApplication } from '@nestjs/common';
import { createHash, randomUUID } from 'node:crypto';
import request from 'supertest';
import { OnlineBookingOtpDelivery } from '../src/online-booking/online-booking-otp.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { zonedWallClockToUtc } from '../src/workshop/workshop-planner.time.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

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

describe('Online booking confirmation code mail (AUT-1876 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let tenantId: string;
  let slug: string;
  let typeId: string;
  let adminToken: string;

  const api = (path: string) => `/api/public/online-booking/${slug}${path}`;

  async function solveAltcha(): Promise<string> {
    const res = await request(app.getHttpServer())
      .get(api('/altcha-challenge'))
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

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'aut1876');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    const siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    slug = `aut1876-${randomUUID().slice(0, 8)}`;
    await prisma.tenant.update({
      where: { id: tenantId },
      data: { online_booking_enabled: true },
    });
    await prisma.workshopOnlineBookingSettings.create({
      data: { tenant_id: tenantId, site_id: siteId, public_slug: slug },
    });
    typeId = (
      await prisma.workshopAppointmentType.create({
        data: {
          tenant_id: tenantId,
          name: 'Hour',
          default_duration_minutes: 60,
          is_online_bookable: true,
        },
      })
    ).id;
    await prisma.bay.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        name: 'Bay 1',
        sort_order: 1,
      },
    });
    adminToken = createTestAuthToken(app.get(AuthService), tenant);
  });

  afterAll(async () => {
    if (tenantId) {
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  it('WHEN a customer submits THEN one OTP outbox row exists, the code from its mail verifies and the request shows up for staff', async () => {
    const altcha = await solveAltcha();
    const submitted = await request(app.getHttpServer())
      .post(api('/requests'))
      .send({
        altcha,
        appointmentTypeId: typeId,
        customerName: 'Max Muster',
        email: 'kunde@example.com',
        plate: 'W 1876 AA',
        locale: 'en',
      })
      .expect(202);
    const requestId = (submitted.body as { requestId: string }).requestId;

    const rows = await prisma.notificationOutbox.findMany({
      where: {
        tenant_id: tenantId,
        source_entity_id: requestId,
        event_type: 'ONLINE_BOOKING_OTP',
      },
    });
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row).toMatchObject({
      channel: 'EMAIL',
      recipient_email: 'kunde@example.com',
      document_locale: 'en',
    });
    const code = /\b(\d{6})\b/.exec(row?.body ?? '')?.[1];
    expect(code).toBeDefined();
    expect(JSON.stringify(row?.payload)).not.toContain(code);

    const start = slot();
    await request(app.getHttpServer())
      .post(api(`/requests/${requestId}/verify`))
      .set('Idempotency-Key', `key-${randomUUID()}`)
      .send({ code, slotStartAt: start.toISOString() })
      .expect(200);

    const list = await request(app.getHttpServer())
      .get('/api/online-booking/requests')
      .set('Authorization', `Bearer ${adminToken}`)
      .expect(200);
    expect(
      (list.body as { items: { id: string }[] }).items.map((i) => i.id),
    ).toContain(requestId);
  });

  it('WHEN the same request is delivered twice THEN the outbox keeps one tenant-scoped row', async () => {
    const siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    const message = {
      tenantId,
      siteId,
      requestId: randomUUID(),
      email: 'zweimal@example.com',
      code: '654321',
      locale: 'de',
    };
    const delivery = app.get(OnlineBookingOtpDelivery);
    await runWithTenantContext(tenantId, async () => {
      await delivery.deliver(message);
      await delivery.deliver(message);
    });

    const rows = await prisma.notificationOutbox.findMany({
      where: { source_entity_id: message.requestId },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      tenant_id: tenantId,
      event_type: 'ONLINE_BOOKING_OTP',
      document_locale: 'de',
    });
    expect(rows[0]?.body).toContain('654321');
  });

  it('WHEN the site is unknown THEN no code mail is written', async () => {
    const requestId = randomUUID();
    await expect(
      runWithTenantContext(tenantId, () =>
        app.get(OnlineBookingOtpDelivery).deliver({
          tenantId,
          siteId: randomUUID(),
          requestId,
          email: 'nirgends@example.com',
          code: '111111',
          locale: 'de',
        }),
      ),
    ).rejects.toThrow('site not found');
    expect(
      await prisma.notificationOutbox.count({
        where: { source_entity_id: requestId },
      }),
    ).toBe(0);
  });
  describe('resend code (AUT-2331)', () => {
    async function submitRequest(email: string): Promise<string> {
      const altcha = await solveAltcha();
      const submitted = await request(app.getHttpServer())
        .post(api('/requests'))
        .send({
          altcha,
          appointmentTypeId: typeId,
          customerName: 'Max Muster',
          email,
          plate: 'W 2331 AA',
        })
        .expect(202);
      return (submitted.body as { requestId: string }).requestId;
    }

    async function mailRows(requestId: string) {
      return prisma.notificationOutbox.findMany({
        where: {
          tenant_id: tenantId,
          source_entity_id: requestId,
          event_type: 'ONLINE_BOOKING_OTP',
        },
        orderBy: { createdAt: 'asc' },
      });
    }

    const codeOf = (body: string | null) =>
      /\b(\d{6})\b/.exec(body ?? '')?.[1] ?? '';

    async function ageCode(requestId: string): Promise<void> {
      await prisma.workshopBookingRequest.update({
        where: { id: requestId },
        data: { otp_issued_at: new Date(Date.now() - 61_000) },
      });
    }

    const resend = (requestId: string) =>
      request(app.getHttpServer()).post(
        api(`/requests/${requestId}/resend-code`),
      );

    it('WHEN the customer resends THEN one new outbox row exists, the old code is dead and the new one verifies', async () => {
      const requestId = await submitRequest('neu@example.com');
      const [first] = await mailRows(requestId);
      await ageCode(requestId);
      await resend(requestId).expect(204);

      const rows = await mailRows(requestId);
      expect(rows).toHaveLength(2);
      expect(rows[1]).toMatchObject({
        tenant_id: tenantId,
        recipient_email: 'neu@example.com',
      });
      const oldCode = codeOf(first?.body ?? null);
      const newCode = codeOf(rows[1]?.body ?? null);
      expect(newCode).not.toBe(oldCode);
      const start = new Date(slot().getTime() + 2 * 3_600_000).toISOString();
      await request(app.getHttpServer())
        .post(api(`/requests/${requestId}/verify`))
        .set('Idempotency-Key', `key-${randomUUID()}`)
        .send({ code: oldCode, slotStartAt: start })
        .expect(400);
      await request(app.getHttpServer())
        .post(api(`/requests/${requestId}/verify`))
        .set('Idempotency-Key', `key-${randomUUID()}`)
        .send({ code: newCode, slotStartAt: start })
        .expect(200);
    });

    it('WHEN the customer resends within 60 seconds THEN it answers 429 and writes no row', async () => {
      const requestId = await submitRequest('schnell@example.com');
      const res = await resend(requestId).expect(429);
      expect((res.body as { code: string }).code).toBe(
        'ONLINE_BOOKING_OTP_RESEND_THROTTLED',
      );
      expect(await mailRows(requestId)).toHaveLength(1);
    });

    it('WHEN the customer resends a fourth time THEN it answers 429 with the limit code', async () => {
      const requestId = await submitRequest('limit@example.com');
      for (let n = 0; n < 3; n += 1) {
        await ageCode(requestId);
        await resend(requestId).expect(204);
      }
      await ageCode(requestId);
      const res = await resend(requestId).expect(429);
      expect((res.body as { code: string }).code).toBe(
        'ONLINE_BOOKING_OTP_RESEND_LIMIT',
      );
      expect(await mailRows(requestId)).toHaveLength(4);
    });

    it('WHEN another tenant resends for this request THEN it answers 410 and changes nothing', async () => {
      const requestId = await submitRequest('fremd@example.com');
      await ageCode(requestId);
      const before = await prisma.workshopBookingRequest.findFirstOrThrow({
        where: { id: requestId },
        select: { otp_hash: true, otp_issued_at: true },
      });
      const otherTenant = await createTestTenant(basePrisma, 'aut2331b');
      try {
        const otherPrisma = createTenantAwarePrisma(
          basePrisma,
          otherTenant.tenantId,
        );
        const otherSiteId = await resolveTestMainSiteId(
          basePrisma,
          otherTenant.tenantId,
        );
        const otherSlug = `aut2331b-${randomUUID().slice(0, 8)}`;
        await otherPrisma.tenant.update({
          where: { id: otherTenant.tenantId },
          data: { online_booking_enabled: true },
        });
        await otherPrisma.workshopOnlineBookingSettings.create({
          data: {
            tenant_id: otherTenant.tenantId,
            site_id: otherSiteId,
            public_slug: otherSlug,
          },
        });
        await request(app.getHttpServer())
          .post(
            `/api/public/online-booking/${otherSlug}/requests/${requestId}/resend-code`,
          )
          .expect(410);
      } finally {
        await cleanupTestTenantGraph(basePrisma, otherTenant.tenantId);
      }
      expect(await mailRows(requestId)).toHaveLength(1);
      const after = await prisma.workshopBookingRequest.findFirstOrThrow({
        where: { id: requestId },
        select: { otp_hash: true, otp_issued_at: true },
      });
      expect(after).toEqual(before);
    });

    it('WHEN the request is unknown THEN resend answers 410 and writes no row', async () => {
      const requestId = randomUUID();
      await resend(requestId).expect(410);
      expect(await mailRows(requestId)).toHaveLength(0);
    });
  });
});
