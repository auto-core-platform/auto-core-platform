import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import {
  createGlobalValidationPipe,
  GlobalExceptionFilter,
} from '../src/common/index.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createMemberBearer,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

describe('Online booking flag and appointment types (AUT-1147 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let tenantAId: string;
  let tenantBId: string;
  let siteAId: string;
  let siteBId: string;
  let adminToken: string;
  let salesToken: string;
  let techToken: string;
  let adminBToken: string;

  const auth = (token: string, tenantId: string, siteId: string) => ({
    Authorization: token.startsWith('Bearer ') ? token : `Bearer ${token}`,
    'x-tenant-id': tenantId,
    'x-site-id': siteId,
  });
  const asAdmin = () => auth(adminToken, tenantAId, siteAId);
  const asSales = () => auth(salesToken, tenantAId, siteAId);
  const asTech = () => auth(techToken, tenantAId, siteAId);

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    app.useGlobalFilters(new GlobalExceptionFilter());
    await app.init();

    basePrisma = app.get<PrismaService>(PrismaService);
    const authService = app.get<AuthService>(AuthService);

    const tenantA = await createTestTenant(basePrisma, 'aut1147a');
    const tenantB = await createTestTenant(basePrisma, 'aut1147b');
    tenantAId = tenantA.tenantId;
    tenantBId = tenantB.tenantId;
    adminToken = createTestAuthToken(authService, tenantA, { role: 'ADMIN' });
    adminBToken = createTestAuthToken(authService, tenantB, { role: 'ADMIN' });
    salesToken = await createMemberBearer(
      basePrisma,
      authService,
      tenantA,
      'SALES',
    );
    techToken = await createMemberBearer(
      basePrisma,
      authService,
      tenantA,
      'TECH',
    );

    const siteA = await createTenantAwarePrisma(
      basePrisma,
      tenantAId,
    ).site.findFirst({
      where: { tenant_id: tenantAId },
      select: { id: true },
    });
    const siteB = await createTenantAwarePrisma(
      basePrisma,
      tenantBId,
    ).site.findFirst({
      where: { tenant_id: tenantBId },
      select: { id: true },
    });
    siteAId = siteA!.id;
    siteBId = siteB!.id;
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenantAId);
    await cleanupTestTenantGraph(basePrisma, tenantBId);
    await teardownTestApp(app);
  });

  it('Scenario 2 / anti-criterion: WHEN a tenant is new THEN online_booking is off and the type endpoints are denied', async () => {
    const tenant = await basePrisma.tenant.findFirst({
      where: { id: tenantAId },
      select: { online_booking_enabled: true },
    });
    expect(tenant?.online_booking_enabled).toBe(false);

    const settings = await request(app.getHttpServer())
      .get('/api/online-booking/settings')
      .set(asAdmin())
      .expect(200);
    expect(settings.body).toEqual({
      enabled: false,
      slotMinutes: null,
      openRequestCount: 0,
      siteId: null,
      siteName: null,
      publicSlug: null,
      sites: [],
      emailDeliveryAvailable: expect.any(Boolean),
      rules: null,
      privacyNoticeUrl: null,
    });

    for (const headers of [asAdmin(), asSales()]) {
      const res = await request(app.getHttpServer())
        .get('/api/online-booking/appointment-types')
        .set(headers)
        .expect(403);
      expect(res.body.code).toBe('ONLINE_BOOKING_DISABLED');
    }
    await request(app.getHttpServer())
      .post('/api/online-booking/appointment-types')
      .set(asAdmin())
      .send({ name: 'Early', defaultDurationMinutes: 30 })
      .expect(403);
    await request(app.getHttpServer())
      .patch('/api/online-booking/settings')
      .set(asAdmin())
      .send({ publicSlug: 'before-enable' })
      .expect(403);
  });

  it('Scenario 4: WHEN a mechanic or advisor tries to flip the flag THEN 403; mechanic cannot touch types', async () => {
    await request(app.getHttpServer())
      .patch('/api/online-booking/settings')
      .set(asTech())
      .send({ enabled: true })
      .expect(403);
    await request(app.getHttpServer())
      .patch('/api/online-booking/settings')
      .set(asSales())
      .send({ enabled: true })
      .expect(403);
    await request(app.getHttpServer())
      .patch('/api/online-booking/settings')
      .set(asSales())
      .send({ createLink: true })
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/online-booking/settings')
      .set(asTech())
      .expect(403);

    const tenant = await basePrisma.tenant.findFirst({
      where: { id: tenantAId },
      select: { online_booking_enabled: true },
    });
    expect(tenant?.online_booking_enabled).toBe(false);
  });

  it('Scenario 3: WHEN an admin turns the flag on THEN slug and seeded types appear, and off hides them again', async () => {
    const on = await request(app.getHttpServer())
      .patch('/api/online-booking/settings')
      .set(asAdmin())
      .send({ enabled: true })
      .expect(200);
    expect(on.body.enabled).toBe(true);
    expect(on.body.siteId).toBe(siteAId);
    expect(on.body.publicSlug).toMatch(/^[a-z0-9-]{3,48}$/);
    expect(on.body.slotMinutes).toBe(30);
    expect(on.body.rules).toEqual({
      minLeadHours: 24,
      maxDaysAhead: 42,
      dailyOnlineCap: 4,
      onlineSharePercent: 50,
      holdTtlHours: 24,
    });

    const ruled = await request(app.getHttpServer())
      .patch('/api/online-booking/settings')
      .set(asAdmin())
      .send({ minLeadHours: 48, holdTtlHours: 12 })
      .expect(200);
    expect(ruled.body.rules).toMatchObject({
      minLeadHours: 48,
      holdTtlHours: 12,
      maxDaysAhead: 42,
    });
    await request(app.getHttpServer())
      .patch('/api/online-booking/settings')
      .set(asAdmin())
      .send({ holdTtlHours: 1 })
      .expect(400);
    await request(app.getHttpServer())
      .patch('/api/online-booking/settings')
      .set(asSales())
      .send({ minLeadHours: 48 })
      .expect(403);

    const types = await request(app.getHttpServer())
      .get('/api/online-booking/appointment-types')
      .set(asAdmin())
      .expect(200);
    expect(types.body.map((t: { name: string }) => t.name)).toEqual([
      'Service',
      '§57a-Begutachtung',
      'Reifenwechsel',
      'Fehlerdiagnose',
      'Sonstiges',
    ]);
    expect(types.body[1]).toMatchObject({
      defaultDurationMinutes: 60,
      isOnlineBookable: true,
      isActive: true,
    });

    // Re-enabling does not re-seed or change the slug.
    const again = await request(app.getHttpServer())
      .patch('/api/online-booking/settings')
      .set(asAdmin())
      .send({ enabled: true })
      .expect(200);
    expect(again.body.publicSlug).toBe(on.body.publicSlug);

    const off = await request(app.getHttpServer())
      .patch('/api/online-booking/settings')
      .set(asAdmin())
      .send({ enabled: false })
      .expect(200);
    expect(off.body).toEqual({
      enabled: false,
      slotMinutes: null,
      openRequestCount: 0,
      siteId: null,
      siteName: null,
      publicSlug: null,
      sites: [],
      emailDeliveryAvailable: expect.any(Boolean),
      rules: null,
      privacyNoticeUrl: null,
    });
    await request(app.getHttpServer())
      .get('/api/online-booking/appointment-types')
      .set(asSales())
      .expect(403);

    await request(app.getHttpServer())
      .patch('/api/online-booking/settings')
      .set(asAdmin())
      .send({ enabled: true })
      .expect(200);
    const seeded = await createTenantAwarePrisma(
      basePrisma,
      tenantAId,
    ).workshopAppointmentType.count({
      where: { tenant_id: tenantAId },
    });
    expect(seeded).toBe(5);
  });

  it('Scenario 1 and 5: WHEN an admin creates "§57a-Termin" 60 THEN it is listed; a same-name type is rejected with a client-safe code', async () => {
    const created = await request(app.getHttpServer())
      .post('/api/online-booking/appointment-types')
      .set(asAdmin())
      .send({ name: '§57a-Termin', defaultDurationMinutes: 60 })
      .expect(201);
    expect(created.body).toMatchObject({
      name: '§57a-Termin',
      defaultDurationMinutes: 60,
      isOnlineBookable: false,
      isActive: true,
    });

    const list = await request(app.getHttpServer())
      .get('/api/online-booking/appointment-types')
      .set(asAdmin())
      .expect(200);
    expect(list.body.map((t: { id: string }) => t.id)).toContain(
      created.body.id,
    );

    const duplicate = await request(app.getHttpServer())
      .post('/api/online-booking/appointment-types')
      .set(asAdmin())
      .send({ name: '  §57A-TERMIN ', defaultDurationMinutes: 30 })
      .expect(409);
    expect(duplicate.body.code).toBe(
      'ONLINE_BOOKING_APPOINTMENT_TYPE_NAME_TAKEN',
    );

    const rename = await request(app.getHttpServer())
      .patch(`/api/online-booking/appointment-types/${created.body.id}`)
      .set(asAdmin())
      .send({ name: 'Service' })
      .expect(409);
    expect(rename.body.code).toBe('ONLINE_BOOKING_APPOINTMENT_TYPE_NAME_TAKEN');

    const updated = await request(app.getHttpServer())
      .patch(`/api/online-booking/appointment-types/${created.body.id}`)
      .set(asAdmin())
      .send({ defaultDurationMinutes: 90, isOnlineBookable: true })
      .expect(200);
    expect(updated.body).toMatchObject({
      defaultDurationMinutes: 90,
      isOnlineBookable: true,
    });

    await request(app.getHttpServer())
      .post('/api/online-booking/appointment-types')
      .set(asAdmin())
      .send({ name: 'Zero', defaultDurationMinutes: 0 })
      .expect(400);
  });

  it('AUT-2630: WHEN rules contradict each other THEN 400 with a code, also when only one field changes; valid rules stay saveable', async () => {
    const patch = (body: object) =>
      request(app.getHttpServer())
        .patch('/api/online-booking/settings')
        .set(asAdmin())
        .send(body);
    const before = await patch({ minLeadHours: 24, maxDaysAhead: 42 }).expect(
      200,
    );

    const direct = await patch({ minLeadHours: 720, maxDaysAhead: 7 }).expect(
      400,
    );
    expect(direct.body.code).toBe('ONLINE_BOOKING_WINDOW_EMPTY');
    const unchanged = await request(app.getHttpServer())
      .get('/api/online-booking/settings')
      .set(asAdmin())
      .expect(200);
    expect(unchanged.body.rules).toEqual(before.body.rules);

    await patch({ minLeadHours: 720 }).expect(200);
    const single = await patch({ maxDaysAhead: 7 }).expect(400);
    expect(single.body.code).toBe('ONLINE_BOOKING_WINDOW_EMPTY');
    const lead = await patch({ minLeadHours: 720, holdTtlHours: 12 }).expect(
      200,
    );
    expect(lead.body.rules).toMatchObject({
      minLeadHours: 720,
      maxDaysAhead: 42,
    });

    const valid = await patch({ minLeadHours: 24, maxDaysAhead: 42 }).expect(
      200,
    );
    expect(valid.body.rules).toMatchObject({
      minLeadHours: 24,
      maxDaysAhead: 42,
    });
  });

  it('AUT-2630: WHEN an online bookable type needs a bay kind without active bay THEN 400, it stays out of the public catalog, and other types are never rejected', async () => {
    const db = createTenantAwarePrisma(basePrisma, tenantAId);
    const bay = await db.bay.create({
      data: {
        tenant_id: tenantAId,
        site_id: siteAId,
        name: 'AUT2630 Bay',
        kind: 'OTHER',
      },
    });
    const create = (body: object) =>
      request(app.getHttpServer())
        .post('/api/online-booking/appointment-types')
        .set(asAdmin())
        .send(body);

    const rejected = await create({
      name: 'AUT2630 Achse',
      defaultDurationMinutes: 60,
      isOnlineBookable: true,
      requiredBayKind: 'ALIGNMENT',
    }).expect(400);
    expect(rejected.body.code).toBe('APPOINTMENT_TYPE_NO_MATCHING_BAY');

    const internal = await create({
      name: 'AUT2630 Intern',
      defaultDurationMinutes: 60,
      isOnlineBookable: false,
      requiredBayKind: 'ALIGNMENT',
    }).expect(201);
    await request(app.getHttpServer())
      .patch(`/api/online-booking/appointment-types/${internal.body.id}`)
      .set(asAdmin())
      .send({ isOnlineBookable: true })
      .expect(400);

    await db.bay.update({ where: { id: bay.id }, data: { kind: 'ALIGNMENT' } });
    const bookable = await request(app.getHttpServer())
      .patch(`/api/online-booking/appointment-types/${internal.body.id}`)
      .set(asAdmin())
      .send({ isOnlineBookable: true })
      .expect(200);
    const settings = await request(app.getHttpServer())
      .get('/api/online-booking/settings')
      .set(asAdmin())
      .expect(200);
    const catalog = () =>
      request(app.getHttpServer())
        .get(`/api/public/online-booking/${settings.body.publicSlug}`)
        .expect(200);
    expect(
      (await catalog()).body.appointmentTypes.map((t: { id: string }) => t.id),
    ).toContain(bookable.body.id);

    await db.bay.update({ where: { id: bay.id }, data: { kind: 'OTHER' } });
    expect(
      (await catalog()).body.appointmentTypes.map((t: { id: string }) => t.id),
    ).not.toContain(bookable.body.id);

    await db.workshopAppointmentType.deleteMany({
      where: { name: { startsWith: 'AUT2630' } },
    });
    await db.bay.delete({ where: { id: bay.id } });
  });

  it('AUT-3794: WHEN an admin stores a privacy link THEN the public profile names the legal entity and links it; non-admins get 403', async () => {
    const privacyNoticeUrl = 'https://example.at/datenschutz';
    const patch = (headers: Record<string, string>, body: object) =>
      request(app.getHttpServer())
        .patch('/api/online-booking/settings')
        .set(headers)
        .send(body);
    await patch(asSales(), { privacyNoticeUrl }).expect(403);
    await patch(asTech(), { privacyNoticeUrl }).expect(403);
    await patch(asAdmin(), { privacyNoticeUrl: 'javascript:alert(1)' }).expect(
      400,
    );
    const saved = await patch(asAdmin(), { privacyNoticeUrl }).expect(200);
    expect(saved.body.privacyNoticeUrl).toBe(privacyNoticeUrl);

    const site = await createTenantAwarePrisma(
      basePrisma,
      tenantAId,
    ).site.findFirstOrThrow({
      where: { id: siteAId, tenant_id: tenantAId },
      select: { name: true, legal_entity: { select: { name: true } } },
    });
    const profile = await request(app.getHttpServer())
      .get(`/api/public/online-booking/${saved.body.publicSlug}`)
      .expect(200);
    expect(profile.body).toMatchObject({
      workshopName: site.legal_entity.name,
      siteName: site.name,
      privacyNoticeUrl,
    });
    expect(Object.keys(profile.body).sort()).toEqual([
      'addressCity',
      'addressStreet',
      'addressZip',
      'appointmentTypes',
      'emailDeliveryAvailable',
      'holdTtlHours',
      'maxDaysAhead',
      'minLeadHours',
      'phone',
      'privacyNoticeUrl',
      'retention',
      'siteName',
      'timezone',
      'workshopName',
    ]);

    const removed = await patch(asAdmin(), { privacyNoticeUrl: null }).expect(
      200,
    );
    expect(removed.body.privacyNoticeUrl).toBeNull();
  });

  it('Scenario 4: WHEN a mechanic opens the type endpoints THEN list and create are 403', async () => {
    await request(app.getHttpServer())
      .post('/api/online-booking/appointment-types')
      .set(asTech())
      .send({ name: 'Mechanic type', defaultDurationMinutes: 30 })
      .expect(403);
    await request(app.getHttpServer())
      .get('/api/online-booking/appointment-types')
      .set(asTech())
      .expect(403);
  });

  it('WHEN the admin sets a slug THEN it is stored; a slug used elsewhere is rejected', async () => {
    const slug = `werkstatt-${Date.now().toString(36)}`;
    const res = await request(app.getHttpServer())
      .patch('/api/online-booking/settings')
      .set(asAdmin())
      .send({ publicSlug: slug })
      .expect(200);
    expect(res.body.publicSlug).toBe(slug);

    const invalid = await request(app.getHttpServer())
      .patch('/api/online-booking/settings')
      .set(asAdmin())
      .send({ publicSlug: 'Not Valid!' })
      .expect(400);
    expect(invalid.body.code).toBe('ONLINE_BOOKING_SLUG_INVALID');

    // An invalid slug must not let a combined enabled change through.
    const combined = await request(app.getHttpServer())
      .patch('/api/online-booking/settings')
      .set(asAdmin())
      .send({ enabled: false, publicSlug: 'Not Valid!' })
      .expect(400);
    expect(combined.body.code).toBe('ONLINE_BOOKING_SLUG_INVALID');
    const after = await request(app.getHttpServer())
      .get('/api/online-booking/settings')
      .set(asAdmin())
      .expect(200);
    expect(after.body.enabled).toBe(true);

    const bAuth = auth(adminBToken, tenantBId, siteBId);
    await request(app.getHttpServer())
      .patch('/api/online-booking/settings')
      .set(bAuth)
      .send({ enabled: true })
      .expect(200);
    const conflict = await request(app.getHttpServer())
      .patch('/api/online-booking/settings')
      .set(bAuth)
      .send({ publicSlug: slug })
      .expect(409);
    expect(conflict.body.code).toBe('ONLINE_BOOKING_SLUG_TAKEN');
  });

  it('WHEN a second site of an already-enabled tenant is used THEN it gets or can set its own slug', async () => {
    const tenantPrisma = createTenantAwarePrisma(basePrisma, tenantAId);
    const first = await tenantPrisma.site.findFirst({
      where: { id: siteAId },
      select: { legal_entity_id: true },
    });
    const site2 = await tenantPrisma.site.create({
      data: {
        tenant_id: tenantAId,
        legal_entity_id: first!.legal_entity_id,
        code: `S2-${Date.now()}`,
        name: 'Zweitstandort',
      },
    });
    const firebaseUid = `e2e-site2-admin-${tenantAId}`;
    const email = `site2-admin-${tenantAId}@example.com`;
    const user = await basePrisma.user.create({
      data: {
        firebaseUid,
        email,
        active_tenant_id: tenantAId,
        active_site_id: null,
        memberships: {
          create: { tenant_id: tenantAId, role: 'ADMIN', is_active: true },
        },
      },
      select: { id: true },
    });
    await tenantPrisma.siteMembership.create({
      data: {
        tenant_id: tenantAId,
        user_id: user.id,
        site_id: site2.id,
        is_active: true,
      },
    });
    await basePrisma.user.update({
      where: { id: user.id },
      data: { active_site_id: site2.id },
    });
    const site2Token = createTestAuthToken(
      app.get<AuthService>(AuthService),
      { tenantId: tenantAId, firebaseUid, email, role: 'ADMIN' },
      { role: 'ADMIN' },
    );
    const asSite2 = auth(site2Token, tenantAId, site2.id);

    const before = await request(app.getHttpServer())
      .get('/api/online-booking/settings')
      .set(asSite2)
      .expect(200);
    expect(before.body).toMatchObject({
      enabled: true,
      publicSlug: null,
      siteName: 'Zweitstandort',
    });
    // AUT-2182: the overview names every site; only the one enabled from has a link.
    expect(before.body.sites).toEqual(
      expect.arrayContaining([
        {
          siteId: site2.id,
          name: 'Zweitstandort',
          publicSlug: null,
          isActive: true,
        },
        expect.objectContaining({
          siteId: siteAId,
          publicSlug: expect.any(String),
          isActive: false,
        }),
      ]),
    );

    const created = await request(app.getHttpServer())
      .patch('/api/online-booking/settings')
      .set(asSite2)
      .send({ createLink: true })
      .expect(200);
    expect(created.body.publicSlug).toMatch(/^zweitstandort-/);
    expect(
      created.body.sites.find((s: { siteId: string }) => s.siteId === site2.id)
        .publicSlug,
    ).toBe(created.body.publicSlug);

    const renamed = await request(app.getHttpServer())
      .patch('/api/online-booking/settings')
      .set(asSite2)
      .send({ publicSlug: `zweit-${Date.now().toString(36)}` })
      .expect(200);
    expect(renamed.body.publicSlug).toMatch(/^zweit-/);
  });

  it('Anti-criterion: WHEN tenant B lists or edits types THEN tenant A types are invisible', async () => {
    const bAuth = auth(adminBToken, tenantBId, siteBId);
    const listB = await request(app.getHttpServer())
      .get('/api/online-booking/appointment-types')
      .set(bAuth)
      .expect(200);
    const aType = await createTenantAwarePrisma(
      basePrisma,
      tenantAId,
    ).workshopAppointmentType.findFirst({
      where: { tenant_id: tenantAId },
      select: { id: true },
    });
    expect(listB.body.map((t: { id: string }) => t.id)).not.toContain(
      aType!.id,
    );
    await request(app.getHttpServer())
      .patch(`/api/online-booking/appointment-types/${aType!.id}`)
      .set(bAuth)
      .send({ isActive: false })
      .expect(404);

    // Same name is allowed in another tenant.
    await request(app.getHttpServer())
      .post('/api/online-booking/appointment-types')
      .set(bAuth)
      .send({ name: '§57a-Termin', defaultDurationMinutes: 60 })
      .expect(201);
  });

  it('WHEN the flag is on THEN the auth session reports onlineBookingEnabled', async () => {
    const res = await request(app.getHttpServer())
      .get('/api/auth/me')
      .set(asAdmin())
      .expect(200);
    expect(res.body.onlineBookingEnabled).toBe(true);
  });
});
