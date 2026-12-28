import { DashboardRealtimeService } from '../src/dashboard-realtime/dashboard-realtime.service.js';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestUsers,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  seedTestEmployee,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import {
  createEstimateTestApp,
  createOrderWithTask,
  enableEstimateSend,
} from './support/estimate-test-app.js';
import { deleteDocumentBrandRows } from './helpers/e2e-suite.js';
import { teardownTestApp } from './test-lifecycle.js';

/** Advisor-recorded decisions, overrun tracking and "Resume waiting tasks" (AUT-355). */
describe('Workshop estimate approval capture (e2e, AUT-355)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let adminToken: string;
  let adminUserId: string;
  let adminFirebaseUid: string;
  let customerId: string;
  const createdUserIds: string[] = [];
  let restoreEstimateSend: () => void;

  const api = () => request(app.getHttpServer());
  const adminAuth = () => ({ Authorization: `Bearer ${adminToken}` });

  async function createOrderWithLabor(qty = 2, unitPrice = 80) {
    const { orderId, taskId } = await createOrderWithTask({
      app,
      prisma,
      headers: adminAuth(),
      tenantId,
      customerId,
    });
    await addLaborLine(orderId, taskId, {
      itemNo: 'LAB-INSP',
      description: 'Inspektion',
      qty,
      unitPrice,
    });
    return { orderId, taskId };
  }

  async function addLaborLine(
    orderId: string,
    taskId: string,
    line: {
      itemNo: string;
      description: string;
      qty: number;
      unitPrice: number;
    },
  ) {
    await api()
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
      .set(adminAuth())
      .send({
        expectedLineItemsVersion: 0,
        items: [{ type: 'LABOR', ...line }],
      })
      .expect(200);
  }

  async function sentVersion(orderId: string) {
    const created = await api()
      .post(`/api/workshop/orders/${orderId}/estimates`)
      .set(adminAuth())
      .expect(201);
    const versionId = created.body.versions[0].id as string;
    await api()
      .post(`/api/workshop/estimates/${versionId}/send`)
      .set(adminAuth())
      .expect(200);
    return versionId;
  }

  function decide(versionId: string, body: Record<string, unknown>) {
    return api()
      .post(`/api/workshop/estimates/${versionId}/approve-advisor`)
      .set(adminAuth())
      .send(body);
  }

  const validDecision = {
    decision: 'APPROVED',
    channel: 'PHONE',
    amount_quoted_gross: '192.00',
    note: 'Telefonisch bestätigt, Kunde möchte Termin am Freitag.',
  };

  beforeAll(async () => {
    restoreEstimateSend = enableEstimateSend();
    app = await createEstimateTestApp('e2e-estimate-approval-archive');

    basePrisma = app.get<PrismaService>(PrismaService);
    prisma = basePrisma;
    const testTenant = await createTestTenant(basePrisma);
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    adminFirebaseUid = testTenant.firebaseUid;
    adminToken = createTestAuthToken(app.get(AuthService), testTenant);
    const adminUser = await basePrisma.user.findFirstOrThrow({
      where: { firebaseUid: adminFirebaseUid },
      select: { id: true },
    });
    adminUserId = adminUser.id;
    await seedReadySellerAndAccountingProfile(prisma, tenantId);

    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Erika',
        last_name: 'Musterfrau',
        email: `ap-${Date.now()}@example.com`,
        type: 'PRIVATE',
        address_street: 'Ringstraße 9',
        address_zip: '8020',
        address_city: 'Graz',
        address_country: 'AT',
      },
    });
    customerId = customer.id;
  });

  afterAll(async () => {
    restoreEstimateSend();

    await prisma.notificationOutbox.deleteMany();
    await prisma.pushPreference.deleteMany();
    await prisma.workshopEstimateOverrun.deleteMany();
    await prisma.workshopEstimateApproval.deleteMany();
    await prisma.workshopEstimateBrandAssetReference.deleteMany();
    await prisma.workshopEstimateApprovalToken.deleteMany();
    await prisma.workshopEstimateVersion.deleteMany();
    await prisma.workshopEstimate.deleteMany();
    await prisma.workshopEstimateSequence.deleteMany();
    // AUT-3894 issues an invoice, which would keep its order from being deleted.
    await deleteDocumentBrandRows(basePrisma, prisma, tenantId);
    await prisma.invoiceItem.deleteMany();
    await prisma.invoice.deleteMany();
    await prisma.invoiceSequence.deleteMany();
    await prisma.workshopTaskLineItem.deleteMany();
    await prisma.workshopTask.deleteMany();
    await prisma.workshopOrder.deleteMany();
    await prisma.vehicle.deleteMany();
    await prisma.customer.deleteMany();
    await prisma.employee.deleteMany({
      where: { name: { startsWith: 'Push ' } },
    });
    await cleanupTestUsers(basePrisma, createdUserIds);
    await teardownTestApp(app, prisma);
  });

  it('records an advisor phone approval on the sent version, with evidence, audit and event, and no IP or user agent', async () => {
    const { orderId } = await createOrderWithLabor(2, 80);
    const versionId = await sentVersion(orderId);
    const emit = jest.spyOn(
      app.get(DashboardRealtimeService),
      'emitEntityUpdated',
    );

    let res: Awaited<ReturnType<typeof decide>>;
    try {
      res = await decide(versionId, validDecision).expect(201);

      // AUT-2530: the committed decision reaches the site room as one ESTIMATE event for this version.
      expect(
        emit.mock.calls
          .map(([, input]) => input)
          .filter(
            (input) =>
              input.type === 'ESTIMATE' && input.entityId === versionId,
          ),
      ).toEqual([
        expect.objectContaining({
          action: 'UPDATED',
          status: 'APPROVED',
          siteId: expect.any(String),
        }),
      ]);
    } finally {
      emit.mockRestore();
    }

    expect(res.body.status).toBe('APPROVED');
    expect(res.body.approval).toMatchObject({
      channel: 'PHONE',
      decision: 'APPROVED',
      amount_quoted_gross: '192.00',
      note: validDecision.note,
      recorded_by_user_id: adminUserId,
    });
    const approval = await prisma.workshopEstimateApproval.findFirstOrThrow({
      where: { workshop_estimate_version_id: versionId },
    });
    expect(approval).toMatchObject({
      channel: 'PHONE',
      decision: 'APPROVED',
      ip_address: null,
      user_agent: null,
      approval_token_id: null,
      legal_blocks_accepted: false,
      b2c_declaration_accepted: false,
    });
    const audit = await prisma.auditLog.findFirstOrThrow({
      where: {
        entity_type: 'WorkshopEstimateApproval',
        entity_id: approval.id,
      },
    });
    expect(audit).toMatchObject({
      action: 'CREATE',
      actor_type: 'USER',
      actor_user_id: adminUserId,
    });
    expect(audit.after).toMatchObject({
      note: validDecision.note,
      recorded_by_user_id: adminUserId,
    });
    const event = await prisma.notificationOutbox.findFirstOrThrow({
      where: {
        event_type: 'CUSTOMER_ESTIMATE_DECIDED',
        source_entity_id: versionId,
      },
    });
    expect(event).toMatchObject({
      channel: 'IN_APP',
      recipient_kind: 'INTERNAL_TEAM',
      status: 'ACCEPTED',
      workshop_order_id: orderId,
    });
    const timeline = await api()
      .get(`/api/workshop/orders/${orderId}/communications`)
      .set(adminAuth())
      .expect(200);
    expect(timeline.body.data).toContainEqual(
      expect.objectContaining({
        kind: 'ESTIMATE_APPROVAL',
        channel: 'PHONE',
        decision: 'APPROVED',
        version: 1,
      }),
    );
  });

  it('names the recorder with the tenant employee name, also after they left the tenant (AUT-3895)', async () => {
    const { orderId } = await createOrderWithLabor(2, 80);
    const versionId = await sentVersion(orderId);
    await decide(versionId, validDecision).expect(201);
    const uid = `e2e-recorder-${randomUUID()}`;
    const recorder = await basePrisma.user.create({
      data: { firebaseUid: uid, email: `${uid}@example.com` },
    });
    createdUserIds.push(recorder.id);
    await seedTestEmployee(prisma, {
      tenantId,
      name: 'Push Anna Berger',
      role: 'MECHANIC',
      userId: recorder.id,
    });
    // No membership: the recorder is no longer a member of the tenant.
    await prisma.workshopEstimateApproval.updateMany({
      where: { workshop_estimate_version_id: versionId },
      data: { recorded_by_user_id: recorder.id },
    });

    const res = await api()
      .get(`/api/workshop/estimates/${versionId}`)
      .set(adminAuth())
      .expect(200);

    expect(res.body.approval).toMatchObject({
      recorded_by_name: 'Push Anna Berger',
      recorded_at: expect.any(String),
      customer_name: null,
    });
  });

  it('takes the intake approval limit as approval of a never sent estimate, until the order costs more (AUT-3894)', async () => {
    const { orderId, taskId } = await createOrderWithLabor(2, 80);
    await api()
      .patch(`/api/workshop/orders/${orderId}`)
      .set(adminAuth())
      .send({ approvalLimitCents: 20000 })
      .expect(200);
    await api()
      .post(`/api/workshop/orders/${orderId}/estimates`)
      .set(adminAuth())
      .expect(201);
    const detail = () =>
      api().get(`/api/workshop/orders/${orderId}`).set(adminAuth()).expect(200);
    expect((await detail()).body.approvalLimitCheck).toEqual({
      limit_cents: 20000,
      current_gross: '192.00',
      exceeded: false,
      covers_approval: true,
      source: 'INTAKE',
      missing_gross: '0.00',
    });

    await api()
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .set(adminAuth())
      .send({ status: 'DONE' })
      .expect(200);

    await prisma.workshopTaskLineItem.updateMany({
      where: { workshop_task_id: taskId },
      data: { quantity: 3 },
    });
    expect((await detail()).body.approvalLimitCheck).toMatchObject({
      current_gross: '288.00',
      exceeded: true,
      covers_approval: false,
    });
    const blocked = await api()
      .post('/api/invoices/drafts')
      .set(adminAuth())
      .send({ workshopOrderId: orderId })
      .expect(409);
    expect(blocked.body.code).toBe('WORKSHOP_ESTIMATE_NOT_APPROVED');
  });

  it('asks again on regenerate and issue once a draft made within the limit is no longer covered (AUT-3894)', async () => {
    const { orderId, taskId } = await createOrderWithLabor(2, 80);
    const setLimit = (approvalLimitCents: number) =>
      prisma.workshopOrder.update({
        where: { id: orderId },
        data: { approval_limit_cents: approvalLimitCents },
      });
    const createDraft = (body: Record<string, unknown> = {}) =>
      api()
        .post('/api/invoices/drafts')
        .set(adminAuth())
        .send({ workshopOrderId: orderId, ...body });
    const change = (invoiceId: string, step: 'regenerate' | 'issue') =>
      api().patch(`/api/invoices/${invoiceId}/${step}`).set(adminAuth());
    await setLimit(20000);
    await api()
      .post(`/api/workshop/orders/${orderId}/estimates`)
      .set(adminAuth())
      .expect(201);
    await api()
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .set(adminAuth())
      .send({ status: 'DONE' })
      .expect(200);
    const draftId = (await createDraft().expect(201)).body.id as string;

    // Lines unchanged, so the draft is not stale: only the limit no longer covers the order.
    await setLimit(10000);
    const issue = await change(draftId, 'issue').expect(409);
    expect(issue.body.code).toBe('WORKSHOP_ESTIMATE_NOT_APPROVED');

    await setLimit(20000);
    await prisma.workshopTaskLineItem.updateMany({
      where: { workshop_task_id: taskId },
      data: { quantity: 3 },
    });
    const regenerate = await change(draftId, 'regenerate').expect(409);
    expect(regenerate.body.code).toBe('WORKSHOP_ESTIMATE_NOT_APPROVED');

    // The way forward: discard, then create the draft again with a reason.
    await api().delete(`/api/invoices/${draftId}`).set(adminAuth()).expect(200);
    const againId = (
      await createDraft({
        estimateOverrideReason: 'Kunde hat telefonisch zugestimmt.',
      }).expect(201)
    ).body.id as string;
    await change(againId, 'regenerate').expect(200);
    await change(againId, 'issue').expect(200);
  });

  describe('push to staff (AUT-766)', () => {
    async function staffMember(
      name: string,
      role: 'SERVICE_ADVISOR' | 'MECHANIC',
      optedIn: boolean,
    ) {
      const user = await basePrisma.user.create({
        data: {
          firebaseUid: `e2e-push-${randomUUID()}`,
          email: `push-${randomUUID()}@example.com`,
        },
        select: { id: true },
      });
      createdUserIds.push(user.id);
      await seedTestTenantMember(basePrisma, {
        tenantId,
        userId: user.id,
        role: 'SALES',
      });
      await prisma.siteMembership.create({
        data: {
          tenant_id: tenantId,
          user_id: user.id,
          site_id: await resolveTestMainSiteId(basePrisma, tenantId),
          is_active: true,
        },
      });
      const employee = await seedTestEmployee(prisma, {
        tenantId,
        name: `Push ${name}`,
        role,
        userId: user.id,
      });
      if (optedIn) {
        await prisma.pushPreference.create({
          data: {
            tenant_id: tenantId,
            user_id: user.id,
            enabled_events: ['CUSTOMER_ESTIMATE_DECIDED'],
          },
        });
      }
      return { userId: user.id, employeeId: employee.id };
    }

    const pushRows = (orderId: string) =>
      prisma.notificationOutbox.findMany({
        where: { workshop_order_id: orderId, channel: 'PUSH' },
        select: {
          recipient_user_id: true,
          event_type: true,
          status: true,
          payload: true,
          body: true,
        },
      });

    it('writes a push row for each opted-in advisor of the site, and for the order mechanic only on approval', async () => {
      await prisma.pushPreference.deleteMany();
      const advisor = await staffMember('Advisor', 'SERVICE_ADVISOR', true);
      await staffMember('Advisor off', 'SERVICE_ADVISOR', false);
      const mechanic = await staffMember('Mechanic', 'MECHANIC', true);

      const approved = await createOrderWithLabor(1, 50);
      await prisma.workshopTask.update({
        where: { id: approved.taskId },
        data: { mechanic_id: mechanic.employeeId },
      });
      await decide(await sentVersion(approved.orderId), {
        ...validDecision,
        amount_quoted_gross: '60.00',
      }).expect(201);

      const approvedRows = await pushRows(approved.orderId);
      expect(approvedRows.map((row) => row.recipient_user_id).sort()).toEqual(
        [advisor.userId, mechanic.userId].sort(),
      );
      for (const row of approvedRows) {
        expect(row).toMatchObject({
          event_type: 'CUSTOMER_ESTIMATE_DECIDED',
          status: 'PENDING',
          payload: { decision: 'APPROVED' },
          body: null,
        });
      }

      const declined = await createOrderWithLabor(1, 50);
      await prisma.workshopTask.update({
        where: { id: declined.taskId },
        data: { mechanic_id: mechanic.employeeId },
      });
      await decide(await sentVersion(declined.orderId), {
        decision: 'DECLINED',
        channel: 'PHONE',
        amount_quoted_gross: '60.00',
        note: 'Kunde lehnt den Kostenvoranschlag telefonisch ab.',
      }).expect(201);

      const declinedRows = await pushRows(declined.orderId);
      expect(declinedRows.map((row) => row.recipient_user_id)).toEqual([
        advisor.userId,
      ]);
      expect(declinedRows[0].payload).toMatchObject({ decision: 'DECLINED' });
    });

    it('writes no push row when nobody opted in, and the in-app notice is unchanged', async () => {
      await prisma.pushPreference.deleteMany();
      const { orderId } = await createOrderWithLabor(1, 50);

      await decide(await sentVersion(orderId), {
        ...validDecision,
        amount_quoted_gross: '60.00',
      }).expect(201);

      expect(await pushRows(orderId)).toEqual([]);
      expect(
        await prisma.notificationOutbox.count({
          where: { workshop_order_id: orderId, channel: 'IN_APP' },
        }),
      ).toBe(1);
    });
  });

  it('records a declined decision with the channel, reaction and note the advisor gave', async () => {
    const { orderId } = await createOrderWithLabor(1, 60);
    const versionId = await sentVersion(orderId);

    const res = await decide(versionId, {
      decision: 'DECLINED',
      channel: 'IN_PERSON',
      amount_quoted_gross: '72.00',
      customer_reaction: 'QUESTIONED',
      note: '  Kunde möchte den Preis vorher besprechen.  ',
    }).expect(201);

    expect(res.body.status).toBe('DECLINED');
    expect(res.body.approval).toMatchObject({
      channel: 'IN_PERSON',
      decision: 'DECLINED',
      customer_reaction: 'QUESTIONED',
      note: 'Kunde möchte den Preis vorher besprechen.',
    });
  });

  it('refuses an amount that is not the sent gross total, and records nothing', async () => {
    const { orderId } = await createOrderWithLabor(2, 80);
    const versionId = await sentVersion(orderId);

    const res = await decide(versionId, {
      ...validDecision,
      amount_quoted_gross: '180.00',
    }).expect(422);

    expect(res.body.code).toBe('ESTIMATE_AMOUNT_MISMATCH');
    expect(res.body.expected_amount_gross).toBe('192.00');
    expect(
      await prisma.workshopEstimateApproval.count({
        where: { workshop_estimate_version_id: versionId },
      }),
    ).toBe(0);
  });

  it('refuses a link channel, a short note and a future decision time', async () => {
    const { orderId } = await createOrderWithLabor();
    const versionId = await sentVersion(orderId);

    await decide(versionId, { ...validDecision, channel: 'LINK' }).expect(400);
    await decide(versionId, { ...validDecision, note: 'ok' }).expect(400);
    const future = await decide(versionId, {
      ...validDecision,
      decided_at: new Date(Date.now() + 3_600_000).toISOString(),
    }).expect(422);
    expect(future.body.code).toBe('ESTIMATE_DECISION_TIME_INVALID');
  });

  it('refuses a draft version with 409, because only a sent version can be decided', async () => {
    const { orderId } = await createOrderWithLabor();
    const created = await api()
      .post(`/api/workshop/orders/${orderId}/estimates`)
      .set(adminAuth())
      .expect(201);

    const res = await decide(
      created.body.versions[0].id as string,
      validDecision,
    ).expect(409);
    expect(res.body.code).toBe('ESTIMATE_VERSION_NOT_SENT');
  });

  it('refuses a superseded version with 409 and leaves the current version decidable', async () => {
    const { orderId } = await createOrderWithLabor();
    const firstVersionId = await sentVersion(orderId);
    const revised = await api()
      .post(`/api/workshop/orders/${orderId}/estimates/revisions`)
      .set(adminAuth())
      .expect(201);
    const secondVersionId = revised.body.id as string;
    await api()
      .post(`/api/workshop/estimates/${secondVersionId}/send`)
      .set(adminAuth())
      .expect(200);

    const outdated = await decide(firstVersionId, validDecision).expect(409);
    expect(outdated.body.code).toBe('ESTIMATE_VERSION_SUPERSEDED');
    const current = await decide(secondVersionId, validDecision).expect(201);
    expect(current.body.status).toBe('APPROVED');
  });

  it('refuses a second decision on the same version with 409', async () => {
    const { orderId } = await createOrderWithLabor();
    const versionId = await sentVersion(orderId);
    await decide(versionId, validDecision).expect(201);

    const again = await decide(versionId, {
      ...validDecision,
      decision: 'DECLINED',
    }).expect(409);
    expect(again.body.code).toBe('ESTIMATE_VERSION_ALREADY_DECIDED');
  });

  it('refuses a version whose validity has passed, and marks it expired', async () => {
    const { orderId } = await createOrderWithLabor();
    const versionId = await sentVersion(orderId);
    await prisma.workshopEstimateVersion.updateMany({
      where: { id: versionId },
      data: { valid_until: new Date(Date.now() - 60_000) },
    });

    const res = await decide(versionId, validDecision).expect(409);
    expect(res.body.code).toBe('ESTIMATE_VERSION_EXPIRED');
    const version = await prisma.workshopEstimateVersion.findFirstOrThrow({
      where: { id: versionId },
      select: { status: true },
    });
    expect(version.status).toBe('EXPIRED');
  });

  it('refuses a TECH session on the decision, the overrun notice and resume waiting tasks', async () => {
    const techFirebaseUid = `ap-tech-${randomUUID()}`;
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
    const tech = { Authorization: `Bearer ${techToken}` };
    const { orderId } = await createOrderWithLabor();
    const versionId = await sentVersion(orderId);

    await api()
      .post(`/api/workshop/estimates/${versionId}/approve-advisor`)
      .set(tech)
      .send(validDecision)
      .expect(403);
    await api()
      .post(`/api/workshop/estimates/${versionId}/revoke-decision`)
      .set(tech)
      .send({ approval_id: randomUUID(), reason: 'Irrtum' })
      .expect(403);
    await api()
      .post(`/api/workshop/orders/${orderId}/overrun/notify`)
      .set(tech)
      .send({
        channel: 'PHONE',
        amount_quoted_gross: '192.00',
        customer_reaction: 'AGREED',
        note: 'Hinweis',
      })
      .expect(403);
    await api()
      .post(`/api/workshop/orders/${orderId}/tasks/resume-waiting`)
      .set(tech)
      .expect(403);
  });

  it('resumes the tasks that wait for the customer, and no others', async () => {
    const { orderId, taskId } = await createOrderWithLabor();
    await prisma.workshopTask.update({
      where: { id: taskId },
      data: { status: 'WAITING_CUSTOMER' },
    });
    await sentVersion(orderId);

    const resumed = await api()
      .post(`/api/workshop/orders/${orderId}/tasks/resume-waiting`)
      .set(adminAuth())
      .expect(200);
    expect(resumed.body.resumed_task_ids).toEqual([taskId]);
    const task = await prisma.workshopTask.findFirstOrThrow({
      where: { id: taskId },
      select: { status: true },
    });
    expect(task.status).toBe('PAUSED');

    const again = await api()
      .post(`/api/workshop/orders/${orderId}/tasks/resume-waiting`)
      .set(adminAuth())
      .expect(200);
    expect(again.body.resumed_task_ids).toEqual([]);
  });

  it('tracks an overrun from the first read, records the advisor notice once, and times it', async () => {
    const { orderId } = await createOrderWithLabor(2, 80);
    const versionId = await sentVersion(orderId);
    await decide(versionId, validDecision).expect(201);
    // AUT-2719: the deviation is always there once a version is approved, also without a flagged overrun.
    const unchanged = await api()
      .get(`/api/workshop/orders/${orderId}/estimates`)
      .set(adminAuth())
      .expect(200);
    expect(unchanged.body.data[0]).toMatchObject({
      overrun_warning: null,
      current_total_gross: '192.00',
      deviation_pct: '0.0',
      deviates: false,
    });
    const extra = await api()
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set(adminAuth())
      .send({ title: 'Bremsflüssigkeit' })
      .expect(201);
    await addLaborLine(orderId, extra.body.id as string, {
      itemNo: 'LAB-BRF',
      description: 'Bremsflüssigkeit wechseln',
      qty: 1,
      unitPrice: 45,
    });

    const estimate = await api()
      .get(`/api/workshop/orders/${orderId}/estimates`)
      .set(adminAuth())
      .expect(200);
    const warning = estimate.body.data[0].overrun_warning;
    expect(warning).toMatchObject({
      new_work_lines: true,
      current_total_gross: '246.00',
      approved_total_gross: '192.00',
      requires_customer_notice: true,
      notified_at: null,
    });
    expect(warning.detected_at).toEqual(expect.any(String));
    expect(estimate.body.data[0]).toMatchObject({
      current_total_gross: '246.00',
      deviation_pct: '28.1',
      deviates: true,
    });

    const mismatch = await api()
      .post(`/api/workshop/orders/${orderId}/overrun/notify`)
      .set(adminAuth())
      .send({
        channel: 'PHONE',
        amount_quoted_gross: '190.00',
        customer_reaction: 'AGREED',
        note: 'Zusatzarbeit zugestimmt',
      })
      .expect(422);
    expect(mismatch.body).toMatchObject({
      code: 'OVERRUN_AMOUNT_MISMATCH',
      expected_amount_gross: '246.00',
    });
    const notice = await api()
      .post(`/api/workshop/orders/${orderId}/overrun/notify`)
      .set(adminAuth())
      .send({
        channel: 'PHONE',
        amount_quoted_gross: '246.00',
        customer_reaction: 'AGREED',
        note: 'Zusatzarbeit zugestimmt',
      })
      .expect(201);
    expect(notice.body).toMatchObject({
      version: 1,
      channel: 'PHONE',
      amount_quoted_gross: '246.00',
      customer_reaction: 'AGREED',
    });

    await api()
      .post(`/api/workshop/orders/${orderId}/overrun/notify`)
      .set(adminAuth())
      .send({
        channel: 'PHONE',
        amount_quoted_gross: '246.00',
        customer_reaction: 'AGREED',
        note: 'Zweite Mitteilung',
      })
      .expect(409);

    const timeline = await api()
      .get(`/api/workshop/orders/${orderId}/communications`)
      .set(adminAuth())
      .expect(200);
    expect(timeline.body.data).toContainEqual(
      expect.objectContaining({
        kind: 'OVERRUN_NOTIFICATION',
        channel: 'PHONE',
      }),
    );
    const row = await prisma.workshopEstimateOverrun.findFirstOrThrow({
      where: { workshop_estimate_version_id: versionId },
    });
    expect(row.notified_by_user_id).toBe(adminUserId);
    const audit = await prisma.auditLog.findFirst({
      where: {
        entity_type: 'WorkshopEstimateOverrun',
        entity_id: row.id,
        action: 'CREATE',
      },
    });
    expect(audit).not.toBeNull();
    const noticeAudit = await prisma.auditLog.findFirst({
      where: {
        entity_type: 'WorkshopEstimateOverrun',
        entity_id: row.id,
        action: 'UPDATE',
      },
    });
    expect(noticeAudit).not.toBeNull();
  });

  it('refuses an overrun notice when the order has no overrun', async () => {
    const { orderId } = await createOrderWithLabor();
    await sentVersion(orderId);

    const res = await api()
      .post(`/api/workshop/orders/${orderId}/overrun/notify`)
      .set(adminAuth())
      .send({
        channel: 'EMAIL',
        amount_quoted_gross: '192.00',
        customer_reaction: 'NO_RESPONSE',
        note: 'Kein Aufschlag',
      })
      .expect(409);
    expect(res.body.code).toBe('OVERRUN_NOT_DETECTED');
  });

  it('refuses a customer reaction that contradicts the decision, and accepts one that fits', async () => {
    const { orderId } = await createOrderWithLabor(2, 80);
    const versionId = await sentVersion(orderId);

    const mismatch = await decide(versionId, {
      ...validDecision,
      customer_reaction: 'DECLINED',
    }).expect(422);
    expect(mismatch.body.code).toBe('ESTIMATE_REACTION_MISMATCH');
    expect(
      await prisma.workshopEstimateApproval.count({
        where: { workshop_estimate_version_id: versionId },
      }),
    ).toBe(0);

    await decide(versionId, {
      ...validDecision,
      customer_reaction: 'AGREED',
    }).expect(201);
  });

  it('takes an explicit null reaction as no reaction', async () => {
    const { orderId } = await createOrderWithLabor(2, 80);
    const versionId = await sentVersion(orderId);

    await decide(versionId, {
      ...validDecision,
      customer_reaction: null,
    }).expect(201);
  });

  it('asks for a new notice once the total has moved after the customer was told, and records it', async () => {
    const { orderId } = await createOrderWithLabor(2, 80);
    const versionId = await sentVersion(orderId);
    await decide(versionId, validDecision).expect(201);
    const brake = await api()
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set(adminAuth())
      .send({ title: 'Bremsflüssigkeit' })
      .expect(201);
    await addLaborLine(orderId, brake.body.id as string, {
      itemNo: 'LAB-BRF',
      description: 'Bremsflüssigkeit wechseln',
      qty: 1,
      unitPrice: 45,
    });
    await api()
      .post(`/api/workshop/orders/${orderId}/overrun/notify`)
      .set(adminAuth())
      .send({
        channel: 'PHONE',
        amount_quoted_gross: '246.00',
        customer_reaction: 'AGREED',
        note: 'Zusatzarbeit zugestimmt',
      })
      .expect(201);

    // One more line moves the total past the notified amount, so the customer has to be told the new total.
    const filter = await api()
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set(adminAuth())
      .send({ title: 'Filter' })
      .expect(201);
    await addLaborLine(orderId, filter.body.id as string, {
      itemNo: 'LAB-FIL',
      description: 'Filter',
      qty: 1,
      unitPrice: 30,
    });
    const estimate = await api()
      .get(`/api/workshop/orders/${orderId}/estimates`)
      .set(adminAuth())
      .expect(200);
    expect(estimate.body.data[0].overrun_warning).toMatchObject({
      current_total_gross: '282.00',
      requires_customer_notice: true,
    });

    const renotice = await api()
      .post(`/api/workshop/orders/${orderId}/overrun/notify`)
      .set(adminAuth())
      .send({
        channel: 'EMAIL',
        amount_quoted_gross: '282.00',
        customer_reaction: 'QUESTIONED',
        note: 'Rückfrage zum Filter',
      })
      .expect(201);
    expect(renotice.body).toMatchObject({
      channel: 'EMAIL',
      amount_quoted_gross: '282.00',
    });

    const timeline = await api()
      .get(`/api/workshop/orders/${orderId}/communications`)
      .set(adminAuth())
      .expect(200);
    expect(
      timeline.body.data.filter(
        (entry: { kind: string }) => entry.kind === 'OVERRUN_NOTIFICATION',
      ),
    ).toEqual([expect.objectContaining({ channel: 'EMAIL' })]);
  });

  describe('deviation filter of the estimates list (AUT-1928)', () => {
    const deviatingIds = async (): Promise<string[]> => {
      const res = await api()
        .get('/api/workshop/estimates')
        .set(adminAuth())
        .query({ deviating: 'true' })
        .expect(200);
      return res.body.data.map((row: { version_id: string }) => row.version_id);
    };
    const addTaskLine = async (
      orderId: string,
      title: string,
      unitPrice: number,
    ) => {
      const task = await api()
        .post(`/api/workshop/orders/${orderId}/tasks`)
        .set(adminAuth())
        .send({ title })
        .expect(201);
      await addLaborLine(orderId, task.body.id as string, {
        itemNo: `LAB-${title}`,
        description: title,
        qty: 1,
        unitPrice,
      });
      return task.body.id as string;
    };

    it('lists an order that first got a cheap new line and later went over the threshold', async () => {
      const { orderId } = await createOrderWithLabor(2, 80);
      const versionId = await sentVersion(orderId);
      await decide(versionId, validDecision).expect(201);

      await addTaskLine(orderId, 'Kleinteil', 10);
      expect(await deviatingIds()).not.toContain(versionId);

      await addTaskLine(orderId, 'Bremse', 45);
      expect(await deviatingIds()).toContain(versionId);
    });

    it('lists the order again when the total moved after the customer was told', async () => {
      const { orderId } = await createOrderWithLabor(2, 80);
      const versionId = await sentVersion(orderId);
      await decide(versionId, validDecision).expect(201);
      await addTaskLine(orderId, 'Bremse', 45);
      await api()
        .post(`/api/workshop/orders/${orderId}/overrun/notify`)
        .set(adminAuth())
        .send({
          channel: 'PHONE',
          amount_quoted_gross: '246.00',
          customer_reaction: 'AGREED',
          note: 'Zusatzarbeit zugestimmt',
        })
        .expect(201);
      expect(await deviatingIds()).not.toContain(versionId);

      await addTaskLine(orderId, 'Filter', 30);
      expect(await deviatingIds()).toContain(versionId);
    });

    it('lists an order whose line was written by a path that does not run the overrun sync', async () => {
      const { orderId } = await createOrderWithLabor(2, 80);
      const versionId = await sentVersion(orderId);
      await decide(versionId, validDecision).expect(201);
      const task = await prisma.workshopTask.findFirstOrThrow({
        where: { workshop_order_id: orderId },
        select: { id: true },
      });
      await prisma.workshopTaskLineItem.create({
        data: {
          tenant_id: tenantId,
          workshop_task_id: task.id,
          type: 'LABOR',
          item_no: 'LAB-DIRECT',
          description: 'Direkt geschrieben',
          quantity: 1,
          unit_price: 100,
        },
      });

      expect(await deviatingIds()).toContain(versionId);
    });

    it('drops the order when the extra lines are removed again and the total is back under the threshold', async () => {
      const { orderId } = await createOrderWithLabor(2, 80);
      const versionId = await sentVersion(orderId);
      await decide(versionId, validDecision).expect(201);
      const taskId = await addTaskLine(orderId, 'Bremse', 45);
      expect(await deviatingIds()).toContain(versionId);

      await api()
        .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
        .set(adminAuth())
        .send({ expectedLineItemsVersion: 1, items: [] })
        .expect(200);
      expect(await deviatingIds()).not.toContain(versionId);
    });
  });

  it('records the overrun when the line is added, so the timeline shows it without anyone reading the estimate', async () => {
    const { orderId } = await createOrderWithLabor(2, 80);
    const versionId = await sentVersion(orderId);
    await decide(versionId, validDecision).expect(201);
    const brake = await api()
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set(adminAuth())
      .send({ title: 'Bremsflüssigkeit' })
      .expect(201);

    await addLaborLine(orderId, brake.body.id as string, {
      itemNo: 'LAB-BRF',
      description: 'Bremsflüssigkeit wechseln',
      qty: 1,
      unitPrice: 45,
    });

    expect(
      await prisma.workshopEstimateOverrun.count({
        where: { workshop_estimate_version_id: versionId },
      }),
    ).toBe(1);
    const timeline = await api()
      .get(`/api/workshop/orders/${orderId}/communications`)
      .set(adminAuth())
      .expect(200);
    expect(timeline.body.data).toContainEqual(
      expect.objectContaining({
        kind: 'OVERRUN_DETECTED',
        version: 1,
        channel: null,
      }),
    );
  });
});
