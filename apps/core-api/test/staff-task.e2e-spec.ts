import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import type { TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { siteClock } from '../src/staff-task/staff-task.time.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(30000);

type Member = { id: string; userId: string; bearer: string };

describe('Tasks and callbacks for colleagues (AUT-4521, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let authService: AuthService;
  let tenant: TestTenantResult;
  let siteId: string;
  let admin: Member;
  let sales: Member;
  let secondSales: Member;
  let accounting: Member;
  let tech: Member;
  let seq = 0;

  // The API checks due days against the clock of the site, so the spec derives its days from the same clock.
  const today = () => siteClock('Europe/Vienna', new Date()).day;
  const dayIn = (days: number) => {
    const date = new Date(`${today()}T00:00:00.000Z`);
    date.setUTCDate(date.getUTCDate() + days);
    return date.toISOString().slice(0, 10);
  };

  const http = () => request(app.getHttpServer());
  const get = (member: Member, url: string) =>
    http().get(url).set('Authorization', member.bearer);
  const post = (member: Member, url: string, body: object = {}) =>
    http().post(url).set('Authorization', member.bearer).send(body);

  async function createMember(role: TenantMemberRole): Promise<Member> {
    seq += 1;
    const unique = `${role.toLowerCase()}-${seq}-${tenant.tenantId}`;
    const firebaseUid = `e2e-task-${unique}`;
    const email = `task-${unique}@example.com`;
    const user = await basePrisma.user.create({
      data: {
        firebaseUid,
        email,
        firstName: role,
        lastName: `Person ${seq}`,
        active_tenant_id: tenant.tenantId,
        memberships: {
          create: { tenant_id: tenant.tenantId, role, is_active: true },
        },
      },
      select: { id: true, memberships: { select: { id: true } } },
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenant.tenantId,
        user_id: user.id,
        site_id: siteId,
      },
    });
    await basePrisma.user.update({
      where: { id: user.id },
      data: { active_site_id: siteId },
    });
    return {
      id: user.memberships[0].id,
      userId: user.id,
      bearer: `Bearer ${createTestAuthToken(authService, tenant, {
        sub: firebaseUid,
        email,
        role,
      })}`,
    };
  }

  async function createCustomerWithVehicle() {
    seq += 1;
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'Rita',
        last_name: `Ruckruf ${seq}`,
        phone: '+43 660 1234567',
        type: 'PRIVATE',
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: customer.id,
        vin: `TASK${seq}${Date.now()}`.slice(0, 17),
        make: 'Muster',
        model: 'Kombi',
        year: 2022,
        plate: `W-TASK${seq}`,
      },
    });
    return { customer, vehicle };
  }

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    basePrisma = app.get<PrismaService>(PrismaService);
    authService = app.get<AuthService>(AuthService);
    tenant = await createTestTenant(basePrisma, 'aut4521');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    siteId = (
      await prisma.site.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId },
        select: { id: true },
      })
    ).id;
    admin = await createMember('ADMIN');
    sales = await createMember('SALES');
    secondSales = await createMember('SALES');
    accounting = await createMember('ACCOUNTING');
    tech = await createMember('TECH');
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    await teardownTestApp(app);
  });

  it('a callback for a colleague shows the phone number, notifies them and ends in the history', async () => {
    const { customer } = await createCustomerWithVehicle();
    const created = await post(sales, '/api/tasks', {
      kind: 'CALLBACK',
      priority: 'URGENT',
      text: 'Bitte wegen Rechnung anrufen',
      due_on: today(),
      assignee_member_id: accounting.id,
      customer_id: customer.id,
    }).expect(201);
    expect(created.body).toMatchObject({
      phone: '+43 660 1234567',
      assignee_member_id: accounting.id,
      status: 'OPEN',
    });

    const notices = await get(accounting, '/api/tasks/notices').expect(200);
    expect(notices.body.unread).toBe(1);
    const mine = await get(accounting, '/api/tasks/mine').expect(200);
    expect(mine.body.tasks).toEqual([
      expect.objectContaining({ id: created.body.id, is_new: true }),
    ]);
    await post(accounting, '/api/tasks/notices/read').expect(200);
    const read = await get(accounting, '/api/tasks/notices').expect(200);
    expect(read.body.unread).toBe(0);

    const onCustomer = await get(
      sales,
      `/api/tasks?customer_id=${customer.id}`,
    ).expect(200);
    expect(onCustomer.body.data.map((t: { id: string }) => t.id)).toEqual([
      created.body.id,
    ]);

    const asCreator = await get(sales, `/api/tasks?customer_id=${customer.id}`);
    expect(asCreator.body.data[0]).toMatchObject({
      can_work: false,
      can_reassign: true,
    });

    const missed = await post(
      accounting,
      `/api/tasks/${created.body.id}/result`,
      { result: 'NOT_REACHED', due_on: dayIn(1), due_time: '09:00' },
    ).expect(200);
    expect(missed.body).toMatchObject({
      status: 'OPEN',
      bucket: 'LATER',
      due_time: '09:00',
      call_attempts: 1,
    });

    const reached = await post(
      accounting,
      `/api/tasks/${created.body.id}/result`,
      { result: 'REACHED' },
    ).expect(200);
    expect(reached.body).toMatchObject({ status: 'DONE', call_attempts: 2 });

    const open = await get(sales, `/api/tasks?customer_id=${customer.id}`);
    expect(open.body.data).toEqual([]);
    const history = await get(
      sales,
      `/api/customers/${customer.id}/activity?types=task`,
    ).expect(200);
    expect(history.body.data).toEqual([
      expect.objectContaining({
        type: 'task',
        ref_id: created.body.id,
        title: 'Bitte wegen Rechnung anrufen',
      }),
    ]);

    const audit = await prisma.auditLog.findMany({
      where: { tenant_id: tenant.tenantId, entity_id: created.body.id },
    });
    expect(audit.length).toBeGreaterThan(0);
    expect(JSON.stringify(audit)).not.toContain('wegen Rechnung');
  });

  it('two people cannot take the same role task', async () => {
    const created = await post(admin, '/api/tasks', {
      text: 'Angebot nachfassen',
      due_on: today(),
      assignee_role: 'SALES',
    }).expect(201);

    const offered = await get(sales, '/api/tasks/mine').expect(200);
    expect(offered.body.tasks).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: created.body.id, can_take: true }),
      ]),
    );

    const results = await Promise.all([
      post(sales, `/api/tasks/${created.body.id}/take`),
      post(secondSales, `/api/tasks/${created.body.id}/take`),
    ]);
    expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
    const lost = results.find((r) => r.status === 409)!;
    expect(lost.body.code).toBe('STAFF_TASK_ALREADY_TAKEN');

    const stored = await prisma.staffTask.findFirstOrThrow({
      where: { id: created.body.id, tenant_id: tenant.tenantId },
    });
    expect([sales.id, secondSales.id]).toContain(stored.assignee_member_id);

    // Another role can neither take it nor finish it.
    await post(accounting, `/api/tasks/${created.body.id}/take`).expect(403);
    await post(accounting, `/api/tasks/${created.body.id}/result`, {
      result: 'DONE',
    }).expect(403);
  });

  it('refuses a mechanic on every task route', async () => {
    const id = '00000000-0000-4000-8000-000000000000';
    for (const url of [
      '/api/tasks/mine',
      '/api/tasks/assignees',
      '/api/tasks/notices',
      `/api/tasks?customer_id=${id}`,
    ]) {
      await get(tech, url).expect(403);
    }
    for (const url of [
      '/api/tasks',
      '/api/tasks/notices/read',
      `/api/tasks/${id}/take`,
      `/api/tasks/${id}/result`,
      `/api/tasks/${id}/assign`,
    ]) {
      await post(tech, url).expect(403);
    }
  });

  it('shows a linked record only with the right to see it and fills in the customer', async () => {
    const { customer, vehicle } = await createCustomerWithVehicle();
    const created = await post(sales, '/api/tasks', {
      text: 'Reifen abholen lassen',
      due_on: dayIn(2),
      assignee_member_id: accounting.id,
      vehicle_id: vehicle.id,
    }).expect(201);
    expect(
      created.body.links.map((link: { type: string }) => link.type),
    ).toEqual(['customer', 'vehicle']);

    // Accounting has no right to see vehicles.
    const mine = await get(accounting, '/api/tasks/mine').expect(200);
    const task = mine.body.tasks.find(
      (t: { id: string }) => t.id === created.body.id,
    );
    expect(task.links).toEqual([
      expect.objectContaining({ type: 'customer', id: customer.id }),
    ]);
    expect(task.hidden_links).toBe(1);

    await post(accounting, '/api/tasks', {
      text: 'Fremdes Fahrzeug',
      due_on: today(),
      vehicle_id: vehicle.id,
    }).expect(404);
  });

  it('rejects empty text, a past day, two assignees and a call result for a plain task', async () => {
    const base = { text: 'Ablage', due_on: today() };
    await post(sales, '/api/tasks', { ...base, text: '   ' }).expect(400);
    await post(sales, '/api/tasks', { ...base, due_on: dayIn(-1) }).expect(400);
    await post(sales, '/api/tasks', {
      ...base,
      assignee_member_id: sales.id,
      assignee_role: 'SALES',
    }).expect(400);
    await post(sales, '/api/tasks', {
      ...base,
      assignee_member_id: tech.id,
    }).expect(400);
    const created = await post(sales, '/api/tasks', base).expect(201);
    expect(created.body.assignee_member_id).toBe(sales.id);
    await post(sales, `/api/tasks/${created.body.id}/result`, {
      result: 'REACHED',
    }).expect(400);
  });

  it('offers the open tasks of a person who left or is absent to the manager for reassignment', async () => {
    const leaver = await createMember('SALES');
    const absent = await createMember('SALES');
    const forLeaver = await post(sales, '/api/tasks', {
      text: 'Kunde informieren',
      due_on: today(),
      assignee_member_id: leaver.id,
    }).expect(201);
    const forAbsent = await post(sales, '/api/tasks', {
      text: 'Unterlagen holen',
      due_on: today(),
      assignee_member_id: absent.id,
    }).expect(201);

    await prisma.tenantMember.update({
      where: { id: leaver.id, tenant_id: tenant.tenantId },
      data: { is_active: false },
    });
    const employee = await prisma.employee.create({
      data: {
        tenant_id: tenant.tenantId,
        user_id: absent.userId,
        name: 'Abwesend Person',
        role: 'SERVICE_ADVISOR',
      },
    });
    await prisma.leaveRequest.create({
      data: {
        tenant_id: tenant.tenantId,
        employee_id: employee.id,
        start_on: new Date(`${today()}T00:00:00.000Z`),
        end_on: new Date(`${today()}T00:00:00.000Z`),
        status: 'BOOKED',
        minutes_charged: 480,
      },
    });

    const managed = await get(admin, '/api/tasks/mine').expect(200);
    expect(managed.body.for_reassignment).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          id: forLeaver.body.id,
          away_reason: 'LEFT',
        }),
        expect.objectContaining({
          id: forAbsent.body.id,
          away_reason: 'ABSENT',
        }),
      ]),
    );
    const colleague = await get(secondSales, '/api/tasks/mine').expect(200);
    expect(colleague.body.for_reassignment).toEqual([]);
    await post(secondSales, `/api/tasks/${forLeaver.body.id}/assign`, {
      assignee_member_id: secondSales.id,
    }).expect(403);

    const moved = await post(admin, `/api/tasks/${forLeaver.body.id}/assign`, {
      assignee_member_id: secondSales.id,
    }).expect(200);
    expect(moved.body).toMatchObject({
      assignee_member_id: secondSales.id,
      away_reason: null,
    });
  });

  it('keeps tasks of another site out of the history and offers the people of that site for reassignment', async () => {
    const { customer } = await createCustomerWithVehicle();
    const main = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId, id: siteId },
      select: { legal_entity_id: true },
    });
    const branch = await prisma.site.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: main.legal_entity_id,
        code: 'TASK-2',
        name: 'Filiale Zwei',
        timezone: 'Europe/Vienna',
      },
    });
    const branchOnly = await createMember('ACCOUNTING');
    await prisma.siteMembership.updateMany({
      where: { tenant_id: tenant.tenantId, user_id: branchOnly.userId },
      data: { site_id: branch.id },
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenant.tenantId,
        user_id: admin.userId,
        site_id: branch.id,
      },
    });
    const base = {
      tenant_id: tenant.tenantId,
      site_id: branch.id,
      customer_id: customer.id,
      due_on: new Date(`${today()}T00:00:00.000Z`),
      assignee_role: 'SALES' as const,
    };
    await prisma.staffTask.create({
      data: {
        ...base,
        text: 'Nur in der Filiale',
        status: 'DONE',
        completed_at: new Date(),
      },
    });
    const open = await prisma.staffTask.create({
      data: { ...base, text: 'Offen in der Filiale' },
    });

    const history = await get(
      sales,
      `/api/customers/${customer.id}/activity?types=task`,
    ).expect(200);
    expect(history.body.data).toEqual([]);

    const active = await get(admin, '/api/tasks/assignees').expect(200);
    expect(active.body.members.map((m: { id: string }) => m.id)).not.toContain(
      branchOnly.id,
    );
    const ofTask = await get(
      admin,
      `/api/tasks/assignees?task_id=${open.id}`,
    ).expect(200);
    const ids = ofTask.body.members.map((m: { id: string }) => m.id);
    expect(ids).toContain(branchOnly.id);
    expect(ids).not.toContain(sales.id);
    await get(sales, `/api/tasks/assignees?task_id=${open.id}`).expect(404);

    const moved = await post(admin, `/api/tasks/${open.id}/assign`, {
      assignee_member_id: branchOnly.id,
    }).expect(200);
    expect(moved.body).toMatchObject({
      assignee_member_id: branchOnly.id,
      other_site_name: 'Filiale Zwei',
      can_work: true,
      can_reassign: true,
    });
  });

  it('moves tasks with a customer merge and removes their text on privacy deletion', async () => {
    const source = (await createCustomerWithVehicle()).customer;
    const target = (await createCustomerWithVehicle()).customer;
    const created = await post(sales, '/api/tasks', {
      text: 'Wegen Umzug anrufen',
      due_on: today(),
      customer_id: source.id,
    }).expect(201);

    await post(admin, `/api/customers/${source.id}/merge`, {
      targetCustomerId: target.id,
    }).expect(200);
    const moved = await prisma.staffTask.findFirstOrThrow({
      where: { id: created.body.id, tenant_id: tenant.tenantId },
    });
    expect(moved.customer_id).toBe(target.id);

    await post(admin, `/api/customers/${target.id}/erase`).expect(201);
    await expect(
      prisma.staffTask.count({
        where: { id: created.body.id, tenant_id: tenant.tenantId },
      }),
    ).resolves.toBe(0);
  });
});
