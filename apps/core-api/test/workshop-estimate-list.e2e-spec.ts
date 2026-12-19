import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { WorkshopEstimateStatus } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SiteService } from '../src/site/site.service.js';
import {
  cleanupTestUsers,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  runWithTenantContext,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  addIsoDays,
  formatLocalDate,
  parseLocalDate,
  zonedWallClockToUtc,
} from '../src/workshop/workshop-planner.time.js';

jest.setTimeout(120000);

const DAY = 24 * 60 * 60 * 1000;

/** AUT-795: GET /api/workshop/estimates, the estimates of the active site as a cursor-paged list. */
describe('Workshop estimates list (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let tenantEmail: string;
  let adminToken: string;
  let customerId: string;
  let mainSiteId: string;
  const createdUserIds: string[] = [];
  const versionIds: Record<string, string> = {};

  const api = () => request(app.getHttpServer());
  const adminAuth = () => ({ Authorization: `Bearer ${adminToken}` });
  const now = Date.now();
  const SITE_TIME_ZONE = 'Europe/Vienna';
  const siteLocalDay = (daysAgo: number) =>
    addIsoDays(formatLocalDate(new Date(now), SITE_TIME_ZONE), -daysAgo);
  const siteLocalNoon = (isoDay: string) => {
    const { year, month, day } = parseLocalDate(isoDay);
    return zonedWallClockToUtc(SITE_TIME_ZONE, year, month, day, 12, 0);
  };

  async function createEstimateVersion(
    label: string,
    auth = adminAuth(),
    forCustomerId: string = customerId,
  ) {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2019,
        vin: `VIN-KVL-${randomUUID()}`,
        plate: `KV-${label}`,
        customer_id: forCustomerId,
      },
    });
    const order = await api()
      .post('/api/workshop/orders')
      .set(auth)
      .send({
        customerId: forCustomerId,
        vehicleId: vehicle.id,
        odometer: 120000,
        fuelLevel: 40,
        notes: label,
      })
      .expect(201);
    const created = await api()
      .post(`/api/workshop/orders/${order.body.id as string}/estimates`)
      .set(auth)
      .expect(201);
    return {
      orderId: order.body.id as string,
      orderNumber: order.body.order_number as string,
      versionId: created.body.versions[0].id as string,
    };
  }

  /** Puts a created version into the state under test without going through the send machinery. */
  async function setVersion(
    versionId: string,
    data: {
      status: WorkshopEstimateStatus;
      sentDaysAgo: number | null;
      validDays?: number;
    },
  ) {
    await prisma.workshopEstimateVersion.update({
      where: { id: versionId },
      data: {
        status: data.status,
        // A version sent on an earlier day was created that day; a draft or one sent today keeps its creation time (now).
        ...(data.sentDaysAgo === null || data.sentDaysAgo === 0
          ? {}
          : { createdAt: siteLocalNoon(siteLocalDay(data.sentDaysAgo)) }),
        sent_at:
          data.sentDaysAgo === null
            ? null
            : siteLocalNoon(siteLocalDay(data.sentDaysAgo)),
        valid_until:
          data.validDays === undefined
            ? null
            : new Date(now + data.validDays * DAY),
        total_gross: '192.00',
      },
    });
  }

  function list(
    query: Record<string, string | number> = {},
    auth = adminAuth(),
  ) {
    return api().get('/api/workshop/estimates').set(auth).query(query);
  }

  /** Drafts have no sent date; they sort by creation time, newest first (G was created after F). */
  const drafts = () => [versionIds.G, versionIds.F];

  const ids = (body: { data: { version_id: string }[] }) =>
    body.data.map((row) => row.version_id);

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();

    basePrisma = app.get<PrismaService>(PrismaService);
    const testTenant = await createTestTenant(basePrisma);
    tenantId = testTenant.tenantId;
    tenantEmail = testTenant.email;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    adminToken = createTestAuthToken(app.get(AuthService), testTenant);
    await seedReadySellerAndAccountingProfile(prisma, tenantId);
    mainSiteId = (
      await prisma.site.findFirstOrThrow({
        where: { tenant_id: tenantId },
        select: { id: true },
      })
    ).id;
    customerId = (
      await prisma.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: 'Anna',
          last_name: 'Beispiel',
          email: `kvl-${Date.now()}@example.com`,
          phone: '+43 660 1234567',
          type: 'PRIVATE',
          address_street: 'Hauptstraße 2',
          address_zip: '8010',
          address_city: 'Graz',
          address_country: 'AT',
        },
      })
    ).id;

    const states: [
      string,
      WorkshopEstimateStatus,
      number | null,
      number | undefined,
    ][] = [
      ['A', WorkshopEstimateStatus.SENT, 1, 30],
      ['B', WorkshopEstimateStatus.SENT, 2, 30],
      ['C', WorkshopEstimateStatus.APPROVED, 3, 30],
      ['D', WorkshopEstimateStatus.SENT, 4, -1],
      ['E', WorkshopEstimateStatus.SUPERSEDED, 5, 30],
      ['F', WorkshopEstimateStatus.DRAFT, null, undefined],
      ['G', WorkshopEstimateStatus.DRAFT, null, undefined],
    ];
    for (const [label, status, sentDaysAgo, validDays] of states) {
      const created = await createEstimateVersion(label);
      versionIds[label] = created.versionId;
      await setVersion(created.versionId, { status, sentDaysAgo, validDays });
    }
  });

  afterAll(async () => {
    await prisma.workshopEstimateBrandAssetReference.deleteMany();
    await prisma.notificationOutbox.deleteMany();
    await prisma.workshopEstimateApprovalToken.deleteMany();
    await prisma.workshopEstimateOverrun.deleteMany();
    await prisma.workshopEstimateVersion.deleteMany();
    await prisma.workshopEstimate.deleteMany();
    await prisma.workshopEstimateSequence.deleteMany();
    await prisma.workshopTaskLineItem.deleteMany();
    await prisma.workshopTask.deleteMany();
    await prisma.workshopOrder.deleteMany();
    await prisma.vehicle.deleteMany();
    await prisma.customerConsent.deleteMany();
    await prisma.customerCommunicationState.deleteMany();
    await prisma.customer.deleteMany();
    await cleanupTestUsers(basePrisma, createdUserIds);
    await teardownTestApp(app, prisma);
  });

  it('lists the versions of the site newest first, a newer draft before older sent ones, without superseded versions (AUT-2535)', async () => {
    const response = await list().expect(200);

    expect(ids(response.body)).toEqual([
      ...drafts(),
      versionIds.A,
      versionIds.B,
      versionIds.C,
      versionIds.D,
    ]);
    expect(response.body.meta).toEqual({ page_size: 50, next_cursor: null });
    expect(
      response.body.data.find(
        (row: { version_id: string }) => row.version_id === versionIds.A,
      ),
    ).toMatchObject({
      version_id: versionIds.A,
      estimate_number: expect.stringMatching(/^KV-\d{4}-\d{4}$/),
      version: 1,
      status: 'SENT',
      order_number: expect.stringMatching(/^WO-/),
      customer_id: customerId,
      customer_name: 'Anna Beispiel',
      vehicle_plate: 'KV-A',
      total_gross: '192.00',
    });
    const sentRow = response.body.data.find(
      (row: { version_id: string }) => row.version_id === versionIds.A,
    );
    expect(sentRow.sent_at).toEqual(expect.any(String));
    expect(sentRow.valid_until).toEqual(expect.any(String));
  });

  it('filters the approved estimates that deviate and whose customer was not informed (AUT-1928)', async () => {
    expect(ids((await list({ deviating: 'true' }).expect(200)).body)).toEqual(
      [],
    );

    const overrun = await prisma.workshopEstimateOverrun.create({
      data: {
        tenant_id: tenantId,
        workshop_estimate_version_id: versionIds.C,
        detected_at: new Date(),
        approved_total_gross: '192.00',
        detected_total_gross: '264.00',
        total_over_threshold: true,
      },
    });
    const deviating = await list({ deviating: 'true' }).expect(200);
    expect(ids(deviating.body)).toEqual([versionIds.C]);
    expect(deviating.body.data[0]).toMatchObject({
      status: 'APPROVED',
      current_total_gross: expect.any(String),
      deviation_pct: expect.any(String),
    });

    await prisma.workshopEstimateOverrun.update({
      where: { id: overrun.id },
      data: { notified_at: new Date(), notified_amount_gross: '264.00' },
    });
    expect(ids((await list({ deviating: 'true' }).expect(200)).body)).toEqual(
      [],
    );
    await list({ deviating: 'maybe' }).expect(400);
  });

  it('filters by status, with a sent version past its validity counting as EXPIRED', async () => {
    expect(ids((await list({ status: 'SENT' }).expect(200)).body)).toEqual([
      versionIds.A,
      versionIds.B,
    ]);
    expect(ids((await list({ status: 'APPROVED' }).expect(200)).body)).toEqual([
      versionIds.C,
    ]);
    const expired = await list({ status: 'EXPIRED' }).expect(200);
    expect(ids(expired.body)).toEqual([versionIds.D]);
    expect(expired.body.data[0].status).toBe('EXPIRED');
    expect(ids((await list({ status: 'DRAFT' }).expect(200)).body)).toEqual(
      drafts(),
    );
  });

  it('takes several statuses as an OR, a comma list or repeated (AUT-2535)', async () => {
    expect(
      ids((await list({ status: 'SENT,APPROVED' }).expect(200)).body),
    ).toEqual([versionIds.A, versionIds.B, versionIds.C]);
    expect(
      ids((await list({ status: 'SENT,EXPIRED' }).expect(200)).body),
    ).toEqual([versionIds.A, versionIds.B, versionIds.D]);
    expect(
      ids(
        (await list({ status: ['APPROVED', 'DRAFT'] as never }).expect(200))
          .body,
      ),
    ).toEqual([...drafts(), versionIds.C]);
    await list({ status: 'SENT,WAITING' }).expect(400);
  });

  it('pages across drafts, which have no sent date, without repeating or skipping one', async () => {
    const [firstDraft, secondDraft] = drafts();
    const first = await list({ status: 'DRAFT', pageSize: 1 }).expect(200);
    expect(ids(first.body)).toEqual([firstDraft]);
    const cursor = first.body.meta.next_cursor as string;
    expect(cursor).toEqual(expect.any(String));

    const second = await list({
      status: 'DRAFT',
      pageSize: 1,
      cursor,
    }).expect(200);
    expect(ids(second.body)).toEqual([secondDraft]);
    expect(second.body.meta.next_cursor).toBeNull();
  });

  it('shows superseded versions only when SUPERSEDED is asked for', async () => {
    expect(ids((await list().expect(200)).body)).not.toContain(versionIds.E);
    expect(
      ids((await list({ status: 'SUPERSEDED' }).expect(200)).body),
    ).toEqual([versionIds.E]);
  });

  it('filters by customer, order and the site-local sent range', async () => {
    expect((await list({ customerId }).expect(200)).body.data).toHaveLength(6);
    expect(
      (await list({ customerId: randomUUID() }).expect(200)).body.data,
    ).toEqual([]);

    const orderId = (
      await prisma.workshopEstimateVersion.findFirstOrThrow({
        where: { id: versionIds.B, tenant_id: tenantId },
        select: { estimate: { select: { workshop_order_id: true } } },
      })
    ).estimate.workshop_order_id;
    expect(ids((await list({ orderId }).expect(200)).body)).toEqual([
      versionIds.B,
    ]);

    // The range is read in the site's time zone, so the days are taken there, not in UTC.
    const day = (daysAgo: number) => siteLocalDay(daysAgo);
    const range = await list({ sentFrom: day(3), sentTo: day(2) }).expect(200);
    expect(ids(range.body)).toEqual(
      expect.arrayContaining([versionIds.B, versionIds.C]),
    );
    expect(ids(range.body)).not.toContain(versionIds.A);
    expect(ids(range.body)).not.toContain(versionIds.D);
  });

  it('pages with an opaque cursor that stays stable while newer estimates are sent', async () => {
    const firstPage = await list({ pageSize: 2 }).expect(200);
    expect(ids(firstPage.body)).toEqual(drafts());
    expect(firstPage.body.meta.page_size).toBe(2);
    const cursor = firstPage.body.meta.next_cursor as string;
    expect(cursor).toEqual(expect.any(String));

    // A newer estimate arrives between the pages; it must not shift or repeat anything on the next pages.
    const newer = await createEstimateVersion('N');
    await setVersion(newer.versionId, {
      status: WorkshopEstimateStatus.SENT,
      sentDaysAgo: 0,
      validDays: 30,
    });

    const secondPage = await list({ pageSize: 2, cursor }).expect(200);
    expect(ids(secondPage.body)).toEqual([versionIds.A, versionIds.B]);
    const thirdPage = await list({
      pageSize: 2,
      cursor: secondPage.body.meta.next_cursor,
    }).expect(200);
    expect(ids(thirdPage.body)).toEqual([versionIds.C, versionIds.D]);
    expect(thirdPage.body.meta.next_cursor).toBeNull();

    const seen = [
      ...ids(firstPage.body),
      ...ids(secondPage.body),
      ...ids(thirdPage.body),
    ];
    expect(new Set(seen).size).toBe(seen.length);
    expect(ids((await list().expect(200)).body)[0]).toBe(newer.versionId);
  });

  it('caps the page at 100 rows, refuses zero, a missing range end and unknown values', async () => {
    await list({ pageSize: 100 }).expect(200);
    await list({ pageSize: 101 }).expect(200);
    await list({ pageSize: 0 }).expect(400);
    await list({ pageSize: 'abc' }).expect(400);
    await list({ sentFrom: '2026-10-01' }).expect(400);
    await list({ status: 'WAITING' }).expect(400);
    await list({ customerId: 'not-a-uuid' }).expect(400);
  });

  it('carries the phone of the customer, "unknown" allowed for the requested follow-up and no follow-up yet (AUT-1929, AUT-2539)', async () => {
    const response = await list().expect(200);

    const row = response.body.data.find(
      (entry: { version_id: string }) => entry.version_id === versionIds.A,
    );
    expect(row).toMatchObject({
      version_id: versionIds.A,
      customer_phone: '+43 660 1234567',
      phone_contact: 'UNKNOWN',
      phone_consent_allowed: true,
      requested_by_customer: true,
      follow_up_call_block_reason: null,
      follow_up: null,
    });
  });

  /** A customer with its own SENT estimate, so blocking one customer never changes the other tests. */
  async function sentVersionOfNewCustomer(
    label: string,
    options: { validDays?: number; requested?: boolean } = {},
  ) {
    const own = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: label,
        last_name: 'Nachfass',
        email: `kvl-${label}-${randomUUID()}@example.com`,
        phone: '+43 660 7654321',
        type: 'PRIVATE',
        address_street: 'Hauptstraße 3',
        address_zip: '8010',
        address_city: 'Graz',
        address_country: 'AT',
      },
    });
    const created = await createEstimateVersion(label, adminAuth(), own.id);
    await setVersion(created.versionId, {
      status: WorkshopEstimateStatus.SENT,
      sentDaysAgo: 1,
      validDays: options.validDays ?? 30,
    });
    if (options.requested === false) {
      await prisma.workshopEstimate.updateMany({
        where: { versions: { some: { id: created.versionId } } },
        data: { requested_by_customer: false },
      });
    }
    return { customerId: own.id, versionId: created.versionId };
  }

  const rowOf = async (versionId: string) =>
    (await list({ pageSize: 100 }).expect(200)).body.data.find(
      (entry: { version_id: string }) => entry.version_id === versionId,
    );

  const followUpRoute = (versionId: string) =>
    `/api/workshop/estimates/${versionId}/follow-ups`;

  it('allows the follow-up call for an unknown customer on a requested estimate inside its validity (AUT-2539)', async () => {
    const { versionId } = await sentVersionOfNewCustomer('unknown');

    expect(await rowOf(versionId)).toMatchObject({
      phone_consent_allowed: true,
      follow_up_call_block_reason: null,
    });
    await api()
      .post(followUpRoute(versionId))
      .set(adminAuth())
      .send({ outcome: 'REACHED' })
      .expect(201);
  });

  it('refuses the call when the estimate was not requested by the customer, with the reason on the row (AUT-2539)', async () => {
    const { versionId } = await sentVersionOfNewCustomer('notreq', {
      requested: false,
    });

    expect(await rowOf(versionId)).toMatchObject({
      requested_by_customer: false,
      follow_up_call_block_reason: 'NOT_REQUESTED',
    });
    const response = await api()
      .post(followUpRoute(versionId))
      .set(adminAuth())
      .send({ outcome: 'REACHED' })
      .expect(409);
    expect(response.body).toMatchObject({
      code: 'ESTIMATE_FOLLOW_UP_CALL_NOT_ALLOWED',
      reason: 'NOT_REQUESTED',
    });
  });

  it('stores "vom Kunden angefragt" at creation: set by default, switchable off (AUT-2539)', async () => {
    const make = async (label: string, extra: object) => {
      const own = await prisma.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: label,
          last_name: 'Angefragt',
          type: 'PRIVATE',
          address_street: 'Hauptstraße 4',
          address_zip: '8010',
          address_city: 'Graz',
          address_country: 'AT',
        },
      });
      const vehicle = await prisma.vehicle.create({
        data: {
          tenant_id: tenantId,
          make: 'Skoda',
          model: 'Fabia',
          year: 2020,
          vin: `VIN-KVR-${randomUUID()}`,
          plate: `KR-${label}`,
          customer_id: own.id,
        },
      });
      const created = await api()
        .post('/api/workshop/estimates')
        .set(adminAuth())
        .send({ customerId: own.id, vehicleId: vehicle.id, ...extra })
        .expect(201);
      return prisma.workshopEstimate.findFirstOrThrow({
        where: { id: created.body.estimateId as string },
        select: { requested_by_customer: true },
      });
    };

    expect((await make('dflt', {})).requested_by_customer).toBe(true);
    expect(
      (await make('off', { requested_by_customer: false })).requested_by_customer,
    ).toBe(false);
  });

  it('refuses the call after the validity and, without validity, 30 days after creation (AUT-2539)', async () => {
    // D is a SENT version whose validity ended yesterday.
    expect(await rowOf(versionIds.D)).toMatchObject({
      follow_up_call_block_reason: 'WINDOW_PASSED',
    });
    const response = await api()
      .post(followUpRoute(versionIds.D))
      .set(adminAuth())
      .send({ outcome: 'REACHED' })
      .expect(409);
    expect(response.body).toMatchObject({ reason: 'WINDOW_PASSED' });

    const { versionId } = await sentVersionOfNewCustomer('nolimit');
    await prisma.workshopEstimateVersion.update({
      where: { id: versionId },
      data: { valid_until: null, createdAt: new Date(now - 31 * DAY) },
    });
    expect(await rowOf(versionId)).toMatchObject({
      follow_up_call_block_reason: 'WINDOW_PASSED',
    });
    await api()
      .post(followUpRoute(versionId))
      .set(adminAuth())
      .send({ outcome: 'REACHED' })
      .expect(409);
  });

  it('"Kunde will keine Anrufe" blocks the customer at once, with date, member and audit entry (AUT-2539)', async () => {
    const { customerId: blockedId, versionId } =
      await sentVersionOfNewCustomer('nocalls');

    const response = await api()
      .post(`/api/workshop/estimates/${versionId}/no-calls`)
      .set(adminAuth())
      .expect(200);
    expect(response.body).toMatchObject({ customer_id: blockedId });
    expect(new Date(response.body.blocked_at as string).getTime()).not.toBeNaN();
    expect(response.body.blocked_by_member_id).toEqual(expect.any(String));

    const revoked = await prisma.customerConsent.findMany({
      where: { customer_id: blockedId, channel: 'PHONE', status: 'REVOKED' },
    });
    expect(revoked.length).toBeGreaterThan(0);
    expect(revoked.every((e) => e.actor_member_id === response.body.blocked_by_member_id)).toBe(true);
    expect(revoked.every((e) => e.revoked_at !== null)).toBe(true);
    expect(
      await prisma.auditLog.count({
        where: {
          entity_type: 'CustomerConsent',
          entity_id: { in: revoked.map((e) => e.id) },
        },
      }),
    ).toBe(revoked.length);

    // A blocked customer never shows as callable and the call is refused, also for the follow-up purpose.
    expect(await rowOf(versionId)).toMatchObject({
      phone_contact: 'BLOCKED',
      phone_consent_allowed: false,
      follow_up_call_block_reason: 'CONTACT_BLOCKED',
    });
    const refused = await api()
      .post(followUpRoute(versionId))
      .set(adminAuth())
      .send({ outcome: 'REACHED' })
      .expect(409);
    expect(refused.body).toMatchObject({ reason: 'CONTACT_BLOCKED' });
  });

  it('records a follow-up per estimate version: current entry on the list, history with who and when (AUT-1929)', async () => {
    const route = `/api/workshop/estimates/${versionIds.B}/follow-ups`;

    const first = await api()
      .post(route)
      .set(adminAuth())
      .send({ outcome: 'NO_ANSWER', note: 'Mailbox' })
      .expect(201);
    expect(first.body).toMatchObject({
      outcome: 'NO_ANSWER',
      status: 'IN_PROGRESS',
      note: 'Mailbox',
      is_current: true,
    });
    await api()
      .post(route)
      .set(adminAuth())
      .send({ outcome: 'DECLINED' })
      .expect(201);

    const row = (await list().expect(200)).body.data.find(
      (entry: { version_id: string }) => entry.version_id === versionIds.B,
    );
    expect(row.follow_up).toMatchObject({
      outcome: 'DECLINED',
      status: 'DONE',
      is_current: true,
    });
    const history = await api().get(route).set(adminAuth()).expect(200);
    expect(
      history.body.data.map((entry: { outcome: string }) => entry.outcome),
    ).toEqual(['DECLINED', 'NO_ANSWER']);
    expect(history.body.data[1].is_current).toBe(false);
  });

  it('refuses a follow-up on a draft with ESTIMATE_FOLLOW_UP_NOT_SENT and stores nothing; an approved version is refused too (AUT-2529)', async () => {
    const draftRoute = `/api/workshop/estimates/${versionIds.F}/follow-ups`;
    const response = await api()
      .post(draftRoute)
      .set(adminAuth())
      .send({ outcome: 'REACHED' })
      .expect(409);
    expect(response.body).toMatchObject({
      code: 'ESTIMATE_FOLLOW_UP_NOT_SENT',
    });
    expect(
      await prisma.followUpEntry.count({
        where: { workshop_estimate_version_id: versionIds.F },
      }),
    ).toBe(0);
    expect(
      (await api().get(draftRoute).set(adminAuth()).expect(200)).body.data,
    ).toEqual([]);

    await api()
      .post(`/api/workshop/estimates/${versionIds.C}/follow-ups`)
      .set(adminAuth())
      .send({ outcome: 'REACHED' })
      .expect(409);
  });

  it('refuses a follow-up in the past, for an unknown version and via the vehicle route (AUT-1929)', async () => {
    const route = `/api/workshop/estimates/${versionIds.A}/follow-ups`;
    await api()
      .post(route)
      .set(adminAuth())
      .send({ outcome: 'REACHED', follow_up_on: siteLocalDay(5) })
      .expect(400);
    await api()
      .post(`/api/workshop/estimates/${randomUUID()}/follow-ups`)
      .set(adminAuth())
      .send({ outcome: 'REACHED' })
      .expect(404);
    await api()
      .post('/api/follow-ups')
      .set(adminAuth())
      .send({
        subject_type: 'ESTIMATE_VERSION',
        subject_id: versionIds.A,
        outcome: 'REACHED',
      })
      .expect(400);
  });

  it('refuses a TECH session like the other estimate routes', async () => {
    const techFirebaseUid = `kvl-tech-${randomUUID()}`;
    const techEmail = `${techFirebaseUid}@example.com`;
    const techUser = await basePrisma.user.create({
      data: { firebaseUid: techFirebaseUid, email: techEmail },
    });
    createdUserIds.push(techUser.id);
    await seedTestTenantMember(basePrisma, {
      tenantId,
      userId: techUser.id,
      role: 'TECH',
    });
    const techToken = app.get(AuthService).createTestToken({
      sub: techFirebaseUid,
      email: techEmail,
      tenantId,
      role: 'TECH',
    });

    await list({}, { Authorization: `Bearer ${techToken}` }).expect(403);
    const tech = { Authorization: `Bearer ${techToken}` };
    const route = `/api/workshop/estimates/${versionIds.A}/follow-ups`;
    await api().get(route).set(tech).expect(403);
    await api().post(route).set(tech).send({ outcome: 'REACHED' }).expect(403);
    await api()
      .post(`/api/workshop/estimates/${versionIds.A}/no-calls`)
      .set(tech)
      .expect(403);
  });

  /** GET and POST on the follow-up routes of a version this session must not see: 404, and nothing is written. */
  async function expectFollowUpHidden(
    versionId: string,
    auth: Record<string, string>,
  ) {
    const route = `/api/workshop/estimates/${versionId}/follow-ups`;
    const before = await prisma.followUpEntry.count({
      where: { workshop_estimate_version_id: versionId },
    });
    await api().get(route).set(auth).expect(404);
    await api().post(route).set(auth).send({ outcome: 'REACHED' }).expect(404);
    expect(
      await prisma.followUpEntry.count({
        where: { workshop_estimate_version_id: versionId },
      }),
    ).toBe(before);
  }

  it('does not list the estimates of another tenant', async () => {
    const otherTenant = await createTestTenant(basePrisma);
    const other = {
      Authorization: `Bearer ${createTestAuthToken(app.get(AuthService), otherTenant)}`,
    };

    const response = await list({}, other).expect(200);
    expect(response.body.data).toEqual([]);
    await expectFollowUpHidden(versionIds.A, other);
  });

  it('lists only the estimates of the active site, never those of another site of the tenant', async () => {
    const second = await runWithTenantContext(tenantId, async () => {
      const legalEntity = await prisma.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenantId },
        select: { id: true },
      });
      const user = await prisma.user.findFirstOrThrow({
        where: { email: tenantEmail },
        select: { id: true },
      });
      const siteService = app.get(SiteService);
      const site = await siteService.createSite({
        legalEntityId: legalEntity.id,
        code: 'KVL-SECOND',
        name: 'Zweiter Standort',
      });
      await siteService.addSiteMembership(site.id, { userId: user.id });
      return site;
    });
    await api()
      .patch('/api/me/active-site')
      .set(adminAuth())
      .send({ siteId: second.id })
      .expect(200);

    try {
      // Nothing of the first site shows up, and an estimate made on the second site appears only here.
      expect((await list().expect(200)).body.data).toEqual([]);
      await expectFollowUpHidden(versionIds.A, adminAuth());
      const onSecond = await createEstimateVersion('S2');
      await setVersion(onSecond.versionId, {
        status: WorkshopEstimateStatus.SENT,
        sentDaysAgo: 1,
        validDays: 30,
      });
      expect(ids((await list().expect(200)).body)).toEqual([
        onSecond.versionId,
      ]);
    } finally {
      await api()
        .patch('/api/me/active-site')
        .set(adminAuth())
        .send({ siteId: mainSiteId })
        .expect(200);
    }

    const back = ids((await list({ pageSize: 100 }).expect(200)).body);
    expect(back).toContain(versionIds.A);
    expect(back.length).toBeGreaterThanOrEqual(6);
  });
});
