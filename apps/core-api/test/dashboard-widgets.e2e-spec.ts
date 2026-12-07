import { INestApplication } from '@nestjs/common';
import { TenantMemberRole } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SystemPrismaService } from '../src/prisma/system-prisma.service.js';
import { grantDemoSignIn } from './helpers/demo-sign-in-grant.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { stubFirebaseAdminAuthForCustomClaimsE2e } from './helpers/firebase-auth-e2e-mocks.js';
import {
  cleanupTestTenantGraph,
  createTestTenant,
  runWithTenantContext,
} from './tenant-test-utils.js';

const ROLES: TenantMemberRole[] = [
  'OWNER',
  'ADMIN',
  'SALES',
  'TECH',
  'ACCOUNTING',
];

/** A past instant relative to now, so the spec does not depend on a calendar date. */
function daysAgo(days: number): string {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000).toISOString();
}

function importItem(name: string) {
  return {
    name,
    sourceKey: 'workshop-orders',
    sourceLabel: 'Werkstattaufträge',
    href: '/workshop/orders?filter_status=OPEN',
    displayType: 'list',
  };
}

function widgetBody(name: string, id: string = randomUUID()) {
  return {
    id,
    name,
    sourceKey: 'workshop-orders',
    sourceLabel: 'Werkstattaufträge',
    href: '/workshop/orders?filter_status=OPEN',
    displayType: 'list',
  };
}

