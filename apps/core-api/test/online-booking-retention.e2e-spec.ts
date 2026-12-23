import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { RequestContextService } from '../src/common/services/request-context.service.js';
import { AuthService } from '../src/auth/auth.service.js';
import {
  ONLINE_BOOKING_RETENTION,
  ONLINE_BOOKING_RETENTION_BATCH,
  ONLINE_BOOKING_RETENTION_JOB,
} from '../src/online-booking/online-booking.constants.js';
import { OnlineBookingRetentionService } from '../src/online-booking/online-booking-retention.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(120000);

const DAY_MS = 86_400_000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY_MS);

type Seed = {
  status: 'PENDING_VERIFICATION' | 'HELD' | 'ACCEPTED' | 'REJECTED' | 'EXPIRED';
  ageDays: number;
  verified?: boolean;
  hold?: boolean;
  message?: string | null;
};

type Stock = {
  tenant: TestTenantResult;
  tenantId: string;
  prisma: PrismaService;
  siteId: string;
  typeId: string;
};

describe('Retention of online booking requests (AUT-3782 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let service: OnlineBookingRetentionService;
  let main: Stock;
  let other: Stock;
  let adminToken: string;
  let salesToken: string;
  let techToken: string;

  async function createStock(prefix: string): Promise<Stock> {
    const tenant = await createTestTenant(basePrisma, prefix);
    const { tenantId } = tenant;
    const prisma = createTenantAwarePrisma(basePrisma, tenantId);
    const siteId = await resolveTestMainSiteId(basePrisma, tenantId);
    await prisma.tenant.update({
      where: { id: tenantId },
      data: { online_booking_enabled: true },
    });
    const type = await prisma.workshopAppointmentType.create({
      data: {
        tenant_id: tenantId,
        name: 'Service',
        default_duration_minutes: 60,
        is_online_bookable: true,
      },
    });
    return { tenant, tenantId, prisma, siteId, typeId: type.id };
  }

  /** `ageDays` counts from the expiry of the 15 minutes (unconfirmed) or from the decision (confirmed). */
  async function createRequest(stock: Stock, seed: Seed): Promise<string> {
    const id = randomUUID();
    const at = daysAgo(seed.ageDays);
    const verified = seed.verified ?? seed.status !== 'PENDING_VERIFICATION';
    const email = `kunde-${id}@example.com`;
    await stock.prisma.workshopBookingRequest.create({
      data: {
        id,
        tenant_id: stock.tenantId,
        site_id: stock.siteId,
        status: seed.status,
        appointment_type_id: stock.typeId,
        customer_name: 'Erika Beispiel',
        email,
        email_normalized: email,
        plate: 'W 123 AB',
        plate_normalized: 'W123AB',
        phone: '+43 660 1234567',
        vehicle_label: 'VW Golf',
        message: seed.message === undefined ? 'Brake noise' : seed.message,
        verified_at: verified ? at : null,
        scheduled_start_at: verified ? at : null,
        pending_expires_at: at,
        decided_at: verified && seed.status !== 'HELD' ? at : null,
        reason: seed.status === 'REJECTED' ? 'NO_CAPACITY' : null,
        retention_hold: seed.hold ?? false,
      },
    });
    await stock.prisma.notificationOutbox.create({
      data: {
        tenant_id: stock.tenantId,
        event_type: 'ONLINE_BOOKING_OTP',
        idempotency_key: `aut3782:${id}`,
        channel: 'EMAIL',
        recipient_kind: 'CUSTOMER',
        recipient_email: email,
        source_entity_type: 'WorkshopBookingRequest',
        source_entity_id: id,
        subject: 'Ihr Code',
        body: 'Hallo Erika',
        payload: { request_id: id },
        status: 'ACCEPTED',
        provider_message_id: `msg-${id}`,
      },
    });
    return id;
  }

  async function createOrder(
    stock: Stock,
    requestId: string,
    fields: { reported_issue?: string; notes?: string } = {},
  ): Promise<string> {
    const customer = await stock.prisma.customer.create({
      data: {
        tenant_id: stock.tenantId,
        first_name: 'Erika',
        last_name: 'Beispiel',
      },
    });
    const vehicle = await stock.prisma.vehicle.create({
      data: {
        tenant_id: stock.tenantId,
        make: 'VW',
        model: 'Golf',
        year: 2020,
        customer_id: customer.id,
      },
    });
    const order = await stock.prisma.workshopOrder.create({
      data: {
        tenant_id: stock.tenantId,
        site_id: stock.siteId,
        order_number: `AUT3782-${randomUUID().slice(0, 8)}`,
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        online_booking_request_id: requestId,
        ...fields,
      },
    });
    return order.id;
  }

  const find = (stock: Stock, id: string) =>
    stock.prisma.workshopBookingRequest.findFirst({
      where: { id, tenant_id: stock.tenantId },
    });
  const mailOf = (stock: Stock, id: string) =>
    stock.prisma.notificationOutbox.findFirstOrThrow({
      where: { tenant_id: stock.tenantId, source_entity_id: id },
    });
  const setApproval = (stock: Stock, value: Date | null) =>
    stock.prisma.tenant.update({
      where: { id: stock.tenantId },
      data: { booking_retention_approved_at: value },
    });

  /** What one run of the job does for one tenant, under the worker context the job uses. */
  const retain = (stock: Stock) =>
    app
      .get(RequestContextService)
      .runAsWorker(
        stock.tenantId,
        () => service.retainForTenant(stock.tenantId, new Date()),
        { workerId: ONLINE_BOOKING_RETENTION_JOB },
      );

  const headers = (token: string) => ({
    Authorization: token.startsWith('Bearer ') ? token : `Bearer ${token}`,
    'x-tenant-id': main.tenantId,
    'x-site-id': main.siteId,
  });
  const api = (token: string) => ({
    get: (path: string) =>
      request(app.getHttpServer())
        .get(`/api/online-booking/${path}`)
        .set(headers(token)),
    post: (path: string, body: object = {}) =>
      request(app.getHttpServer())
        .post(`/api/online-booking/${path}`)
        .set(headers(token))
        .send(body),
  });

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    service = app.get(OnlineBookingRetentionService);
    main = await createStock('aut3782a');
    other = await createStock('aut3782b');
    const auth = app.get(AuthService);
    adminToken = createTestAuthToken(auth, main.tenant);
    salesToken = await createMemberBearer(
      basePrisma,
      auth,
      main.tenant,
      'SALES',
    );
    techToken = await createMemberBearer(basePrisma, auth, main.tenant, 'TECH');
    // Member users start without an active site; the staff routes need one.
    const members = await basePrisma.user.findMany({
      where: { active_tenant_id: main.tenantId, active_site_id: null },
      select: { id: true },
    });
    for (const member of members) {
      await main.prisma.siteMembership.create({
        data: {
          tenant_id: main.tenantId,
          user_id: member.id,
          site_id: main.siteId,
        },
      });
      await basePrisma.user.update({
        where: { id: member.id },
        data: { active_site_id: main.siteId },
      });
    }
  });

  afterAll(async () => {
    for (const stock of [main, other]) {
      if (stock) await cleanupTestTenantGraph(basePrisma, stock.tenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  async function expectUntouched(unverified: string, decided: string) {
    expect(await find(main, unverified)).not.toBeNull();
    expect((await find(main, decided))?.customer_name).toBe('Erika Beispiel');
    expect((await mailOf(main, decided)).body).toBe('Hallo Erika');
  }

  it('a new tenant has nothing to review and is approved from the start', async () => {
    const res = await api(adminToken).get('retention').expect(200);
    expect(res.body).toMatchObject({
      toDelete: 0,
      toAnonymize: 0,
      unverifiedDays: 7,
      decidedDays: 90,
    });
    expect(res.body.approvedAt).not.toBeNull();
  });

  it('WHEN old stock is not approved THEN the run only counts and changes nothing', async () => {
    await setApproval(main, null);
    const unverified = await createRequest(main, {
      status: 'EXPIRED',
      verified: false,
      ageDays: 8,
    });
    const decided = await createRequest(main, {
      status: 'REJECTED',
      ageDays: 91,
    });

    await expect(retain(main)).resolves.toEqual({
      toDelete: 1,
      toAnonymize: 1,
    });
    await service.run();

    await expectUntouched(unverified, decided);

    const status = await api(salesToken).get('retention').expect(200);
    expect(status.body).toMatchObject({
      approvedAt: null,
      toDelete: 1,
      toAnonymize: 1,
    });
  });

  it('only an owner or admin approves the deletion, and the next run does it', async () => {
    await api(salesToken).post('retention/approve').expect(403);
    await api(techToken).get('retention').expect(403);
    const res = await api(adminToken).post('retention/approve').expect(200);
    expect(res.body.approvedAt).not.toBeNull();

    await expect(retain(main)).resolves.toEqual({
      toDelete: 1,
      toAnonymize: 1,
    });
    await expect(retain(main)).resolves.toEqual({
      toDelete: 0,
      toAnonymize: 0,
    });
  });

  it('WHEN a never confirmed request expired 8 days ago THEN it and its mail content are gone; 6 days stays', async () => {
    await setApproval(main, new Date());
    const due = await createRequest(main, {
      status: 'PENDING_VERIFICATION',
      ageDays: ONLINE_BOOKING_RETENTION.unverifiedDays + 1,
    });
    const young = await createRequest(main, {
      status: 'EXPIRED',
      verified: false,
      ageDays: ONLINE_BOOKING_RETENTION.unverifiedDays - 1,
    });
    await main.prisma.workshopBookingRequestIdempotency.create({
      data: {
        tenant_id: main.tenantId,
        site_id: main.siteId,
        key: `aut3782-${due.slice(0, 8)}`,
        request_hash: 'a'.repeat(64),
        booking_request_id: due,
      },
    });

    await service.run();

    expect(await find(main, due)).toBeNull();
    expect(await find(main, young)).not.toBeNull();
    expect(await mailOf(main, due)).toMatchObject({
      recipient_email: null,
      subject: null,
      body: null,
      payload: null,
      status: 'ACCEPTED',
      provider_message_id: `msg-${due}`,
    });
    expect((await mailOf(main, young)).body).toBe('Hallo Erika');
  });

  it('WHEN a decision is 91 days old THEN the personal data is gone and date, type, status and reason stay', async () => {
    const due = [];
    for (const status of ['ACCEPTED', 'REJECTED', 'EXPIRED'] as const) {
      due.push(await createRequest(main, { status, ageDays: 91 }));
    }
    const young = await createRequest(main, {
      status: 'REJECTED',
      ageDays: 89,
    });
    const before = await find(main, due[1]);

    await service.run();

    for (const id of due) {
      expect(await find(main, id)).toMatchObject({
        customer_name: 'Anonymisiert',
        email: 'anonymisiert@erased.invalid',
        plate: '',
        plate_normalized: '',
        phone: null,
        vehicle_label: null,
        message: null,
      });
      expect((await mailOf(main, id)).recipient_email).toBeNull();
    }
    expect(await find(main, due[1])).toMatchObject({
      status: 'REJECTED',
      reason: 'NO_CAPACITY',
      appointment_type_id: main.typeId,
      decided_at: before!.decided_at,
      scheduled_start_at: before!.scheduled_start_at,
    });
    expect((await find(main, young))?.phone).toBe('+43 660 1234567');
  });

  it('WHEN a request has a Sperrvermerk THEN it stays, and lifting it releases it', async () => {
    const unverified = await createRequest(main, {
      status: 'EXPIRED',
      verified: false,
      ageDays: 30,
      hold: true,
    });
    const decided = await createRequest(main, {
      status: 'REJECTED',
      ageDays: 120,
    });
    await api(salesToken)
      .post(`requests/${decided}/retention-hold`, { hold: true })
      .expect(200, { requestId: decided, retentionHold: true });
    await api(techToken)
      .post(`requests/${decided}/retention-hold`, { hold: false })
      .expect(403);

    await service.run();

    await expectUntouched(unverified, decided);

    await api(salesToken)
      .post(`requests/${decided}/retention-hold`, { hold: false })
      .expect(200);
    await service.run();
    expect((await find(main, decided))?.customer_name).toBe('Anonymisiert');
    await api(salesToken)
      .post(`requests/${decided}/retention-hold`, { hold: true })
      .expect(404);
  });

  it('WHEN a row is anonymised or held THEN it keeps its place below newer decisions', async () => {
    const old = await createRequest(main, { status: 'REJECTED', ageDays: 91 });
    const fresh = await createRequest(main, { status: 'REJECTED', ageDays: 1 });
    // The history orders by `updatedAt`, which the seed would otherwise set to now for both.
    for (const [id, age] of [
      [old, 91],
      [fresh, 1],
    ] as const) {
      await main.prisma.workshopBookingRequest.updateMany({
        where: { id, tenant_id: main.tenantId },
        data: { updatedAt: daysAgo(age) },
      });
    }
    const before = (await find(main, old))!.updatedAt;

    await api(salesToken)
      .post(`requests/${old}/retention-hold`, { hold: true })
      .expect(200);
    await api(salesToken)
      .post(`requests/${old}/retention-hold`, { hold: false })
      .expect(200);
    await service.run();

    expect(await find(main, old)).toMatchObject({
      customer_name: 'Anonymisiert',
      updatedAt: before,
    });
    const history = await api(salesToken).get('requests/history').expect(200);
    const ids = history.body.items.map((item: { id: string }) => item.id);
    expect(ids).toEqual(expect.arrayContaining([fresh, old]));
    expect(ids.indexOf(fresh)).toBeLessThan(ids.indexOf(old));
  });

  it('WHEN online booking is switched off THEN history and Sperrvermerk still work and the held request stays', async () => {
    const held = await createRequest(main, { status: 'REJECTED', ageDays: 91 });
    await main.prisma.tenant.update({
      where: { id: main.tenantId },
      data: { online_booking_enabled: false },
    });
    try {
      await api(salesToken).get('requests').expect(403);
      await api(salesToken).post(`requests/${held}/reject`).expect(403);
      const history = await api(salesToken).get('requests/history').expect(200);
      expect(
        history.body.items.map((item: { id: string }) => item.id),
      ).toContain(held);
      await api(salesToken)
        .post(`requests/${held}/retention-hold`, { hold: true })
        .expect(200);

      await service.run();

      expect((await find(main, held))?.customer_name).toBe('Erika Beispiel');
    } finally {
      await main.prisma.tenant.update({
        where: { id: main.tenantId },
        data: { online_booking_enabled: true },
      });
    }
  });

  it('WHEN an accepted request is anonymised THEN its message is on the order and the link stays', async () => {
    const missing = await createRequest(main, {
      status: 'ACCEPTED',
      ageDays: 91,
      message: 'Bremsen quietschen',
    });
    const present = await createRequest(main, {
      status: 'ACCEPTED',
      ageDays: 91,
      message: 'Klima kalt',
    });
    const missingOrder = await createOrder(main, missing, { notes: 'Intern' });
    const presentOrder = await createOrder(main, present, {
      reported_issue: 'Klima kalt',
    });

    await service.run();

    const orders = await main.prisma.workshopOrder.findMany({
      where: {
        tenant_id: main.tenantId,
        id: { in: [missingOrder, presentOrder] },
      },
    });
    expect(orders.find((o) => o.id === missingOrder)).toMatchObject({
      notes: 'Intern\nOnline-Buchungsanfrage: Bremsen quietschen',
      online_booking_request_id: missing,
    });
    expect(orders.find((o) => o.id === presentOrder)).toMatchObject({
      notes: null,
      online_booking_request_id: present,
    });
    const history = await api(salesToken).get('requests/history').expect(200);
    expect(
      history.body.items.find((item: { id: string }) => item.id === missing),
    ).toMatchObject({
      anonymized: true,
      status: 'ACCEPTED',
      orderId: missingOrder,
    });
  });

  it('runs per tenant: an unapproved tenant keeps everything while another is processed', async () => {
    await setApproval(other, null);
    const foreign = await createRequest(other, {
      status: 'REJECTED',
      ageDays: 200,
    });
    const own = await createRequest(main, {
      status: 'REJECTED',
      ageDays: 200,
    });

    await service.run();

    expect((await find(other, foreign))?.customer_name).toBe('Erika Beispiel');
    expect((await find(main, own))?.customer_name).toBe('Anonymisiert');
    await api(salesToken)
      .post(`requests/${foreign}/retention-hold`, { hold: true })
      .expect(404);
  });

  it('clears more rows than one batch in a single run', async () => {
    const count = ONLINE_BOOKING_RETENTION_BATCH + 1;
    await main.prisma.workshopBookingRequest.createMany({
      data: Array.from({ length: count }, (_, i) => ({
        tenant_id: main.tenantId,
        site_id: main.siteId,
        status: 'PENDING_VERIFICATION' as const,
        appointment_type_id: main.typeId,
        customer_name: 'Batch',
        email: `batch-${i}@example.com`,
        email_normalized: `batch-${i}@example.com`,
        plate: 'W 1',
        plate_normalized: 'W1',
        pending_expires_at: daysAgo(8),
      })),
    });

    await expect(retain(main)).resolves.toEqual({
      toDelete: count,
      toAnonymize: 0,
    });
  });

  it('the public profile names the same periods the job uses', async () => {
    const slug = `aut3782-${randomUUID().slice(0, 8)}`;
    await main.prisma.workshopOnlineBookingSettings.create({
      data: {
        tenant_id: main.tenantId,
        site_id: main.siteId,
        public_slug: slug,
      },
    });
    const res = await request(app.getHttpServer())
      .get(`/api/public/online-booking/${slug}`)
      .expect(200);
    expect(res.body.retention).toEqual(ONLINE_BOOKING_RETENTION);
  });
});
