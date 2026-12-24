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

  /** The API reads the active tenant of the user, so a test switches it between calls. */
  const activeTenantSwitcher = (userId: string) => (tenantId: string) =>
    prisma.user.update({
      where: { id: userId },
      data: { active_tenant_id: tenantId },
    });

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

  it('reports the function of the own active employee record in the active tenant only (AUT-2861)', async () => {
    const tenantA = await createTestTenant(prisma, 'dw-function-a');
    const tenantB = await createTestTenant(prisma, 'dw-function-b');
    tenantIds.push(tenantA.tenantId, tenantB.tenantId);
    const member = await createMember(tenantA.tenantId, 'SALES', 'dw-clerk');
    await addMembership(tenantB.tenantId, member.user.id, 'SALES');
    const other = await createMember(tenantA.tenantId, 'SALES', 'dw-advisor');
    expect((await listWidgets(member.token)).body).not.toHaveProperty(
      'employeeRole',
    );

    const employee = await runWithTenantContext(tenantA.tenantId, () =>
      prisma.employee.create({
        data: {
          tenant_id: tenantA.tenantId,
          user_id: member.user.id,
          name: 'Parts Clerk',
          role: 'PARTS_CLERK',
        },
      }),
    );
    expect((await listWidgets(member.token)).body.employeeRole).toBe(
      'PARTS_CLERK',
    );
    expect((await listWidgets(other.token)).body).not.toHaveProperty(
      'employeeRole',
    );

    await runWithTenantContext(tenantA.tenantId, () =>
      prisma.employee.update({
        where: { id: employee.id },
        data: { is_active: false },
      }),
    );
    expect((await listWidgets(member.token)).body).not.toHaveProperty(
      'employeeRole',
    );

    await runWithTenantContext(tenantA.tenantId, () =>
      prisma.employee.update({
        where: { id: employee.id },
        data: { is_active: true },
      }),
    );
    await prisma.user.update({
      where: { id: member.user.id },
      data: { active_tenant_id: tenantB.tenantId },
    });
    expect((await listWidgets(member.token)).body).not.toHaveProperty(
      'employeeRole',
    );
  });

  it('keeps widgets apart per tenant for a user who is a member of both', async () => {
    const tenantA = await createTestTenant(prisma, 'dw-tenant-a');
    const tenantB = await createTestTenant(prisma, 'dw-tenant-b');
    tenantIds.push(tenantA.tenantId, tenantB.tenantId);
    const member = await createMember(tenantA.tenantId, 'ADMIN', 'dw-multi');
    await addMembership(tenantB.tenantId, member.user.id, 'ADMIN');
    const switchTo = activeTenantSwitcher(member.user.id);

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

  describe('edit and reorder', () => {
    const patchWidget = (
      token: string,
      id: string,
      body: object,
      status = 200,
    ) =>
      request(app.getHttpServer())
        .patch(`/api/dashboard-widgets/${id}`)
        .set(auth(token))
        .send(body)
        .expect(status);
    const swapWidgets = (
      token: string,
      firstId: string,
      secondId: string,
      status = 204,
    ) =>
      request(app.getHttpServer())
        .post('/api/dashboard-widgets/swap')
        .set(auth(token))
        .send({ firstId, secondId })
        .expect(status);
    const donut = (name: string, groupByField: string) => ({
      ...widgetBody(name),
      displayType: 'donut',
      groupByField,
    });
    const names = async (token: string) =>
      (
        (await listWidgets(token)).body.data as Array<{ groupByField?: string }>
      ).map((widget) => widget.groupByField);

    it('edits a widget in place, keeping id, link and position, even when it ends up identical to another', async () => {
      const tenant = await createTestTenant(prisma, 'dw-patch');
      tenantIds.push(tenant.tenantId);
      const member = await createMember(tenant.tenantId, 'ADMIN', 'dw-patch');
      const status = donut('Donut', 'status');
      const technician = donut('Donut', 'technician');
      await postWidget(member.token, status);
      await postWidget(member.token, technician);

      const edited = await patchWidget(member.token, technician.id, {
        name: ' Donut ',
        displayType: 'donut',
        groupByField: 'status',
      });

      expect(edited.body).toMatchObject({
        id: technician.id,
        name: 'Donut',
        href: technician.href,
      });
      const list = (await listWidgets(member.token)).body.data;
      expect(list.map((widget: { id: string }) => widget.id)).toEqual([
        status.id,
        technician.id,
      ]);
      expect(await names(member.token)).toEqual(['status', 'status']);

      await patchWidget(member.token, technician.id, {
        name: 'Summe',
        displayType: 'metric',
        metricCalculation: 'sum',
        metricField: 'total_amount',
      });
      const metric = (await listWidgets(member.token)).body.data[1];
      expect(metric).toMatchObject({
        displayType: 'metric',
        metricCalculation: 'sum',
        metricField: 'total_amount',
      });
      expect(metric.groupByField).toBeUndefined();
    });

    /** Stores a widget with `outdated` under `stored`, renames it and returns the link it has afterwards. */
    async function linkEditor(
      label: string,
      outdated: string,
      display: Record<string, string>,
    ) {
      const tenant = await createTestTenant(prisma, label);
      tenantIds.push(tenant.tenantId);
      const member = await createMember(tenant.tenantId, 'ADMIN', label);
      return async (stored: string, renamedTo: string) => {
        const widget = { ...widgetBody(stored), href: outdated };
        await postWidget(member.token, widget);
        const edited = await patchWidget(member.token, widget.id, {
          name: renamedTo,
          ...display,
        });
        return (edited.body as { href: string }).href;
      };
    }

    it('repairs the outdated "ready for pickup" link when the widget is edited, and only that one (AUT-2849)', async () => {
      const outdated = '/workshop/orders?filter_statuses=COMPLETED';
      const repaired = '/workshop/orders?filter_status=pickup';
      const save = await linkEditor('dw-ready', outdated, {
        displayType: 'metric',
        metricCalculation: 'count',
      });

      expect(await save('workshopReady', 'Fertig zur Abholung')).toBe(repaired);
      expect(await save('Fertig zur Abholung', 'Abholer')).toBe(repaired);
      expect(await save('Ready for pickup', 'Ready for pickup')).toBe(repaired);
      expect(await save('Zu verrechnen', 'Fertig zur Abholung')).toBe(outdated);
    });

    it('repairs the outdated "orders by status" link when the widget is edited, and only that one (AUT-2863)', async () => {
      const outdated = '/workshop/orders';
      const repaired =
        '/workshop/orders?filter_statuses=SCHEDULED,INTAKE,IN_PROGRESS,COMPLETED';
      const save = await linkEditor('dw-status', outdated, {
        displayType: 'donut',
        groupByField: 'status',
      });

      expect(await save('workshopByStatus', 'Aufträge nach Status')).toBe(
        repaired,
      );
      expect(await save('Aufträge nach Status', 'Offen')).toBe(repaired);
      expect(await save('Orders by status', 'Orders by status')).toBe(repaired);
      expect(await save('Alle Aufträge', 'Aufträge nach Status')).toBe(
        outdated,
      );
    });

    it('repairs the outdated "planned today" link when the widget is edited, and only that one (AUT-2872)', async () => {
      const outdated =
        '/workshop/orders?filter_statuses=SCHEDULED,INTAKE,IN_PROGRESS&filter_scheduled_from=today&filter_scheduled_before=tomorrow';
      const repaired = '/workshop/orders?filter_status=today';
      const save = await linkEditor('dw-today', outdated, {
        displayType: 'metric',
        metricCalculation: 'count',
      });

      expect(await save('workshopToday', 'Heute')).toBe(repaired);
      expect(await save('Heute geplant', 'Heute')).toBe(repaired);
      expect(await save('Planned today', 'Planned today')).toBe(repaired);
      expect(await save('Meine Termine', 'Heute geplant')).toBe(outdated);
    });

    it('swaps two widgets that look identical without losing either', async () => {
      const tenant = await createTestTenant(prisma, 'dw-swap');
      tenantIds.push(tenant.tenantId);
      const member = await createMember(tenant.tenantId, 'ADMIN', 'dw-swap');
      const first = donut('Donut', 'status');
      const second = donut('Donut', 'technician');
      await postWidget(member.token, first);
      await postWidget(member.token, second);

      await swapWidgets(member.token, second.id, first.id);
      expect(await names(member.token)).toEqual(['technician', 'status']);

      await swapWidgets(member.token, first.id, second.id);
      expect(await names(member.token)).toEqual(['status', 'technician']);
    });

    it('swaps widgets that share the same creation time', async () => {
      const tenant = await createTestTenant(prisma, 'dw-swap-tie');
      tenantIds.push(tenant.tenantId);
      const member = await createMember(
        tenant.tenantId,
        'ADMIN',
        'dw-swap-tie',
      );
      const createdAt = daysAgo(3);
      const first = { ...donut('Eins', 'status'), createdAt };
      const second = { ...donut('Zwei', 'technician'), createdAt };
      await postWidget(member.token, first);
      await postWidget(member.token, second);
      const before = (await names(member.token)).join();

      await swapWidgets(member.token, first.id, second.id);

      const after = await names(member.token);
      expect(after.join()).not.toBe(before);
      expect([...after].sort()).toEqual(['status', 'technician']);
    });

    it('restores a deleted widget into its old slot even when an identical one exists', async () => {
      const tenant = await createTestTenant(prisma, 'dw-restore');
      tenantIds.push(tenant.tenantId);
      const member = await createMember(tenant.tenantId, 'ADMIN', 'dw-restore');
      const early = { ...donut('Donut', 'status'), createdAt: daysAgo(5) };
      const late = donut('Donut', 'technician');
      await postWidget(member.token, early);
      await postWidget(member.token, late);
      await request(app.getHttpServer())
        .delete(`/api/dashboard-widgets/${early.id}`)
        .set(auth(member.token))
        .expect(204);

      await postWidget(member.token, early);

      expect(await names(member.token)).toEqual(['status', 'technician']);
    });

    it('answers 404 for widgets of another user and leaves them untouched', async () => {
      const tenant = await createTestTenant(prisma, 'dw-patch-other');
      tenantIds.push(tenant.tenantId);
      const owner = await createMember(tenant.tenantId, 'ADMIN', 'dw-po-a');
      const other = await createMember(tenant.tenantId, 'ADMIN', 'dw-po-b');
      const mine = donut('Meins', 'status');
      const mine2 = donut('Meins zwei', 'technician');
      await postWidget(owner.token, mine);
      await postWidget(owner.token, mine2);

      await patchWidget(
        other.token,
        mine.id,
        { name: 'Fremd', displayType: 'list' },
        404,
      );
      await swapWidgets(other.token, mine.id, mine2.id, 404);

      expect(await names(owner.token)).toEqual(['status', 'technician']);
      expect((await listWidgets(owner.token)).body.data[0].name).toBe('Meins');
    });

    it('rejects an invalid edit with 400', async () => {
      const tenant = await createTestTenant(prisma, 'dw-patch-bad');
      tenantIds.push(tenant.tenantId);
      const member = await createMember(tenant.tenantId, 'ADMIN', 'dw-pb');
      const widget = donut('Gut', 'status');
      await postWidget(member.token, widget);

      await patchWidget(
        member.token,
        widget.id,
        { name: 'X', displayType: 'pie' },
        400,
      );
      await patchWidget(
        member.token,
        widget.id,
        { name: '   ', displayType: 'list' },
        422,
      );
    });
  });

  it.each(ROLES)('lets role %s manage its own widgets ', async (role) => {
    const tenant = await createTestTenant(prisma, `dw-role-${role}`);
    tenantIds.push(tenant.tenantId);
    const member = await createMember(tenant.tenantId, role, `dw-r-${role}`);

    await postWidget(member.token, widgetBody('Rolle'));
    const list = await listWidgets(member.token);
    expect(list.body.data).toHaveLength(1);
  });

  describe('role templates are offered once (AUT-2339)', () => {
    const offerDefaults = (token: string, names: string[]) =>
      request(app.getHttpServer())
        .post('/api/dashboard-widgets/defaults')
        .set(auth(token))
        .send({ widgets: names.map(importItem) })
        .expect(200);

    const namesOf = async (token: string) =>
      (await listWidgets(token)).body.data.map((w: { name: string }) => w.name);

    it('creates the templates in the given order, exactly once, and reports the offer', async () => {
      const tenant = await createTestTenant(prisma, 'dw-defaults-once');
      tenantIds.push(tenant.tenantId);
      const member = await createMember(
        tenant.tenantId,
        'ADMIN',
        'dw-def-once',
      );
      expect((await listWidgets(member.token)).body.defaultsOffered).toBe(
        false,
      );

      const names = ['A', 'B', 'C', 'D', 'E'];
      const first = await offerDefaults(member.token, names);
      expect(first.body).toEqual({ created: 5 });
      const second = await offerDefaults(member.token, names);
      expect(second.body).toEqual({ created: 0 });

      const list = await listWidgets(member.token);
      expect(list.body.defaultsOffered).toBe(true);
      expect(await namesOf(member.token)).toEqual(names);
    });

    it('keeps a dashboard emptied on purpose empty, also on a new device', async () => {
      const tenant = await createTestTenant(prisma, 'dw-defaults-empty');
      tenantIds.push(tenant.tenantId);
      const member = await createMember(
        tenant.tenantId,
        'ADMIN',
        'dw-def-empty',
      );
      await offerDefaults(member.token, ['A', 'B']);
      for (const widget of (await listWidgets(member.token)).body.data) {
        await request(app.getHttpServer())
          .delete(`/api/dashboard-widgets/${widget.id}`)
          .set(auth(member.token))
          .expect(204);
      }

      const tablet = member.tokenFor(tenant.tenantId);
      const offered = await offerDefaults(tablet, ['A', 'B']);
      expect(offered.body).toEqual({ created: 0 });
      const list = await listWidgets(tablet);
      expect(list.body).toEqual({ data: [], defaultsOffered: true });
    });

    it('creates no duplicates when two devices offer at the same time', async () => {
      const tenant = await createTestTenant(prisma, 'dw-defaults-race');
      tenantIds.push(tenant.tenantId);
      const member = await createMember(
        tenant.tenantId,
        'ADMIN',
        'dw-def-race',
      );
      const names = ['A', 'B', 'C'];
      await Promise.all([
        offerDefaults(member.token, names),
        offerDefaults(member.tokenFor(tenant.tenantId), names),
      ]);
      expect(await namesOf(member.token)).toEqual(names);
    });

    it('only records the offer for a user who already has widgets, and scopes it per user and tenant', async () => {
      const tenantA = await createTestTenant(prisma, 'dw-defaults-a');
      const tenantB = await createTestTenant(prisma, 'dw-defaults-b');
      tenantIds.push(tenantA.tenantId, tenantB.tenantId);
      const member = await createMember(tenantA.tenantId, 'ADMIN', 'dw-def-a');
      await addMembership(tenantB.tenantId, member.user.id, 'ADMIN');
      const other = await createMember(tenantA.tenantId, 'SALES', 'dw-def-o');

      await postWidget(member.token, widgetBody('Eigenes'));
      expect((await offerDefaults(member.token, ['A'])).body).toEqual({
        created: 0,
      });
      expect(await namesOf(member.token)).toEqual(['Eigenes']);

      // Another user of the same tenant is not affected by the first user's offer.
      expect((await listWidgets(other.token)).body.defaultsOffered).toBe(false);

      // The same user in another tenant has not been offered yet.
      await prisma.user.update({
        where: { id: member.user.id },
        data: { active_tenant_id: tenantB.tenantId },
      });
      expect((await listWidgets(member.token)).body.defaultsOffered).toBe(
        false,
      );
    });

    it('rejects more than 30 templates with 400', async () => {
      const tenant = await createTestTenant(prisma, 'dw-defaults-max');
      tenantIds.push(tenant.tenantId);
      const member = await createMember(tenant.tenantId, 'ADMIN', 'dw-def-max');
      await request(app.getHttpServer())
        .post('/api/dashboard-widgets/defaults')
        .set(auth(member.token))
        .send({
          widgets: Array.from({ length: 31 }, (_, i) => importItem(`W${i}`)),
        })
        .expect(400);
    });
  });

  describe('reset to role templates (AUT-2854)', () => {
    const replace = (token: string, widgets: object[], status = 204) =>
      request(app.getHttpServer())
        .post('/api/dashboard-widgets/replace')
        .set(auth(token))
        .send({ widgets })
        .expect(status);
    const names = async (token: string) =>
      (await listWidgets(token)).body.data.map((w: { name: string }) => w.name);
    const setUp = async (prefix: string) => {
      const tenant = await createTestTenant(prisma, prefix);
      tenantIds.push(tenant.tenantId);
      const member = await createMember(tenant.tenantId, 'ADMIN', prefix);
      return { tenant, member };
    };

    it('replaces the list in the given order and restores the previous one with its ids', async () => {
      const { member } = await setUp('dw-reset');
      await postWidget(member.token, widgetBody('Eigenes 1'));
      await postWidget(member.token, widgetBody('Eigenes 2'));
      const before = (await listWidgets(member.token)).body.data;

      await replace(member.token, [
        widgetBody('Vorlage A'),
        widgetBody('Vorlage B'),
        widgetBody('Vorlage C'),
      ]);
      const reset = await listWidgets(member.token);
      expect(reset.body.data.map((w: { name: string }) => w.name)).toEqual([
        'Vorlage A',
        'Vorlage B',
        'Vorlage C',
      ]);
      expect(reset.body.defaultsOffered).toBe(true);

      await replace(member.token, before);
      expect((await listWidgets(member.token)).body.data).toEqual(before);
    });

    it('empties the list for an empty replacement and keeps it empty', async () => {
      const { member } = await setUp('dw-reset-empty');
      await postWidget(member.token, widgetBody('Weg'));

      await replace(member.token, []);

      const list = await listWidgets(member.token);
      expect(list.body).toEqual({ data: [], defaultsOffered: true });
    });

    it('leaves other users and other tenants untouched', async () => {
      const { tenant, member } = await setUp('dw-reset-scope');
      const other = await createMember(
        tenant.tenantId,
        'SALES',
        'dw-reset-other',
      );
      const tenantB = await createTestTenant(prisma, 'dw-reset-b');
      tenantIds.push(tenantB.tenantId);
      await addMembership(tenantB.tenantId, member.user.id, 'ADMIN');
      const switchTo = activeTenantSwitcher(member.user.id);
      await postWidget(other.token, widgetBody('Fremd'));
      await switchTo(tenantB.tenantId);
      await postWidget(member.token, widgetBody('Mandant B'));
      await switchTo(tenant.tenantId);

      await replace(member.token, [widgetBody('Vorlage')]);

      expect(await names(other.token)).toEqual(['Fremd']);
      await switchTo(tenantB.tenantId);
      expect(await names(member.token)).toEqual(['Mandant B']);
    });

    it('changes nothing when an id belongs to another user or a widget is invalid', async () => {
      const { tenant, member } = await setUp('dw-reset-invalid');
      const other = await createMember(
        tenant.tenantId,
        'SALES',
        'dw-reset-owner',
      );
      const foreign = await postWidget(other.token, widgetBody('Fremd'));
      await postWidget(member.token, widgetBody('Behalten'));

      await replace(
        member.token,
        [widgetBody('Übernahme', foreign.body.id)],
        422,
      );
      await replace(
        member.token,
        [{ ...widgetBody('Extern'), href: 'https://example.test' }],
        422,
      );
      await replace(
        member.token,
        Array.from({ length: 31 }, (_, i) => widgetBody(`W${i}`)),
        400,
      );

      expect(await names(member.token)).toEqual(['Behalten']);
      expect(await names(other.token)).toEqual(['Fremd']);
    });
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
    ['PATCH /api/dashboard-widgets/:id', 'patch', '/api/dashboard-widgets/:id'],
    ['POST /api/dashboard-widgets/swap', 'post', '/api/dashboard-widgets/swap'],
    [
      'POST /api/dashboard-widgets/defaults',
      'post',
      '/api/dashboard-widgets/defaults',
    ],
    [
      'POST /api/dashboard-widgets/replace',
      'post',
      '/api/dashboard-widgets/replace',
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
        const bodies: Record<string, object> = {
          '/api/dashboard-widgets': widgetBody('Demo'),
          '/api/dashboard-widgets/import': { widgets: [importItem('Demo')] },
          '/api/dashboard-widgets/defaults': { widgets: [importItem('Demo')] },
          '/api/dashboard-widgets/replace': { widgets: [] },
          '/api/dashboard-widgets/:id': { name: 'Demo', displayType: 'list' },
          '/api/dashboard-widgets/swap': {
            firstId: seeded.id,
            secondId: randomUUID(),
          },
        };
        await request(app.getHttpServer())
          [method](path.replace(':id', seeded.id))
          .set(auth(demo.token))
          .send(method === 'delete' ? undefined : bodies[path])
          .expect(403);
        expect((await listWidgets(owner.token)).body.data).toHaveLength(1);
      } finally {
        await cleanupDemoGrant();
      }
    },
  );

  describe('hidden fixed cards (AUT-2851)', () => {
    const setHidden = (token: string, body: object, status = 200) =>
      request(app.getHttpServer())
        .put('/api/dashboard-widgets/hidden-cards')
        .set(auth(token))
        .send(body)
        .expect(status);
    const hiddenCards = async (token: string) =>
      (
        await request(app.getHttpServer())
          .get('/api/dashboard-widgets/hidden-cards')
          .set(auth(token))
          .expect(200)
      ).body as { hidden: string[] };

    it('stores hide and show per user and tenant, visible on another device', async () => {
      const tenant = await createTestTenant(prisma, 'dw-cards');
      tenantIds.push(tenant.tenantId);
      const owner = await createMember(tenant.tenantId, 'ADMIN', 'dw-cards-a');
      const other = await createMember(tenant.tenantId, 'SALES', 'dw-cards-b');

      expect(await hiddenCards(owner.token)).toEqual({ hidden: [] });
      await setHidden(owner.token, { card: 'pickerl', hidden: true });
      await setHidden(owner.token, { card: 'agedStock', hidden: true });
      await setHidden(owner.token, { card: 'pickerl', hidden: true });

      expect(await hiddenCards(owner.tokenFor(tenant.tenantId))).toEqual({
        hidden: ['agedStock', 'pickerl'],
      });
      expect(await hiddenCards(other.token)).toEqual({ hidden: [] });

      await setHidden(owner.token, { card: 'pickerl', hidden: false });
      expect(await hiddenCards(owner.token)).toEqual({ hidden: ['agedStock'] });
    });

    it('rejects an unknown card', async () => {
      const tenant = await createTestTenant(prisma, 'dw-cards-bad');
      tenantIds.push(tenant.tenantId);
      const member = await createMember(tenant.tenantId, 'ADMIN', 'dw-cards-c');

      await setHidden(member.token, { card: 'nope', hidden: true }, 400);
    });

    it('lets the read-only DEMO role read but answers 403 on a change', async () => {
      const tenant = await createTestTenant(prisma, 'dw-cards-demo');
      tenantIds.push(tenant.tenantId);
      const demo = await createMember(tenant.tenantId, 'DEMO', 'dw-cards-demo');
      const cleanupDemoGrant = await grantDemoSignIn(
        systemPrisma,
        prisma,
        demo.user.firebaseUid ?? '',
      );
      try {
        await hiddenCards(demo.token);
        await setHidden(demo.token, { card: 'pickerl', hidden: true }, 403);
      } finally {
        await cleanupDemoGrant();
      }
    });
  });

  it('rejects unauthenticated access with 401', async () => {
    await request(app.getHttpServer())
      .get('/api/dashboard-widgets')
      .expect(401);
  });
});