describe('Dashboard widgets (AUT-1256)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let authService: AuthService;
  let systemPrisma: SystemPrismaService;

  const tenantIds: string[] = [];
  const userIds: string[] = [];

  async function addMembership(
    tenantId: string,
    userId: string,
    role: TenantMemberRole,
  ) {
    await runWithTenantContext(tenantId, () =>
      prisma.tenantMember.create({
        data: { tenant_id: tenantId, user_id: userId, role, is_active: true },
      }),
    );
  }

  async function createMember(
    tenantId: string,
    role: TenantMemberRole,
    prefix: string,
  ) {
    const uid = `${prefix}-${randomUUID()}`;
    const email = `${uid}@dashboard-widgets.test`;
    const user = await prisma.user.create({
      data: {
        firebaseUid: uid,
        email,
        active_tenant_id: tenantId,
        memberships: { create: { tenant_id: tenantId, role, is_active: true } },
      },
    });
    userIds.push(user.id);
    // The same user signs in once per tenant (PC, tablet): one token per call.
    const tokenFor = (forTenantId: string) =>
      authService.createTestToken({
        sub: uid,
        email,
        tenantId: forTenantId,
        role,
      });
    return { user, token: tokenFor(tenantId), tokenFor };
  }

  const auth = (token: string) => ({ Authorization: `Bearer ${token}` });

  const listWidgets = (token: string) =>
    request(app.getHttpServer())
      .get('/api/dashboard-widgets')
      .set(auth(token))
      .expect(200);

  const postWidget = (token: string, body: object, status = 201) =>
    request(app.getHttpServer())
      .post('/api/dashboard-widgets')
      .set(auth(token))
      .send(body)
      .expect(status);

  beforeAll(async () => {
    stubFirebaseAdminAuthForCustomClaimsE2e();
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    [prisma, authService, systemPrisma] = [
      app.get(PrismaService),
      app.get(AuthService),
      app.get(SystemPrismaService),
    ];
  });

  afterAll(async () => {
    try {
      for (const tenantId of tenantIds) {
        await cleanupTestTenantGraph(prisma, tenantId);
      }
      await prisma.user.deleteMany({ where: { id: { in: userIds } } });
    } finally {
      await app.close();
    }
  });

  it('shows a widget created on one device to the same user on another device', async () => {
    const tenant = await createTestTenant(prisma, 'dw-device');
    tenantIds.push(tenant.tenantId);
    const member = await createMember(tenant.tenantId, 'ADMIN', 'dw-device');

    const created = await postWidget(
      member.token,
      widgetBody('Offene Aufträge'),
    );

    // A second device signs in with a fresh token for the same user.
    const tablet = member.tokenFor(tenant.tenantId);
    const list = await listWidgets(tablet);

    expect(list.body.data).toEqual([
      expect.objectContaining({
        id: created.body.id,
        name: 'Offene Aufträge',
        sourceKey: 'workshop-orders',
        displayType: 'list',
      }),
    ]);
  });

  it('keeps widgets apart per tenant for a user who is a member of both', async () => {
    const tenantA = await createTestTenant(prisma, 'dw-tenant-a');
    const tenantB = await createTestTenant(prisma, 'dw-tenant-b');
    tenantIds.push(tenantA.tenantId, tenantB.tenantId);
    const member = await createMember(tenantA.tenantId, 'ADMIN', 'dw-multi');
    await addMembership(tenantB.tenantId, member.user.id, 'ADMIN');
    const switchTo = (tenantId: string) =>
      prisma.user.update({
        where: { id: member.user.id },
        data: { active_tenant_id: tenantId },
      });

    await postWidget(member.token, widgetBody('Widget A'));

    await switchTo(tenantB.tenantId);
    expect((await listWidgets(member.token)).body.data).toEqual([]);

    await postWidget(member.token, widgetBody('Widget B'));
    expect(
      (await listWidgets(member.token)).body.data.map(
        (w: { name: string }) => w.name,
      ),
    ).toEqual(['Widget B']);

    await switchTo(tenantA.tenantId);
    expect(
      (await listWidgets(member.token)).body.data.map(
        (w: { name: string }) => w.name,
      ),
    ).toEqual(['Widget A']);
  });

  it('never shows or deletes the widgets of another user in the same tenant', async () => {
    const tenant = await createTestTenant(prisma, 'dw-users');
    tenantIds.push(tenant.tenantId);
    const owner = await createMember(tenant.tenantId, 'ADMIN', 'dw-owner');
    const other = await createMember(tenant.tenantId, 'SALES', 'dw-other');

    const created = await postWidget(owner.token, widgetBody('Privat'));

    const otherList = await listWidgets(other.token);
    expect(otherList.body.data).toEqual([]);

    await request(app.getHttpServer())
      .delete(`/api/dashboard-widgets/${created.body.id}`)
      .set(auth(other.token))
      .expect(404);

    // The same id cannot be claimed by another user either.
    await postWidget(other.token, widgetBody('Gekapert', created.body.id), 422);

    const ownerList = await listWidgets(owner.token);
    expect(ownerList.body.data).toHaveLength(1);
  });

  it('creates idempotently, removes a widget and rejects an external link', async () => {
    const tenant = await createTestTenant(prisma, 'dw-crud');
    tenantIds.push(tenant.tenantId);
    const member = await createMember(tenant.tenantId, 'SALES', 'dw-crud');
    const body = widgetBody('Einmal');

    await postWidget(member.token, body);
    await postWidget(member.token, body);

    const rejected = await postWidget(
      member.token,
      { ...widgetBody('Extern'), href: 'https://evil.example/x' },
      422,
    );
    expect(rejected.body.code).toBe('DASHBOARD_WIDGET_INVALID');

    await request(app.getHttpServer())
      .delete(`/api/dashboard-widgets/${body.id}`)
      .set(auth(member.token))
      .expect(204);

    const list = await listWidgets(member.token);
    expect(list.body.data).toEqual([]);
  });

  it('answers 422 DASHBOARD_WIDGET_LIMIT beyond 30 widgets', async () => {
    const tenant = await createTestTenant(prisma, 'dw-limit');
    tenantIds.push(tenant.tenantId);
    const member = await createMember(tenant.tenantId, 'ADMIN', 'dw-limit');

    for (let i = 0; i < 30; i += 1) {
      await postWidget(member.token, widgetBody(`Widget ${i}`));
    }
    const over = await postWidget(member.token, widgetBody('Zu viel'), 422);
    expect(over.body.code).toBe('DASHBOARD_WIDGET_LIMIT');
  });

  it('imports the widgets of every device without duplicates', async () => {
    const tenant = await createTestTenant(prisma, 'dw-import');
    tenantIds.push(tenant.tenantId);
    const member = await createMember(tenant.tenantId, 'ADMIN', 'dw-import');
    const importWidgets = (widgets: object[]) =>
      request(app.getHttpServer())
        .post('/api/dashboard-widgets/import')
        .set(auth(member.token))
        .send({ widgets })
        .expect(200);

    // The PC imports first, with one entry the server must refuse.
    const pc = await importWidgets([
      { ...importItem('Alt 1'), createdAt: daysAgo(2) },
      { ...importItem('Alt 2'), createdAt: daysAgo(1) },
      { ...importItem('Kaputt'), href: 'javascript:alert(1)' },
    ]);
    expect(pc.body).toEqual({ imported: 2, skipped: 1 });

    // The tablet later imports its own set: the shared widget is skipped, its own one is added.
    const tablet = await importWidgets([
      { ...importItem('Alt 2'), createdAt: daysAgo(1) },
      importItem('Nur am Tablet'),
    ]);
    expect(tablet.body).toEqual({ imported: 1, skipped: 1 });

    // Importing the same set again changes nothing.
    const again = await importWidgets([importItem('Nur am Tablet')]);
    expect(again.body).toEqual({ imported: 0, skipped: 1 });

    const list = await listWidgets(member.token);
    expect(list.body.data.map((w: { name: string }) => w.name).sort()).toEqual([
      'Alt 1',
      'Alt 2',
      'Nur am Tablet',
    ]);
  });

  it('stops an import at the limit of 30 widgets', async () => {
    const tenant = await createTestTenant(prisma, 'dw-import-limit');
    tenantIds.push(tenant.tenantId);
    const member = await createMember(tenant.tenantId, 'ADMIN', 'dw-imp-lim');
    for (let i = 0; i < 29; i += 1) {
      await postWidget(member.token, widgetBody(`Widget ${i}`));
    }

    const result = await request(app.getHttpServer())
      .post('/api/dashboard-widgets/import')
      .set(auth(member.token))
      .send({ widgets: [importItem('Passt noch'), importItem('Zu viel')] })
      .expect(200);

    expect(result.body).toEqual({ imported: 1, skipped: 1 });
    expect((await listWidgets(member.token)).body.data).toHaveLength(30);
  });

  it.each(ROLES)('lets role %s manage its own widgets ', async (role) => {
    const tenant = await createTestTenant(prisma, `dw-role-${role}`);
    tenantIds.push(tenant.tenantId);
    const member = await createMember(tenant.tenantId, role, `dw-r-${role}`);

    await postWidget(member.token, widgetBody('Rolle'));
    const list = await listWidgets(member.token);
    expect(list.body.data).toHaveLength(1);
  });

  it('lets the read-only DEMO role read its widgets', async () => {
    const tenant = await createTestTenant(prisma, 'dw-demo-read');
    tenantIds.push(tenant.tenantId);
    const demo = await createMember(tenant.tenantId, 'DEMO', 'dw-demo-read');
    const cleanupDemoGrant = await grantDemoSignIn(
      systemPrisma,
      prisma,
      demo.user.firebaseUid ?? '',
    );
    try {
      await listWidgets(demo.token);
    } finally {
      await cleanupDemoGrant();
    }
  });

  it.each([
    ['POST /api/dashboard-widgets', 'post', '/api/dashboard-widgets'],
    [
      'POST /api/dashboard-widgets/import',
      'post',
      '/api/dashboard-widgets/import',
    ],
    [
      'DELETE /api/dashboard-widgets/:id',
      'delete',
      '/api/dashboard-widgets/:id',
    ],
  ] as const)(
    'answers 403 to the read-only DEMO role on %s',
    async (_label, method, path) => {
      const tenant = await createTestTenant(prisma, 'dw-demo-write');
      tenantIds.push(tenant.tenantId);
      const demo = await createMember(tenant.tenantId, 'DEMO', 'dw-demo-write');
      const owner = await createMember(
        tenant.tenantId,
        'ADMIN',
        'dw-demo-owner',
      );
      const seeded = (await postWidget(owner.token, widgetBody('Seed')))
        .body as {
        id: string;
      };
      const cleanupDemoGrant = await grantDemoSignIn(
        systemPrisma,
        prisma,
        demo.user.firebaseUid ?? '',
      );
      try {
        const body =
          path === '/api/dashboard-widgets/import'
            ? { widgets: [importItem('Demo')] }
            : widgetBody('Demo');
        await request(app.getHttpServer())
          [method](path.replace(':id', seeded.id))
          .set(auth(demo.token))
          .send(method === 'post' ? body : undefined)
          .expect(403);
        expect((await listWidgets(owner.token)).body.data).toHaveLength(1);
      } finally {
        await cleanupDemoGrant();
      }
    },
  );

  it('rejects unauthenticated access with 401', async () => {
    await request(app.getHttpServer())
      .get('/api/dashboard-widgets')
      .expect(401);
  });
});
