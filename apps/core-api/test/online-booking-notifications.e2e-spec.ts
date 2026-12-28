import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { OnlineBookingNotificationService } from '../src/online-booking/online-booking-notification.service.js';
import type { OnlineBookingRejectionReason } from '../src/online-booking/online-booking-emails.js';
import { findOccupyingHolds } from '../src/workshop/workshop-booking-holds.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

type Status = 'HELD' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED';

describe('Online booking confirmation and rejection emails (AUT-1155 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let service: OnlineBookingNotificationService;
  let tenant: TestTenantResult;
  let tenantId: string;
  let siteId: string;
  let typeId: string;
  let bayId: string;

  /** A request in the given status. `verified` false models a request whose OTP never succeeded. */
  async function createRequest(
    status: Status,
    options: {
      verified?: boolean;
      locale?: 'de' | 'en';
      dayOffset?: number;
    } = {},
  ): Promise<string> {
    const id = randomUUID();
    const start = new Date(
      Date.now() + (3 + (options.dayOffset ?? 0)) * 86_400_000,
    );
    start.setUTCMinutes(0, 0, 0);
    const verified = options.verified ?? true;
    await prisma.workshopBookingRequest.create({
      data: {
        id,
        tenant_id: tenantId,
        site_id: siteId,
        status,
        appointment_type_id: typeId,
        customer_name: 'Max Muster',
        email: `kunde-${id.slice(0, 8)}@example.com`,
        email_normalized: `kunde-${id.slice(0, 8)}@example.com`,
        plate: 'W 1 AA',
        plate_normalized: 'W1AA',
        locale: options.locale ?? 'de',
        verified_at: verified ? new Date() : null,
        bay_id: verified ? bayId : null,
        scheduled_start_at: verified ? start : null,
        scheduled_end_at: verified
          ? new Date(start.getTime() + 3_600_000)
          : null,
        hold_expires_at: verified ? new Date(Date.now() + 86_400_000) : null,
        pending_expires_at: new Date(Date.now() + 15 * 60_000),
      },
    });
    return id;
  }

  const accept = (requestId: string) =>
    runWithTenantContext(tenantId, () =>
      basePrisma.$transaction((tx) =>
        service.enqueueAcceptedInTx(tx, { tenantId, siteId, requestId }),
      ),
    );

  const reject = (requestId: string, reason: OnlineBookingRejectionReason) =>
    runWithTenantContext(tenantId, () =>
      basePrisma.$transaction((tx) =>
        service.enqueueRejectedInTx(tx, {
          tenantId,
          siteId,
          requestId,
          reason,
        }),
      ),
    );

  const rowsFor = (requestId: string) =>
    prisma.notificationOutbox.findMany({
      where: { tenant_id: tenantId, source_entity_id: requestId },
    });

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    service = app.get(OnlineBookingNotificationService);
    tenant = await createTestTenant(basePrisma, 'aut1155');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    await prisma.tenant.update({
      where: { id: tenantId },
      data: { online_booking_enabled: true },
    });
    typeId = (
      await prisma.workshopAppointmentType.create({
        data: {
          tenant_id: tenantId,
          name: 'Inspection',
          default_duration_minutes: 60,
          is_online_bookable: true,
        },
      })
    ).id;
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
  });

  afterAll(async () => {
    if (tenantId) {
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  it('Scenario 1: WHEN a hold is accepted THEN one EMAIL confirmation with the appointment facts is enqueued', async () => {
    const requestId = await createRequest('ACCEPTED');
    const result = await accept(requestId);
    expect(result).toMatchObject({ status: 'queued', created: true });

    const rows = await rowsFor(requestId);
    expect(rows).toHaveLength(1);
    const [row] = rows;
    expect(row.channel).toBe('EMAIL');
    expect(row.event_type).toBe('ONLINE_BOOKING_ACCEPTED');
    expect(row.status).toBe('PENDING');
    expect(row.message_class).toBe('TRANSACTIONAL');
    expect(row.body).toContain('Inspection');
    expect(row.body).toContain('Guten Tag Max Muster,');
    expect(row.body).toContain('Kennzeichen: W 1 AA');
    expect(row.body).not.toMatch(/https?:\/\//);
    expect(row.idempotency_key).not.toContain('example.com');
  });

  it('Scenario 2: WHEN a request is rejected or expired THEN one notice email is enqueued', async () => {
    const rejected = await createRequest('REJECTED');
    const expired = await createRequest('EXPIRED');
    await reject(rejected, 'NO_CAPACITY');
    await reject(expired, 'EXPIRED');

    for (const requestId of [rejected, expired]) {
      const rows = await rowsFor(requestId);
      expect(rows).toHaveLength(1);
      expect(rows[0].event_type).toBe('ONLINE_BOOKING_REJECTED');
      expect(rows[0].channel).toBe('EMAIL');
    }
    const expiredRow = (await rowsFor(expired))[0];
    expect(expiredRow.payload).toMatchObject({ reason: 'EXPIRED' });
  });

  it('Scenario 2: THEN the slot is already free, while a still HELD request occupies it and gets no notice', async () => {
    const window = (dayOffset: number) => {
      const from = new Date(Date.now() + (3 + dayOffset) * 86_400_000);
      from.setUTCMinutes(0, 0, 0);
      return { from, to: new Date(from.getTime() + 3_600_000) };
    };
    const find = (dayOffset: number) =>
      findOccupyingHolds(prisma, {
        tenantId,
        siteId,
        now: new Date(),
        bayId,
        overlapping: window(dayOffset),
      });
    const held = await createRequest('HELD', { dayOffset: 10 });
    const rejected = await createRequest('REJECTED', { dayOffset: 11 });
    const expired = await createRequest('EXPIRED', { dayOffset: 12 });

    expect((await find(10)).map((hold) => hold.id)).toEqual([held]);
    await expect(reject(held, 'NO_CAPACITY')).resolves.toEqual({
      status: 'skipped',
      reason: 'WRONG_STATUS',
    });
    expect(await rowsFor(held)).toHaveLength(0);

    await reject(rejected, 'NO_CAPACITY');
    await reject(expired, 'EXPIRED');
    expect(await find(11)).toEqual([]);
    expect(await find(12)).toEqual([]);
    expect(await rowsFor(rejected)).toHaveLength(1);
    expect(await rowsFor(expired)).toHaveLength(1);
  });

  it('Scenario 3: WHEN the same accept is retried THEN no second email occurrence is created', async () => {
    const requestId = await createRequest('ACCEPTED');
    const first = await accept(requestId);
    const second = await accept(requestId);
    expect(first).toMatchObject({ created: true });
    expect(second).toMatchObject({ status: 'queued', created: false });
    expect(await rowsFor(requestId)).toHaveLength(1);

    const rejectedId = await createRequest('REJECTED');
    await reject(rejectedId, 'OTHER');
    await reject(rejectedId, 'OTHER');
    expect(await rowsFor(rejectedId)).toHaveLength(1);
  });

  it('Scenario 4: WHEN the customer language is English THEN the email is English, otherwise German', async () => {
    const en = await createRequest('ACCEPTED', { locale: 'en' });
    const de = await createRequest('ACCEPTED', { locale: 'de' });
    await accept(en);
    await accept(de);
    const [enRow] = await rowsFor(en);
    const [deRow] = await rowsFor(de);
    expect(enRow.document_locale).toBe('en');
    expect(enRow.body).toContain('Hello Max Muster,');
    expect(deRow.document_locale).toBe('de');
    expect(deRow.body).toContain('Guten Tag Max Muster,');
  });

  it.each([
    ['REJECTED', 'NO_CAPACITY'],
    ['EXPIRED', 'EXPIRED'],
  ] as const)(
    'AUT-3793: WHEN a request is %s THEN the outbox mail names name, type, requested time and plate',
    async (status, reason) => {
      const requestId = await createRequest(status);
      await reject(requestId, reason);
      const [row] = await rowsFor(requestId);
      expect(row.body).toContain('Guten Tag Max Muster,');
      expect(row.body).toMatch(
        /Angefragter Termin: .+\nArt: Inspection\nKennzeichen: W 1 AA/,
      );
    },
  );

  it('Anti-criterion: a request that never passed the OTP gets no outbox row', async () => {
    const requestId = await createRequest('EXPIRED', { verified: false });
    await expect(reject(requestId, 'EXPIRED')).resolves.toEqual({
      status: 'skipped',
      reason: 'NOT_VERIFIED',
    });
    const unverifiedAccepted = await createRequest('ACCEPTED', {
      verified: false,
    });
    await accept(unverifiedAccepted);
    expect(await rowsFor(requestId)).toHaveLength(0);
    expect(await rowsFor(unverifiedAccepted)).toHaveLength(0);
  });

  it('Anti-criterion: every row written is an EMAIL row', async () => {
    await accept(await createRequest('ACCEPTED'));
    await reject(await createRequest('REJECTED'), 'OTHER');
    const rows = await prisma.notificationOutbox.findMany({
      where: {
        tenant_id: tenantId,
        event_type: {
          in: ['ONLINE_BOOKING_ACCEPTED', 'ONLINE_BOOKING_REJECTED'],
        },
      },
    });
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.channel === 'EMAIL')).toBe(true);
  });

  it('Flag off: WHEN online_booking is off THEN no confirmation is written', async () => {
    const requestId = await createRequest('ACCEPTED');
    await prisma.tenant.update({
      where: { id: tenantId },
      data: { online_booking_enabled: false },
    });
    try {
      await expect(accept(requestId)).resolves.toEqual({
        status: 'skipped',
        reason: 'FLAG_OFF',
      });
      expect(await rowsFor(requestId)).toHaveLength(0);
    } finally {
      await prisma.tenant.update({
        where: { id: tenantId },
        data: { online_booking_enabled: true },
      });
    }
  });
});
