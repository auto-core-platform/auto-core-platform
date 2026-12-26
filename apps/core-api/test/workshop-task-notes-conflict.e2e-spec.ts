import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const FIRST = 'Bremsleitung hinten undicht';
const SECOND = 'Öl gewechselt';
const CODE = 'WORKSHOP_TASK_NOTES_STALE';

describe('Workshop task mechanic notes changed concurrently (e2e, AUT-4382)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let authService: AuthService;
  let adminToken: string;
  let techToken: string;
  let techUserId: string;
  let mechanicId: string;
  let siteId: string;
  let orderId: string;

  const api = () => request(app.getHttpServer());

  async function createTask(notes: string | null = null) {
    const task = await prisma.workshopTask.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: orderId,
        title: 'Notes',
        sequence: 1,
        mechanic_notes: notes,
      },
    });
    return task.id;
  }

  const patchTask = (taskId: string, body: object, token = adminToken) =>
    api()
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);

  const saveDiagnostics = (taskId: string, body: object) =>
    api()
      .patch(`/api/mechanic/tasks/${taskId}/diagnostics`)
      .set('Authorization', `Bearer ${techToken}`)
      .send(body);

  async function stored(taskId: string) {
    return prisma.workshopTask.findFirstOrThrow({
      where: { id: taskId },
      select: { mechanic_notes: true, title: true, status: true },
    });
  }

  async function createVoiceDraft(taskId: string, text: string) {
    const draft = await prisma.workshopVoiceNoteDraft.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: taskId,
        mechanic_employee_id: mechanicId,
        target_language_code: 'de',
        original_text: text,
        translated_text: text,
        provider: 'test',
        model: 'test',
      },
    });
    return draft.id;
  }

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    const testTenant = await createTestTenant(basePrisma, 'task-notes-stale');
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    authService = app.get(AuthService);
    adminToken = createTestAuthToken(authService, testTenant);
    siteId = await resolveTestMainSiteId(basePrisma, tenantId);

    const firebaseUid = `e2e-notes-tech-${Date.now()}`;
    const user = await basePrisma.user.create({
      data: {
        firebaseUid,
        email: `${firebaseUid}@workshop.local`,
        active_site_id: siteId,
      },
    });
    techUserId = user.id;
    await seedTestTenantMember(basePrisma, {
      tenantId,
      userId: user.id,
      role: 'TECH',
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenantId,
        user_id: user.id,
        site_id: siteId,
        is_active: true,
      },
    });
    techToken = authService.createTestToken({
      sub: firebaseUid,
      email: user.email,
      tenantId,
      role: 'TECH',
    });
    const mechanic = await prisma.employee.create({
      data: {
        tenant_id: tenantId,
        name: 'Notes Mechanic',
        role: 'MECHANIC',
        is_active: true,
        user_id: user.id,
      },
    });
    mechanicId = mechanic.id;

    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Notes',
        last_name: 'Stale',
        type: 'PRIVATE',
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        customer_id: customer.id,
        make: 'VW',
        model: 'Polo',
        year: 2020,
        vin: `VIN-NOTES-STALE-${Date.now()}`,
      },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        order_number: `WO-NOTES-${Date.now()}`,
        customer_id: customer.id,
        vehicle_id: vehicle.id,
        mechanic_id: mechanicId,
        odometer: 1000,
        fuel_level: 50,
        status: 'INTAKE',
      },
    });
    orderId = order.id;
  });

  afterAll(async () => {
    if (tenantId) {
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    if (techUserId) {
      await basePrisma.user.deleteMany({ where: { id: techUserId } });
    }
    await teardownTestApp(app, basePrisma);
  });

  describe.each([
    ['the task update', patchTask],
    ['the diagnostics auto-save', saveDiagnostics],
  ])('%s', (_way, save) => {
    it('refuses a second save with an old state and keeps the first text', async () => {
      const taskId = await createTask();
      await save(taskId, {
        mechanicNotes: FIRST,
        expectedMechanicNotes: '',
      }).expect(200);

      const res = await save(taskId, {
        mechanicNotes: SECOND,
        expectedMechanicNotes: '',
      }).expect(409);

      expect(res.body.code).toBe(CODE);
      expect((await stored(taskId)).mechanic_notes).toBe(FIRST);
    });

    it('accepts a save on top of the current notes', async () => {
      const taskId = await createTask(FIRST);

      await save(taskId, {
        mechanicNotes: `${FIRST}\n${SECOND}`,
        expectedMechanicNotes: FIRST,
      }).expect(200);

      expect((await stored(taskId)).mechanic_notes).toBe(`${FIRST}\n${SECOND}`);
    });

    it('accepts the repeat of a save that already arrived', async () => {
      const taskId = await createTask(FIRST);

      await save(taskId, {
        mechanicNotes: FIRST,
        expectedMechanicNotes: '',
      }).expect(200);
    });
  });

  it('does not conflict when another field of the task changed', async () => {
    const taskId = await createTask(FIRST);
    await patchTask(taskId, { title: 'Neu' }).expect(200);

    await patchTask(taskId, {
      mechanicNotes: SECOND,
      expectedMechanicNotes: FIRST,
    }).expect(200);

    expect(await stored(taskId)).toMatchObject({
      title: 'Neu',
      mechanic_notes: SECOND,
    });
  });

  it('refuses old notes sent together with a status change and changes neither', async () => {
    const taskId = await createTask(FIRST);

    const res = await patchTask(taskId, {
      status: 'IN_PROGRESS',
      mechanicNotes: SECOND,
      expectedMechanicNotes: '',
    }).expect(409);

    expect(res.body.code).toBe(CODE);
    expect(await stored(taskId)).toMatchObject({
      status: 'NOT_STARTED',
      mechanic_notes: FIRST,
    });
  });

  it('adds an accepted voice note below notes written in the meantime', async () => {
    const taskId = await createTask();
    const draftId = await createVoiceDraft(taskId, SECOND);
    await patchTask(taskId, { mechanicNotes: FIRST }).expect(200);

    await saveDiagnostics(taskId, { voiceNoteDraftId: draftId }).expect(200);

    expect((await stored(taskId)).mechanic_notes).toBe(`${FIRST}\n\n${SECOND}`);
  });

  it('keeps the voice draft pending when the notes sent with it are refused', async () => {
    const taskId = await createTask(FIRST);
    const draftId = await createVoiceDraft(taskId, SECOND);

    await saveDiagnostics(taskId, {
      voiceNoteDraftId: draftId,
      mechanicNotes: SECOND,
      expectedMechanicNotes: '',
    }).expect(409);

    const draft = await prisma.workshopVoiceNoteDraft.findFirstOrThrow({
      where: { id: draftId },
    });
    expect(draft.status).toBe('PENDING');
    expect((await stored(taskId)).mechanic_notes).toBe(FIRST);
  });

  it('answers 404, not 409, to another tenant and changes nothing', async () => {
    const taskId = await createTask(FIRST);
    const other = await createTestTenant(basePrisma, 'task-notes-other');
    try {
      await patchTask(
        taskId,
        { mechanicNotes: SECOND, expectedMechanicNotes: '' },
        createTestAuthToken(authService, other),
      ).expect(404);
      expect((await stored(taskId)).mechanic_notes).toBe(FIRST);
    } finally {
      await cleanupTestTenantGraph(basePrisma, other.tenantId);
    }
  });
});
