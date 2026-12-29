import { createE2eApp } from './helpers/e2e-suite.js';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  addIsoDays,
  viennaIsoDay,
} from '../src/vehicle-stock/gewaehrleistung/gewaehrleistung-status.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { stubFirebaseAdminAuthForCustomClaimsE2e } from './helpers/firebase-auth-e2e-mocks.js';
import { teardownTestApp } from './test-lifecycle.js';

type Row = {
  id: string;
  follow_up: {
    outcome: string;
    status: string;
    note: string | null;
    actor_name: string | null;
    follow_up_on: string | null;
  } | null;
  work_order: { id: string; order_number: string; status: string } | null;
  stand: 'OPEN' | 'IN_PROGRESS' | 'DONE';
};

describe('Gewährleistung follow-up (e2e, AUT-1769)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let token: string;
  let otherToken: string;
  let techToken: string;
  let salesToken: string;
  let siteId: string;
  const saleIds: string[] = [];
  let otherSaleId: string;
  const today = viennaIsoDay(new Date());

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    const authService = app.get(AuthService);

    const tenant = await createTestTenant(prisma, 'aut-1769-follow-up');
    tenantId = tenant.tenantId;
    token = createTestAuthToken(authService, tenant);
    siteId = await resolveTestMainSiteId(prisma, tenantId);
    await prisma.user.update({
      where: { firebaseUid: tenant.firebaseUid },
      data: { active_site_id: siteId },
    });
    const techUid = `e2e-tech-follow-up-${Date.now()}`;
    const techUser = await prisma.user.create({
      data: { firebaseUid: techUid, email: `${techUid}@test.local` },
    });
    await seedTestTenantMember(prisma, {
      tenantId,
      userId: techUser.id,
      role: 'TECH',
    });
    techToken = authService.createTestToken({
      sub: techUid,
      email: techUser.email,
      tenantId,
      role: 'TECH',
    });

    const salesUid = `e2e-sales-follow-up-${Date.now()}`;
    const salesUser = await prisma.user.create({
      data: { firebaseUid: salesUid, email: `${salesUid}@test.local` },
    });
    await seedTestTenantMember(prisma, {
      tenantId,
      userId: salesUser.id,
      role: 'SALES',
    });
    // seedTestTenantMember clears the active site; the list is site-scoped, so grant the site and select it.
    await createTenantAwarePrisma(prisma, tenantId).siteMembership.create({
      data: {
        tenant_id: tenantId,
        user_id: salesUser.id,
        site_id: siteId,
        is_active: true,
      },
    });
    await prisma.user.update({
      where: { id: salesUser.id },
      data: { active_site_id: siteId },
    });
    salesToken = authService.createTestToken({
      sub: salesUid,
      email: salesUser.email,
      tenantId,
      role: 'SALES',
    });

    const other = await createTestTenant(prisma, 'aut-1769-follow-up-other');
    otherTenantId = other.tenantId;
    otherToken = createTestAuthToken(authService, other);
    const otherSite = await resolveTestMainSiteId(prisma, otherTenantId);
    await prisma.user.update({
      where: { firebaseUid: other.firebaseUid },
      data: { active_site_id: otherSite },
    });

    for (let i = 1; i <= 3; i += 1) {
      saleIds.push(await seedSale(tenantId, siteId, i));
    }
    otherSaleId = await seedSale(otherTenantId, otherSite, 9);
  });

  afterAll(async () => {
    for (const id of [tenantId, otherTenantId]) {
      if (id) await cleanupTestTenantGraph(prisma, id);
    }
    await teardownTestApp(app, prisma);
  });

  async function seedSale(
    scopeTenantId: string,
    saleSiteId: string,
    n: number,
  ) {
    const scoped = createTenantAwarePrisma(prisma, scopeTenantId);
    const buyer = await scoped.customer.create({
      data: {
        tenant_id: scopeTenantId,
        type: 'PRIVATE',
        first_name: 'Synthetic',
        last_name: `Buyer ${n}`,
      },
    });
    const vehicle = await scoped.vehicle.create({
      data: {
        tenant_id: scopeTenantId,
        site_id: saleSiteId,
        make: 'Synthetic',
        model: `FU ${n}`,
        year: 2020,
      },
    });
    const sale = await scoped.vehicleSale.create({
      data: {
        tenant_id: scopeTenantId,
        site_id: saleSiteId,
        sale_number: `FU-${scopeTenantId.slice(0, 6)}-${n}`,
        status: 'INVOICED',
        vehicle_id: vehicle.id,
        customer_id: buyer.id,
        sale_price: 1000,
        buyer_is_consumer: true,
        gewaehrleistung_ends_on: new Date(
          `${addIsoDays(today, 5 + n)}T00:00:00.000Z`,
        ),
        gewaehrleistung_rule_version: 'synthetic-test-rule',
      },
    });
    return sale.id;
  }

  const list = (query = '', bearer = token) =>
    request(app.getHttpServer())
      .get(`/api/vehicle-stock/gewaehrleistung-due?endsWithinDays=30${query}`)
      .set('Authorization', `Bearer ${bearer}`)
      .expect(200);

  const record = (body: object, bearer = token) =>
    request(app.getHttpServer())
      .post('/api/follow-ups')
      .set('Authorization', `Bearer ${bearer}`)
      .send({ subject_type: 'GEWAEHRLEISTUNG_SALE', ...body });

  it('lists every sale as open before a first entry', async () => {
    const response = await list();
    expect(
      (response.body.data as Row[]).every((row) => row.follow_up === null),
    ).toBe(true);
    const open = await list('&followUpStand=OPEN');
    expect(open.body.data).toHaveLength(3);
  });

  it('records the result with note, resubmission and actor, and the list shows the stand', async () => {
    const resubmit = addIsoDays(today, 3);
    const created = await record({
      subject_id: saleIds[0],
      outcome: 'NO_ANSWER',
      note: 'Mailbox, try again',
      follow_up_on: resubmit,
    }).expect(201);
    expect(created.body).toMatchObject({
      outcome: 'NO_ANSWER',
      status: 'IN_PROGRESS',
      note: 'Mailbox, try again',
      follow_up_on: resubmit,
      is_current: true,
    });
    expect(created.body.actor_name).toEqual(expect.any(String));

    const row = ((await list()).body.data as Row[]).find(
      (r) => r.id === saleIds[0],
    );
    expect(row?.follow_up).toMatchObject({
      outcome: 'NO_ANSWER',
      status: 'IN_PROGRESS',
      note: 'Mailbox, try again',
      follow_up_on: resubmit,
    });
    // A second user (SALES, same tenant) sees the stand and who recorded it: it is stored, not session state.
    const seenBySales = (await list('&followUpStand=IN_PROGRESS', salesToken))
      .body.data as Row[];
    expect(seenBySales.map((r) => r.id)).toEqual([saleIds[0]]);
    expect(seenBySales[0].follow_up).toMatchObject({
      outcome: 'NO_ANSWER',
      status: 'IN_PROGRESS',
      actor_name: created.body.actor_name,
    });
  });

  it('shows the follow-up in the customer history of the buyer (AUT-3671)', async () => {
    const sale = await createTenantAwarePrisma(
      prisma,
      tenantId,
    ).vehicleSale.findFirstOrThrow({
      where: { id: saleIds[0], tenant_id: tenantId },
      select: { customer_id: true },
    });

    const response = await request(app.getHttpServer())
      .get(
        `/api/customers/${sale.customer_id}/activity?types=warranty_follow_up`,
      )
      .set('Authorization', `Bearer ${token}`)
      .expect(200);

    expect(response.body.data).toEqual([
      expect.objectContaining({
        type: 'warranty_follow_up',
        ref_link: `/vehicle-stock/sales/${saleIds[0]}`,
      }),
    ]);
    expect(JSON.stringify(response.body.data)).toContain('Mailbox, try again');
  });

  it('keeps the history and moves the stand on with the latest entry; done cases leave the active view', async () => {
    await record({
      subject_id: saleIds[0],
      outcome: 'DECLINED',
    }).expect(201);
    const history = await request(app.getHttpServer())
      .get(
        `/api/follow-ups?subject_type=GEWAEHRLEISTUNG_SALE&subject_id=${saleIds[0]}`,
      )
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(
      history.body.data.map((e: { outcome: string }) => e.outcome),
    ).toEqual(['DECLINED', 'NO_ANSWER']);
    expect(
      history.body.data.filter((e: { is_current: boolean }) => e.is_current),
    ).toHaveLength(1);

    const active = (await list('&followUpStand=ACTIVE')).body.data as Row[];
    expect(active.map((r) => r.id)).not.toContain(saleIds[0]);
    expect(active).toHaveLength(2);
    const done = (await list('&followUpStand=DONE')).body.data as Row[];
    expect(done.map((r) => r.id)).toEqual([saleIds[0]]);
    expect((await list()).body.data).toHaveLength(3);
  });

  it('applies the stand filter to the cursor list and the capped count', async () => {
    const handshake = await request(app.getHttpServer())
      .post('/api/auth/scope-context')
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    const context = handshake.body.scopeContext as string;
    const cursor = await request(app.getHttpServer())
      .get(
        '/api/vehicle-stock/gewaehrleistung-due?endsWithinDays=30&pagination=cursor&followUpStand=ACTIVE',
      )
      .set('Authorization', `Bearer ${token}`)
      .set(SCOPE_CONTEXT_HEADER, context)
      .expect(200);
    expect(cursor.body.data).toHaveLength(2);
    const count = await request(app.getHttpServer())
      .get(
        '/api/vehicle-stock/gewaehrleistung-due/capped-count?endsWithinDays=30&followUpStand=DONE',
      )
      .set('Authorization', `Bearer ${token}`)
      .set(SCOPE_CONTEXT_HEADER, context)
      .expect(200);
    expect(count.body).toMatchObject({ count: 1, isCapped: false });
  });

  it('shows the open workshop order of the vehicle with its number', async () => {
    const scoped = createTenantAwarePrisma(prisma, tenantId);
    const sale = await scoped.vehicleSale.findFirstOrThrow({
      where: { id: saleIds[1] },
      select: { vehicle_id: true, customer_id: true },
    });
    const order = await scoped.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        customer_id: sale.customer_id,
        vehicle_id: sale.vehicle_id,
        order_number: 'WO-FU-1769',
        status: 'SCHEDULED',
        odometer: 0,
        fuel_level: 50,
        scheduled_start_at: new Date(`${addIsoDays(today, 2)}T09:00:00.000Z`),
      },
    });
    const row = ((await list()).body.data as Row[]).find(
      (r) => r.id === saleIds[1],
    );
    expect(row?.work_order).toMatchObject({
      id: order.id,
      order_number: 'WO-FU-1769',
      status: 'SCHEDULED',
    });
  });

  it('rejects a resubmission day in the past or beyond a year', async () => {
    await record({
      subject_id: saleIds[2],
      outcome: 'REACHED',
      follow_up_on: addIsoDays(today, -1),
    }).expect(400);
    await record({
      subject_id: saleIds[2],
      outcome: 'REACHED',
      follow_up_on: addIsoDays(today, 400),
    }).expect(400);
    await record({ subject_id: saleIds[2], outcome: 'BOGUS' }).expect(400);
  });

  it('does not reach a sale of another tenant', async () => {
    await record({ subject_id: otherSaleId, outcome: 'REACHED' }).expect(404);
    await request(app.getHttpServer())
      .get(
        `/api/follow-ups?subject_type=GEWAEHRLEISTUNG_SALE&subject_id=${saleIds[0]}`,
      )
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(404);
    const otherList = await request(app.getHttpServer())
      .get('/api/vehicle-stock/gewaehrleistung-due?endsWithinDays=30')
      .set('Authorization', `Bearer ${otherToken}`)
      .expect(200);
    expect(
      (otherList.body.data as Row[]).every((r) => r.follow_up === null),
    ).toBe(true);
  });

  it('denies the TECH role on the write and the read route', async () => {
    await record(
      { subject_id: saleIds[2], outcome: 'REACHED' },
      techToken,
    ).expect(403);
    await request(app.getHttpServer())
      .get(
        `/api/follow-ups?subject_type=GEWAEHRLEISTUNG_SALE&subject_id=${saleIds[2]}`,
      )
      .set('Authorization', `Bearer ${techToken}`)
      .expect(403);
  });

  it('keeps the entry with an empty actor when its member is removed from the tenant', async () => {
    const leaverUid = `e2e-leaver-follow-up-${Date.now()}`;
    const leaver = await prisma.user.create({
      data: { firebaseUid: leaverUid, email: `${leaverUid}@test.local` },
    });
    await seedTestTenantMember(prisma, {
      tenantId,
      userId: leaver.id,
      role: 'SALES',
    });
    const scoped = createTenantAwarePrisma(prisma, tenantId);
    await scoped.siteMembership.create({
      data: {
        tenant_id: tenantId,
        user_id: leaver.id,
        site_id: siteId,
        is_active: true,
      },
    });
    await prisma.user.update({
      where: { id: leaver.id },
      data: { active_site_id: siteId },
    });
    const leaverToken = app.get(AuthService).createTestToken({
      sub: leaverUid,
      email: leaver.email,
      tenantId,
      role: 'SALES',
    });
    await record(
      { subject_id: saleIds[2], outcome: 'NO_ANSWER' },
      leaverToken,
    ).expect(201);
    const member = await scoped.tenantMember.findFirstOrThrow({
      where: { tenant_id: tenantId, user_id: leaver.id },
    });

    // Removing a member syncs Firebase claims; there is no IdP in CI.
    stubFirebaseAdminAuthForCustomClaimsE2e();
    // The actor FK nulls only `actor_member_id`; `tenant_id` is NOT NULL and must survive the member delete.
    await request(app.getHttpServer())
      .delete(`/api/tenant-members/${member.id}`)
      .set('Authorization', `Bearer ${token}`)
      .expect(204);

    const history = await request(app.getHttpServer())
      .get(
        `/api/follow-ups?subject_type=GEWAEHRLEISTUNG_SALE&subject_id=${saleIds[2]}`,
      )
      .set('Authorization', `Bearer ${token}`)
      .expect(200);
    expect(history.body.data).toHaveLength(1);
    expect(history.body.data[0]).toMatchObject({
      outcome: 'NO_ANSWER',
      actor_name: null,
    });
  });

  describe('the stand follows the real appointment (AUT-3663)', () => {
    let orderSeq = 0;

    async function book(
      saleId: string,
      data: {
        dayOffset: number;
        status?: 'SCHEDULED' | 'COMPLETED';
        atSiteId?: string;
        /** Exact instant the order was created and scheduled, instead of the day offset. */
        at?: Date;
      },
    ) {
      const scoped = createTenantAwarePrisma(prisma, tenantId);
      const sale = await scoped.vehicleSale.findFirstOrThrow({
        where: { id: saleId },
        select: { vehicle_id: true, customer_id: true },
      });
      orderSeq += 1;
      return scoped.workshopOrder.create({
        data: {
          tenant_id: tenantId,
          site_id: data.atSiteId ?? siteId,
          customer_id: sale.customer_id,
          vehicle_id: sale.vehicle_id,
          order_number: `WO-3663-${orderSeq}`,
          status: data.status ?? 'SCHEDULED',
          odometer: 0,
          fuel_level: 50,
          scheduled_start_at:
            data.at ??
            new Date(`${addIsoDays(today, data.dayOffset)}T09:00:00.000Z`),
          ...(data.at ? { createdAt: data.at } : {}),
        },
      });
    }

    const rowOf = async (saleId: string, stand = 'ALL') =>
      ((await list(`&followUpStand=${stand}`)).body.data as Row[]).find(
        (r) => r.id === saleId,
      );

    it('keeps "Termin vereinbart" without an appointment in progress and in the work list', async () => {
      const saleId = await seedSale(tenantId, siteId, 11);
      const created = await record({
        subject_id: saleId,
        outcome: 'APPOINTMENT_BOOKED',
      }).expect(201);
      expect(created.body.status).toBe('IN_PROGRESS');
      expect((await rowOf(saleId, 'ACTIVE'))?.stand).toBe('IN_PROGRESS');
      expect(await rowOf(saleId, 'IN_PROGRESS')).toBeDefined();
      expect(await rowOf(saleId, 'DONE')).toBeUndefined();
    });

    it('closes the case on booking without a second step and reopens it on cancel', async () => {
      const saleId = await seedSale(tenantId, siteId, 12);
      expect((await rowOf(saleId, 'OPEN'))?.stand).toBe('OPEN');

      const order = await book(saleId, { dayOffset: 3 });
      expect(await rowOf(saleId, 'ACTIVE')).toBeUndefined();
      expect(await rowOf(saleId, 'OPEN')).toBeUndefined();
      expect((await rowOf(saleId, 'DONE'))?.stand).toBe('DONE');

      await request(app.getHttpServer())
        .post(`/api/workshop/orders/${order.id}/cancel`)
        .send({ reason: 'DUPLICATE' })
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      expect((await rowOf(saleId, 'ACTIVE'))?.stand).toBe('OPEN');
      expect(await rowOf(saleId, 'DONE')).toBeUndefined();
    });

    it('returns "Termin vereinbart" as done with a booked appointment', async () => {
      const saleId = await seedSale(tenantId, siteId, 13);
      await book(saleId, { dayOffset: 2 });
      const created = await record({
        subject_id: saleId,
        outcome: 'APPOINTMENT_BOOKED',
      }).expect(201);
      expect(created.body.status).toBe('DONE');
    });

    it('ignores a missed booking and a booking of a site outside the list', async () => {
      const saleId = await seedSale(tenantId, siteId, 14);
      const scoped = createTenantAwarePrisma(prisma, tenantId);
      const mainSite = await scoped.site.findFirstOrThrow({
        where: { id: siteId },
        select: { legal_entity_id: true },
      });
      const otherSite = await scoped.site.create({
        data: {
          tenant_id: tenantId,
          legal_entity_id: mainSite.legal_entity_id,
          name: 'Second site',
          code: 'S3663',
        },
      });
      await book(saleId, { dayOffset: -2 });
      await book(saleId, { dayOffset: 4, atSiteId: otherSite.id });
      expect((await rowOf(saleId, 'ACTIVE'))?.stand).toBe('OPEN');
    });

    it('is not closed by a visit that was over before the appointment was agreed', async () => {
      const saleId = await seedSale(tenantId, siteId, 16);
      await book(saleId, {
        dayOffset: 0,
        status: 'COMPLETED',
        at: new Date(),
      });
      await record({
        subject_id: saleId,
        outcome: 'APPOINTMENT_BOOKED',
      }).expect(201);
      expect((await rowOf(saleId, 'ACTIVE'))?.stand).toBe('IN_PROGRESS');
      expect(await rowOf(saleId, 'DONE')).toBeUndefined();
    });

    it('stays done once the agreed appointment took place', async () => {
      const saleId = await seedSale(tenantId, siteId, 15);
      await record({
        subject_id: saleId,
        outcome: 'APPOINTMENT_BOOKED',
      }).expect(201);
      await book(saleId, { dayOffset: 0, status: 'COMPLETED' });
      expect((await rowOf(saleId, 'DONE'))?.stand).toBe('DONE');
      expect(await rowOf(saleId, 'ACTIVE')).toBeUndefined();
    });
  });

  describe('calls and consent without an earlier grant (AUT-3688)', () => {
    let saleId: string;
    let customerId: string;
    const consent = {
      grant_phone_consent: true,
      phone_consent_text_version: 'pickerl-phone-v1',
      phone_consent_text_snapshot: 'Synthetic consent wording',
      phone_consent_text_language: 'de',
    };
    // Granting stores the phone number encrypted; the CI e2e job sets no key.
    const previousKey = process.env.SECRET_ENCRYPTION_KEY;

    afterAll(() => {
      if (previousKey === undefined) delete process.env.SECRET_ENCRYPTION_KEY;
      else process.env.SECRET_ENCRYPTION_KEY = previousKey;
    });

    beforeAll(async () => {
      process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString(
        'base64',
      );
      saleId = await seedSale(tenantId, siteId, 21);
      const scoped = createTenantAwarePrisma(prisma, tenantId);
      ({ customer_id: customerId } = await scoped.vehicleSale.findFirstOrThrow({
        where: { id: saleId },
        select: { customer_id: true },
      }));
      await scoped.customer.update({
        where: { id: customerId },
        data: { phone: '+43 660 0000021' },
      });
    });

    const contactOf = async () =>
      ((await list()).body.data as Array<Row & { phone_contact: string }>).find(
        (r) => r.id === saleId,
      )?.phone_contact;

    const callReason = (body: object, bearer = salesToken) =>
      request(app.getHttpServer())
        .post('/api/follow-ups/call-reasons')
        .set('Authorization', `Bearer ${bearer}`)
        .send(body);

    it('tells never asked, granted and withdrawn apart', async () => {
      expect(await contactOf()).toBe('UNKNOWN');
      await record(
        { subject_id: saleId, outcome: 'REACHED', ...consent },
        salesToken,
      ).expect(201);
      expect(await contactOf()).toBe('GRANTED');
      await record(
        { subject_id: saleId, outcome: 'REACHED', revoke_phone_consent: true },
        salesToken,
      ).expect(201);
      expect(await contactOf()).toBe('BLOCKED');
    });

    it('stores the call reason as an audit entry of the sale', async () => {
      await callReason({ sale_id: saleId, reason: 'SAFETY_RECALL' }).expect(
        201,
      );
      const scoped = createTenantAwarePrisma(prisma, tenantId);
      const entry = await scoped.auditLog.findFirstOrThrow({
        where: {
          tenant_id: tenantId,
          entity_type: 'VehicleSale',
          entity_id: saleId,
          source: 'gewaehrleistung.call-reason',
        },
      });
      expect(entry.after).toMatchObject({
        call_reason: 'SAFETY_RECALL',
        customer_id: customerId,
      });
    });

    it('refuses an unknown reason, a foreign sale and the TECH role', async () => {
      await callReason({ sale_id: saleId, reason: 'ADVERTISING' }).expect(400);
      const foreign = await callReason({
        sale_id: otherSaleId,
        reason: 'SAFETY_RECALL',
      }).expect(404);
      expect(foreign.body.code).toBe('VEHICLE_SALE_NOT_FOUND');
      await callReason(
        { sale_id: saleId, reason: 'SAFETY_RECALL' },
        techToken,
      ).expect(403);
    });

    it('keeps granting locked while processing is restricted and saves no entry', async () => {
      const scoped = createTenantAwarePrisma(prisma, tenantId);
      await scoped.customer.update({
        where: { id: customerId },
        data: { legacy_restricted_at: new Date() },
      });
      const before = await scoped.followUpEntry.count({
        where: { tenant_id: tenantId, vehicle_sale_id: saleId },
      });

      const refused = await record(
        { subject_id: saleId, outcome: 'REACHED', ...consent },
        salesToken,
      ).expect(400);

      expect(refused.body.code).toBe('PICKERL_CONSENT_BLOCKED');
      expect(
        await scoped.followUpEntry.count({
          where: { tenant_id: tenantId, vehicle_sale_id: saleId },
        }),
      ).toBe(before);
    });
  });

  describe('across sites (AUT-3658)', () => {
    let grazSiteId: string;
    let grazSaleId: string;
    let foreignSaleId: string;
    let advisorToken: string;

    beforeAll(async () => {
      const scoped = createTenantAwarePrisma(prisma, tenantId);
      const { legal_entity_id } = await scoped.site.findFirstOrThrow({
        where: { id: siteId, tenant_id: tenantId },
        select: { legal_entity_id: true },
      });
      const createSite = async (code: string) =>
        (
          await scoped.site.create({
            data: {
              tenant_id: tenantId,
              legal_entity_id,
              code,
              name: code,
            },
          })
        ).id;
      grazSiteId = await createSite('GRZ');
      // The advisor has no membership on this site.
      const foreignSiteId = await createSite('LNZ');
      grazSaleId = await seedSale(tenantId, grazSiteId, 4);
      foreignSaleId = await seedSale(tenantId, foreignSiteId, 5);

      const uid = `e2e-advisor-follow-up-${Date.now()}`;
      const advisor = await prisma.user.create({
        data: { firebaseUid: uid, email: `${uid}@test.local` },
      });
      await seedTestTenantMember(prisma, {
        tenantId,
        userId: advisor.id,
        role: 'SALES',
      });
      for (const site_id of [siteId, grazSiteId]) {
        await scoped.siteMembership.create({
          data: {
            tenant_id: tenantId,
            user_id: advisor.id,
            site_id,
            is_active: true,
          },
        });
      }
      await prisma.user.update({
        where: { id: advisor.id },
        data: { active_site_id: siteId },
      });
      advisorToken = app.get(AuthService).createTestToken({
        sub: uid,
        email: advisor.email,
        tenantId,
        role: 'SALES',
      });
    });

    const historyOf = (saleId: string) =>
      request(app.getHttpServer())
        .get(
          `/api/follow-ups?subject_type=GEWAEHRLEISTUNG_SALE&subject_id=${saleId}`,
        )
        .set('Authorization', `Bearer ${advisorToken}`);

    it('records and reads a sale of another authorized site while the active site is MAIN', async () => {
      const listed = (await list('&siteId=ALL', advisorToken)).body
        .data as Row[];
      expect(listed.map((r) => r.id)).toContain(grazSaleId);
      const selected = (await list(`&siteId=${grazSiteId}`, advisorToken)).body
        .data as Row[];
      expect(selected.map((r) => r.id)).toEqual([grazSaleId]);

      await historyOf(grazSaleId).expect(200, { data: [] });
      await record(
        { subject_id: grazSaleId, outcome: 'NO_ANSWER', note: 'Graz' },
        advisorToken,
      ).expect(201);
      const history = await historyOf(grazSaleId).expect(200);
      expect(history.body.data).toHaveLength(1);
      expect(history.body.data[0]).toMatchObject({ note: 'Graz' });
    });

    it('answers 404 for a sale of a site without a membership', async () => {
      const listed = (await list('&siteId=ALL', advisorToken)).body
        .data as Row[];
      expect(listed.map((r) => r.id)).not.toContain(foreignSaleId);

      await historyOf(foreignSaleId).expect(404);
      await record(
        { subject_id: foreignSaleId, outcome: 'REACHED' },
        advisorToken,
      ).expect(404);
    });
  });

  describe('resubmissions (AUT-3672)', () => {
    let declined: string;
    let waiting: string;

    const ids = async (query: string, bearer = token) =>
      ((await list(query, bearer)).body.data as Row[]).map((row) => row.id);

    beforeAll(async () => {
      declined = await seedSale(tenantId, siteId, 17);
      waiting = await seedSale(tenantId, siteId, 18);
    });

    it('keeps "Kein Interesse" with a day in progress and not done', async () => {
      const created = await record({
        subject_id: declined,
        outcome: 'DECLINED',
        follow_up_on: addIsoDays(today, 7),
      }).expect(201);
      expect(created.body.status).toBe('IN_PROGRESS');
      expect(await ids('&followUpStand=ACTIVE')).toContain(declined);
      expect(await ids('&followUpStand=IN_PROGRESS')).toContain(declined);
      expect(await ids('&followUpStand=DONE')).not.toContain(declined);
      expect(await ids('&followUpStand=FOLLOW_UP_DUE')).not.toContain(declined);
    });

    it('lists an entry on its day whatever the result, also beyond the window', async () => {
      const far = await seedSale(tenantId, siteId, 200);
      for (const saleId of [declined, far]) {
        await record({
          subject_id: saleId,
          outcome: saleId === far ? 'APPOINTMENT_BOOKED' : 'DECLINED',
          follow_up_on: today,
        }).expect(201);
      }
      const due = await ids('&followUpStand=FOLLOW_UP_DUE');
      expect(due).toEqual(expect.arrayContaining([declined, far]));
      expect(due).not.toContain(waiting);
      expect(await ids('&followUpStand=ACTIVE')).toContain(declined);
    });

    it('keeps an overdue day due and does not show it to another tenant', async () => {
      const overdue = await seedSale(tenantId, siteId, 19);
      await createTenantAwarePrisma(prisma, tenantId).followUpEntry.create({
        data: {
          tenant_id: tenantId,
          subject_type: 'GEWAEHRLEISTUNG_SALE',
          vehicle_sale_id: overdue,
          outcome: 'DECLINED',
          status: 'DONE',
          follow_up_on: new Date(`${addIsoDays(today, -2)}T00:00:00.000Z`),
        },
      });
      expect(await ids('&followUpStand=FOLLOW_UP_DUE')).toContain(overdue);
      expect(await ids('&followUpStand=FOLLOW_UP_DUE', otherToken)).toEqual([]);
    });

    it('denies the TECH role on the due filter', async () => {
      await request(app.getHttpServer())
        .get(
          '/api/vehicle-stock/gewaehrleistung-due?endsWithinDays=30&followUpStand=FOLLOW_UP_DUE',
        )
        .set('Authorization', `Bearer ${techToken}`)
        .expect(403);
    });

    it('serves a case waiting for its day last, each case once across the cursor pages', async () => {
      await record({
        subject_id: waiting,
        outcome: 'NO_ANSWER',
        follow_up_on: addIsoDays(today, 7),
      }).expect(201);
      const handshake = await request(app.getHttpServer())
        .post('/api/auth/scope-context')
        .set('Authorization', `Bearer ${token}`)
        .expect(200);
      const scopeContext = handshake.body.scopeContext as string;
      const rows = (await list('&followUpStand=ALL')).body.data as Row[];
      const all = rows.map((row) => row.id);
      const later = rows
        .filter((row) => (row.follow_up?.follow_up_on ?? '') > today)
        .map((row) => row.id);
      expect(later).toContain(waiting);

      for (const limit of [1, 2, 3, 100]) {
        const seen: string[] = [];
        let cursor: string | null = null;
        do {
          const response: {
            body: { data: Row[]; meta: { nextCursor: string | null } };
          } = await request(app.getHttpServer())
            .get('/api/vehicle-stock/gewaehrleistung-due')
            .query({
              endsWithinDays: 30,
              followUpStand: 'ALL',
              pagination: 'cursor',
              limit,
              ...(cursor ? { cursor } : {}),
            })
            .set('Authorization', `Bearer ${token}`)
            .set(SCOPE_CONTEXT_HEADER, scopeContext)
            .expect(200);
          seen.push(...response.body.data.map((row) => row.id));
          cursor = response.body.meta.nextCursor;
        } while (cursor);
        expect(seen.slice(-later.length).sort()).toEqual([...later].sort());
        expect(seen.sort()).toEqual([...all].sort());
      }
    });
  });
});
