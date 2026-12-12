import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { resolvePushRecipients } from '../src/push/push-recipients.js';
import { createE2eApp } from './helpers/e2e-suite.js';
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
import { teardownTestApp } from './test-lifecycle.js';

/** AUT-2214: tenant defaults per role, inherited by people who never chose, overridden by a personal choice. */
describe('Push role defaults (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let authService: AuthService;
  let tenantA: TestTenantResult;
  let tenantB: TestTenantResult;
  let siteId: string;
  let adminHeader: string;
  let otherTenantHeader: string;
  let advisorHeader: string;
  let optedOutHeader: string;
  let advisorUserId: string;
  let optedOutUserId: string;

  const api = () => request(app.getHttpServer());
  const db = (tenantId: string) =>
    createTenantAwarePrisma(basePrisma, tenantId);

  async function addAdvisor(label: string) {
    const firebaseUid = `e2e-push-def-${label}-${randomUUID()}`;
    const email = `${firebaseUid}@example.com`;
    const user = await basePrisma.user.create({ data: { firebaseUid, email } });
    await seedTestTenantMember(basePrisma, {
      tenantId: tenantA.tenantId,
      userId: user.id,
      role: 'SALES',
    });
    await db(tenantA.tenantId).siteMembership.create({
      data: {
        tenant_id: tenantA.tenantId,
        user_id: user.id,
        site_id: siteId,
        is_active: true,
      },
    });
    await seedTestEmployee(db(tenantA.tenantId), {
      tenantId: tenantA.tenantId,
      name: `Advisor ${label}`,
      role: 'SERVICE_ADVISOR',
      userId: user.id,
    });
    const header = `Bearer ${createTestAuthToken(authService, tenantA, {
      sub: firebaseUid,
      email,
      role: 'SALES',
    })}`;
    return { userId: user.id, header };
  }

  const adminTeam = () =>
    api()
      .get('/api/v1/push/team')
      .set('Authorization', adminHeader)
      .expect(200);

  const recipients = (extraEmployeeIds: string[] = []) =>
    runWithTenantContext(tenantA.tenantId, () =>
      basePrisma.$transaction((tx) =>
        resolvePushRecipients(tx, {
          tenantId: tenantA.tenantId,
          siteId,
          eventType: 'CUSTOMER_ESTIMATE_DECIDED',
          extraEmployeeIds,
        }),
      ),
    );

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    authService = app.get(AuthService);
    tenantA = await createTestTenant(basePrisma, 'push-def-a');
    tenantB = await createTestTenant(basePrisma, 'push-def-b');
    siteId = await resolveTestMainSiteId(basePrisma, tenantA.tenantId);
    adminHeader = `Bearer ${createTestAuthToken(authService, tenantA)}`;
    otherTenantHeader = `Bearer ${createTestAuthToken(authService, tenantB)}`;
    const advisor = await addAdvisor('new');
    advisorUserId = advisor.userId;
    advisorHeader = advisor.header;
    const optedOut = await addAdvisor('opted-out');
    optedOutUserId = optedOut.userId;
    optedOutHeader = optedOut.header;
  });

  afterAll(async () => {
    for (const tenant of [tenantA, tenantB]) {
      if (!tenant) continue;
      const tenantDb = db(tenant.tenantId);
      await tenantDb.pushDevice.deleteMany({});
      await tenantDb.pushPreference.deleteMany({});
      await tenantDb.pushRoleDefault.deleteMany({});
      await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  it('refuses everyone but owner and admin (role matrix)', async () => {
    for (const call of [
      () => api().get('/api/v1/push/role-defaults'),
      () => api().get('/api/v1/push/team'),
      () =>
        api()
          .put('/api/v1/push/role-defaults/SERVICE_ADVISOR')
          .send({ enabledEvents: [] }),
    ]) {
      await call().set('Authorization', advisorHeader).expect(403);
    }
  });

  it('rejects a role that cannot receive pushes and unknown events', async () => {
    await api()
      .put('/api/v1/push/role-defaults/SALES')
      .set('Authorization', adminHeader)
      .send({ enabledEvents: [] })
      .expect(400);
    await api()
      .put('/api/v1/push/role-defaults/SERVICE_ADVISOR')
      .set('Authorization', adminHeader)
      .send({ enabledEvents: ['PUSH_TEST'] })
      .expect(400);
  });

  it('starts empty: nobody is a recipient before a default is set', async () => {
    const list = await api()
      .get('/api/v1/push/role-defaults')
      .set('Authorization', adminHeader)
      .expect(200);
    expect(list.body).toEqual([
      { role: 'SERVICE_ADVISOR', enabledEvents: [] },
      { role: 'PARTS_CLERK', enabledEvents: [] },
      { role: 'MECHANIC', enabledEvents: [] },
    ]);
    await expect(recipients()).resolves.toEqual([]);
  });

  it('inherits a role default, shows it preselected, and lets a personal choice win', async () => {
    await api()
      .put('/api/v1/push/role-defaults/SERVICE_ADVISOR')
      .set('Authorization', adminHeader)
      .send({ enabledEvents: ['CUSTOMER_ESTIMATE_DECIDED'] })
      .expect(200);

    // The new advisor never chose: the default is preselected and counts for delivery.
    const inherited = await api()
      .get('/api/v1/me/push/preferences')
      .set('Authorization', advisorHeader)
      .expect(200);
    expect(inherited.body.enabledEvents).toEqual(['CUSTOMER_ESTIMATE_DECIDED']);
    await expect(recipients()).resolves.toEqual(
      expect.arrayContaining([advisorUserId, optedOutUserId]),
    );

    // One person switches everything off: that wins over the default.
    await api()
      .put('/api/v1/me/push/preferences')
      .set('Authorization', optedOutHeader)
      .send({ enabledEvents: [], quietStartMin: null, quietEndMin: null })
      .expect(200);
    await expect(recipients()).resolves.toEqual([advisorUserId]);

    const team = await adminTeam();
    expect(team.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'Advisor new',
          role: 'SERVICE_ADVISOR',
          deviceRegistered: false,
          activeEvents: ['CUSTOMER_ESTIMATE_DECIDED'],
          source: 'ROLE_DEFAULT',
        }),
        expect.objectContaining({
          name: 'Advisor opted-out',
          activeEvents: [],
          source: 'PERSONAL',
        }),
      ]),
    );
  });

  it('shows the device status of a person who registered one', async () => {
    await api()
      .post('/api/v1/me/push/devices')
      .set('Authorization', advisorHeader)
      .send({ token: `t-${randomUUID()}`, platform: 'DESKTOP' })
      .expect(201);
    const team = await adminTeam();
    expect(team.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'Advisor new',
          deviceRegistered: true,
        }),
      ]),
    );
  });

  it('lets a mechanic who registers a device in mechanic mode inherit the MECHANIC default', async () => {
    const firebaseUid = `e2e-push-def-mech-${randomUUID()}`;
    const email = `${firebaseUid}@example.com`;
    const user = await basePrisma.user.create({ data: { firebaseUid, email } });
    await seedTestTenantMember(basePrisma, {
      tenantId: tenantA.tenantId,
      userId: user.id,
      role: 'TECH',
    });
    await seedTestEmployee(db(tenantA.tenantId), {
      tenantId: tenantA.tenantId,
      name: 'Mechanic new',
      role: 'MECHANIC',
      userId: user.id,
    });
    const mechanicHeader = `Bearer ${createTestAuthToken(authService, tenantA, {
      sub: firebaseUid,
      email,
      role: 'TECH',
    })}`;
    await api()
      .put('/api/v1/push/role-defaults/MECHANIC')
      .set('Authorization', adminHeader)
      .send({ enabledEvents: ['WORKSHOP_PARTS_READY'] })
      .expect(200);

    await api()
      .post('/api/v1/me/push/devices')
      .set('Authorization', mechanicHeader)
      .send({ token: `t-${randomUUID()}`, platform: 'DESKTOP' })
      .expect(201);

    const preferences = await api()
      .get('/api/v1/me/push/preferences')
      .set('Authorization', mechanicHeader)
      .expect(200);
    expect(preferences.body.enabledEvents).toEqual(['WORKSHOP_PARTS_READY']);
    const team = await adminTeam();
    expect(team.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'Mechanic new',
          deviceRegistered: true,
          activeEvents: ['WORKSHOP_PARTS_READY'],
          source: 'ROLE_DEFAULT',
        }),
      ]),
    );
  });

  it('lets a MECHANIC default set after the device registration override the built-in seed', async () => {
    const firebaseUid = `e2e-push-def-mech2-${randomUUID()}`;
    const email = `${firebaseUid}@example.com`;
    const user = await basePrisma.user.create({ data: { firebaseUid, email } });
    await seedTestTenantMember(basePrisma, {
      tenantId: tenantA.tenantId,
      userId: user.id,
      role: 'TECH',
    });
    await db(tenantA.tenantId).siteMembership.create({
      data: {
        tenant_id: tenantA.tenantId,
        user_id: user.id,
        site_id: siteId,
        is_active: true,
      },
    });
    const employee = await seedTestEmployee(db(tenantA.tenantId), {
      tenantId: tenantA.tenantId,
      name: 'Mechanic late',
      role: 'MECHANIC',
      userId: user.id,
    });
    const mechanicHeader = `Bearer ${createTestAuthToken(authService, tenantA, {
      sub: firebaseUid,
      email,
      role: 'TECH',
    })}`;
    // No tenant default yet: the registration seeds the built-in mechanic events.
    await db(tenantA.tenantId).pushRoleDefault.deleteMany({
      where: { role: 'MECHANIC' },
    });
    await api()
      .post('/api/v1/me/push/devices')
      .set('Authorization', mechanicHeader)
      .send({ token: `t-${randomUUID()}`, platform: 'DESKTOP' })
      .expect(201);
    await expect(recipients([employee.id])).resolves.toContain(user.id);

    // Later the admin turns the estimate event off for mechanics: it applies to delivery, page and team alike.
    await api()
      .put('/api/v1/push/role-defaults/MECHANIC')
      .set('Authorization', adminHeader)
      .send({ enabledEvents: ['WORKSHOP_PARTS_READY'] })
      .expect(200);

    await expect(recipients([employee.id])).resolves.not.toContain(user.id);
    const preferences = await api()
      .get('/api/v1/me/push/preferences')
      .set('Authorization', mechanicHeader)
      .expect(200);
    expect(preferences.body.enabledEvents).toEqual(['WORKSHOP_PARTS_READY']);
    const team = await adminTeam();
    expect(team.body).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          name: 'Mechanic late',
          activeEvents: ['WORKSHOP_PARTS_READY'],
          source: 'ROLE_DEFAULT',
        }),
      ]),
    );
  });

  it('keeps defaults and the team overview inside the tenant', async () => {
    const other = await api()
      .get('/api/v1/push/role-defaults')
      .set('Authorization', otherTenantHeader)
      .expect(200);
    expect(other.body).toEqual([
      { role: 'SERVICE_ADVISOR', enabledEvents: [] },
      { role: 'PARTS_CLERK', enabledEvents: [] },
      { role: 'MECHANIC', enabledEvents: [] },
    ]);
    const team = await api()
      .get('/api/v1/push/team')
      .set('Authorization', otherTenantHeader)
      .expect(200);
    expect(JSON.stringify(team.body)).not.toContain('Advisor');
  });
});
