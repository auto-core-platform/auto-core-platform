import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { calendarYearInVienna } from '../src/workshop/workshop-estimate-number.helpers.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { cleanupTestUsers, seedTestTenantMember } from './tenant-test-utils.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import {
  createEstimateTestApp,
  createOrderWithTask,
  enableEstimateSend,
} from './support/estimate-test-app.js';
import {
  createE2eTenant,
  deleteDocumentBrandRows,
} from './helpers/e2e-suite.js';
import { sendWhileWorkHoldsTask } from './helpers/workshop-lock-order.js';
import { cleanupE2eTenantGraph, teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(120000);

/** The customer's yes on the phone, recorded from a mechanic finding in one server step (AUT-4737). */
describe('Finding approved on the phone (e2e, AUT-4737)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let adminToken: string;
  let techToken: string;
  let customerId: string;
  let restoreEstimateSend: () => void;
  const createdUserIds: string[] = [];

  const api = () => request(app.getHttpServer());
  const adminAuth = () => ({ Authorization: `Bearer ${adminToken}` });

  const PART = {
    type: 'PART',
    itemNo: 'BR-1',
    description: 'Bremsscheiben vorne',
    qty: 1,
    unitPrice: 100,
  };

  async function seedOrderWithFinding() {
    const { orderId, taskId } = await createOrderWithTask({
      app,
      prisma,
      headers: adminAuth(),
      tenantId,
      customerId,
    });
    await prisma.workshopTask.updateMany({
      where: { id: taskId },
      data: { status: 'WAITING_CUSTOMER' },
    });
    const task = await prisma.workshopTask.findFirstOrThrow({
      where: { id: taskId },
      select: {
        line_items_version: true,
        workshop_order: { select: { site_id: true } },
      },
    });
    const siteId = task.workshop_order.site_id;
    const proposal = await prisma.agentProposal.create({
      data: {
        tenant_id: tenantId,
        trace_id: randomUUID(),
        action_type: 'workshop_order.mechanic_finding',
        payload_json: {
          workshop_order_id: orderId,
          workshop_task_id: taskId,
          site_id: siteId,
          finding: { text: 'Bremsscheiben verschlissen', media: [] },
        },
        preview_json: { execution_context: { site_id: siteId } },
        tier: 'PROPOSE',
        status: 'PENDING',
      },
    });
    const url = `/api/workshop/orders/${orderId}/findings/${proposal.id}/phone-approval`;
    const lines = {
      line_items: [PART],
      line_items_version: task.line_items_version,
    };
    return { orderId, taskId, proposalId: proposal.id, url, lines };
  }

  function yes(
    finding: Awaited<ReturnType<typeof seedOrderWithFinding>>,
    overrides: Record<string, unknown> = {},
  ) {
    return api()
      .post(finding.url)
      .set(adminAuth())
      .send({
        ...finding.lines,
        expected_total_gross: '120.00',
        amount_gross: '120.00',
        customer_name: 'Erika Musterfrau',
        channel: 'PHONE',
        resume_task: true,
        ...overrides,
      });
  }

  async function setLines(
    finding: Awaited<ReturnType<typeof seedOrderWithFinding>>,
    expectedLineItemsVersion: number,
    items: Record<string, unknown>[],
  ) {
    await api()
      .patch(
        `/api/workshop/orders/${finding.orderId}/tasks/${finding.taskId}/line-items`,
      )
      .set(adminAuth())
      .send({ expectedLineItemsVersion, items })
      .expect(200);
  }

  async function withdraw(versionId: string) {
    const approval = await prisma.workshopEstimateApproval.findFirstOrThrow({
      where: { workshop_estimate_version_id: versionId },
    });
    await api()
      .post(`/api/workshop/estimates/${versionId}/revoke-decision`)
      .set(adminAuth())
      .send({ approval_id: approval.id, reason: 'Falsch erfasst' })
      .expect(201);
  }

  async function letPayerApprove(
    orderId: string,
    data: Record<string, unknown> = {},
  ) {
    const payer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        type: 'COMPANY',
        first_name: '',
        last_name: '',
        company_name: 'Flotten GmbH',
        address_street: 'Hauptplatz 1',
        address_zip: '8010',
        address_city: 'Graz',
        address_country: 'AT',
      },
    });
    await prisma.workshopOrder.updateMany({
      where: { id: orderId },
      data: { bill_to_customer_id: payer.id, approver_kind: 'PAYER', ...data },
    });
  }

  const countTasks = (orderId: string) =>
    prisma.workshopTask.count({ where: { workshop_order_id: orderId } });

  /** What a refused answer must leave behind: nothing. */
  async function expectUntouched(
    finding: Awaited<ReturnType<typeof seedOrderWithFinding>>,
  ) {
    const [proposal, lineCount, estimates, task] = await Promise.all([
      prisma.agentProposal.findFirstOrThrow({
        where: { id: finding.proposalId },
      }),
      prisma.workshopTaskLineItem.count({
        where: { workshop_task_id: finding.taskId },
      }),
      prisma.workshopEstimate.count({
        where: { workshop_order_id: finding.orderId },
      }),
      prisma.workshopTask.findFirstOrThrow({ where: { id: finding.taskId } }),
    ]);
    expect(proposal.status).toBe('PENDING');
    expect(lineCount).toBe(0);
    expect(estimates).toBe(0);
    expect(task.status).toBe('WAITING_CUSTOMER');
  }

  beforeAll(async () => {
    restoreEstimateSend = enableEstimateSend();
    app = await createEstimateTestApp('e2e-aut4737-archive');
    basePrisma = app.get<PrismaService>(PrismaService);
    ({
      tenantId,
      prisma,
      authToken: adminToken,
    } = await createE2eTenant(app, basePrisma, 'aut4737'));
    const techFirebaseUid = `aut4737-tech-${randomUUID()}`;
    const techEmail = `${techFirebaseUid}@example.com`;
    const tech = await basePrisma.user.create({
      data: { firebaseUid: techFirebaseUid, email: techEmail },
    });
    createdUserIds.push(tech.id);
    await seedTestTenantMember(basePrisma, {
      tenantId,
      userId: tech.id,
      role: 'TECH',
    });
    techToken = app.get(AuthService).createTestToken({
      sub: techFirebaseUid,
      email: techEmail,
      tenantId,
      role: 'TECH',
    });
    await seedReadySellerAndAccountingProfile(prisma, tenantId);
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Erika',
        last_name: 'Musterfrau',
        phone: '+43 660 1234567',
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
    await deleteDocumentBrandRows(basePrisma, prisma, tenantId);
    // An invoice would keep its order from being deleted.
    await prisma.invoiceItem.deleteMany();
    await prisma.invoice.deleteMany();
    await prisma.invoiceSequence.deleteMany();
    await cleanupE2eTenantGraph(basePrisma, tenantId);
    await cleanupTestUsers(basePrisma, createdUserIds);
    await teardownTestApp(app, prisma);
  });

  it('WHEN the dialog asks what a yes costs THEN it gets old, extra and new gross totals and nothing is saved', async () => {
    const finding = await seedOrderWithFinding();

    const res = await api()
      .post(`${finding.url}/preview`)
      .set(adminAuth())
      .send(finding.lines)
      .expect(201);

    expect(res.body).toMatchObject({
      current_total_gross: '0.00',
      extra_gross: '120.00',
      new_total_gross: '120.00',
      approver_name: 'Erika Musterfrau',
      approver_phone: '+43 660 1234567',
      approval_number_required: false,
      task_waiting: true,
    });
    await expectUntouched(finding);
  });

  it('WHEN the customer says yes THEN one call takes the finding over, approves an unsent version and resumes the task', async () => {
    const finding = await seedOrderWithFinding();
    const tasksBefore = await countTasks(finding.orderId);

    const res = await yes(finding, { note: 'bitte bis Freitag' }).expect(201);

    // The work is on the finding's own task, so no second one appears (AUT-4825).
    expect(await countTasks(finding.orderId)).toBe(tasksBefore);

    const version = await prisma.workshopEstimateVersion.findFirstOrThrow({
      where: { id: res.body.version_id },
    });
    expect(version.status).toBe('APPROVED');
    expect(version.sent_at).toBeNull();
    expect(version.sent_channel).toBeNull();
    expect(version.total_gross?.toFixed(2)).toBe('120.00');
    const detail = await api()
      .get(`/api/workshop/estimates/${res.body.version_id}`)
      .set(adminAuth())
      .expect(200);
    expect(detail.body.approval).toMatchObject({
      channel: 'PHONE',
      decision: 'APPROVED',
      amount_quoted_gross: '120.00',
      customer_name: 'Erika Musterfrau',
      without_send: true,
      note: 'bitte bis Freitag',
      recorded_by_user_id: expect.any(String),
    });
    const proposal = await prisma.agentProposal.findFirstOrThrow({
      where: { id: finding.proposalId },
    });
    expect(proposal.status).toBe('EXECUTED');
    const task = await prisma.workshopTask.findFirstOrThrow({
      where: { id: finding.taskId },
    });
    expect(task.status).toBe('PAUSED');
    const history = await api()
      .get(`/api/workshop/orders/${finding.orderId}/communications`)
      .set(adminAuth())
      .expect(200);
    expect(history.body.data).toContainEqual(
      expect.objectContaining({
        kind: 'ESTIMATE_APPROVAL',
        channel: 'PHONE',
        customer_name: 'Erika Musterfrau',
        without_send: true,
      }),
    );
  });

  it('WHEN the customer says yes while the order is worked on THEN the approval waits without holding the order', async () => {
    const finding = await seedOrderWithFinding();
    // Saved before: a line change of its own already locks the tasks first.
    await setLines(finding, finding.lines.line_items_version, [PART]);
    const tasksBefore = await countTasks(finding.orderId);

    const response = await sendWhileWorkHoldsTask(
      {
        prisma: basePrisma,
        tenantPrisma: prisma,
        tenantId,
        workshopOrderId: finding.orderId,
      },
      () =>
        yes(finding, { line_items: undefined, line_items_version: undefined }),
    );

    expect(response.status).toBe(201);
    expect(response.body.total_gross).toBe('120.00');
    expect(await countTasks(finding.orderId)).toBe(tasksBefore);
  });

  it('WHEN the customer says no THEN the finding stays on the order as declined and nothing is billed', async () => {
    const finding = await seedOrderWithFinding();

    await api()
      .post(`/api/agent-proposals/${finding.proposalId}/reject`)
      .set(adminAuth())
      .send({ reason: 'Telefonisch abgelehnt' })
      .expect(200);

    const listed = await api()
      .get(`/api/workshop/orders/${finding.orderId}/mechanic-findings`)
      .set(adminAuth())
      .expect(200);
    expect(listed.body.data).toContainEqual(
      expect.objectContaining({
        proposal_id: finding.proposalId,
        status: 'REJECTED',
      }),
    );
    expect(
      await prisma.workshopTaskLineItem.count({
        where: { workshop_task_id: finding.taskId },
      }),
    ).toBe(0);
  });

  it('WHEN the order already has an approved estimate THEN the yes approves a new version at the new total', async () => {
    const finding = await seedOrderWithFinding();
    const first = await yes(finding).expect(201);
    const task = await prisma.workshopTask.findFirstOrThrow({
      where: { id: finding.taskId },
      include: { line_items: true, workshop_order: true },
    });
    const second = await prisma.agentProposal.create({
      data: {
        tenant_id: tenantId,
        trace_id: randomUUID(),
        action_type: 'workshop_order.mechanic_finding',
        payload_json: {
          workshop_order_id: finding.orderId,
          workshop_task_id: finding.taskId,
          finding: { text: 'Beläge verschlissen', media: [] },
        },
        preview_json: {
          execution_context: { site_id: task.workshop_order.site_id },
        },
        tier: 'PROPOSE',
        status: 'PENDING',
      },
    });
    const [kept] = task.line_items;

    const res = await api()
      .post(
        `/api/workshop/orders/${finding.orderId}/findings/${second.id}/phone-approval`,
      )
      .set(adminAuth())
      .send({
        line_items_version: task.line_items_version,
        line_items: [
          { ...PART, id: kept.id },
          { ...PART, itemNo: 'BR-2', description: 'Beläge', unitPrice: 50 },
        ],
        expected_total_gross: '180.00',
        amount_gross: '180.00',
        customer_name: 'Erika Musterfrau',
        channel: 'PHONE',
      });
    expect(res.body).toMatchObject({ total_gross: '180.00' });

    const versions = await prisma.workshopEstimateVersion.findMany({
      where: { estimate: { workshop_order_id: finding.orderId } },
      orderBy: { version: 'asc' },
      select: { id: true, status: true },
    });
    expect(versions).toEqual([
      { id: first.body.version_id, status: 'APPROVED' },
      { id: res.body.version_id, status: 'APPROVED' },
    ]);
    const estimates = await api()
      .get(`/api/workshop/orders/${finding.orderId}/estimates`)
      .set(adminAuth())
      .expect(200);
    expect(estimates.body.data).toHaveLength(1);
    expect(estimates.body.data[0].overrun_warning).toBeNull();

    // The same read does report extra work nobody agreed to, so the check above can fail.
    const current = await prisma.workshopTask.findFirstOrThrow({
      where: { id: finding.taskId },
      include: { line_items: true },
    });
    await setLines(finding, current.line_items_version, [
      ...current.line_items.map((line, index) => ({
        ...PART,
        id: line.id,
        itemNo: `KEPT-${index}`,
      })),
      { ...PART, itemNo: 'BR-3', description: 'Sattel', unitPrice: 500 },
    ]);
    const overrun = await api()
      .get(`/api/workshop/orders/${finding.orderId}/estimates`)
      .set(adminAuth())
      .expect(200);
    expect(overrun.body.data[0].overrun_warning).not.toBeNull();
  });

  it('WHEN a line of the task changed since the dialog opened THEN nothing is saved and the new total can be read', async () => {
    const finding = await seedOrderWithFinding();
    await setLines(finding, finding.lines.line_items_version, [
      { ...PART, itemNo: 'BR-9', description: 'Sattel', unitPrice: 30 },
    ]);

    const refused = await yes(finding).expect(409);

    expect(refused.body.code).toBe('WORKSHOP_LINE_ITEMS_VERSION_CONFLICT');
    expect(
      await prisma.workshopEstimate.count({
        where: { workshop_order_id: finding.orderId },
      }),
    ).toBe(0);
    const line = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { workshop_task_id: finding.taskId },
    });
    const fresh = await api()
      .post(`${finding.url}/preview`)
      .set(adminAuth())
      .send({
        line_items_version: finding.lines.line_items_version + 1,
        line_items: [
          { ...PART, itemNo: 'BR-9', unitPrice: 30, id: line.id },
          PART,
        ],
      })
      .expect(201);
    expect(fresh.body.new_total_gross).toBe('156.00');
  });

  it('WHEN a phone approval is withdrawn THEN nothing counts as sent and a new draft replaces the version', async () => {
    const finding = await seedOrderWithFinding();
    const approved = await yes(finding).expect(201);

    await withdraw(approved.body.version_id as string);

    const versions = await prisma.workshopEstimateVersion.findMany({
      where: { estimate: { workshop_order_id: finding.orderId } },
      orderBy: { version: 'asc' },
      select: { status: true, sent_at: true, is_latest: true },
    });
    expect(versions).toEqual([
      { status: 'SUPERSEDED', sent_at: null, is_latest: false },
      { status: 'DRAFT', sent_at: null, is_latest: true },
    ]);
  });

  it('WHEN an order with a phone approval is invoiced THEN the never sent estimate is kept for the booking period', async () => {
    const finding = await seedOrderWithFinding();
    const approved = await yes(finding).expect(201);
    const version = () =>
      prisma.workshopEstimateVersion.findFirstOrThrow({
        where: { id: approved.body.version_id as string },
        select: { sent_at: true, valid_from: true, retain_until: true },
      });
    const before = await version();
    expect(before.sent_at).toBeNull();

    await api()
      .patch(`/api/workshop/orders/${finding.orderId}/tasks/${finding.taskId}`)
      .set(adminAuth())
      .send({ status: 'DONE' })
      .expect(200);
    const draft = await api()
      .post('/api/invoices/drafts')
      .set(adminAuth())
      .send({ workshopOrderId: finding.orderId })
      .expect(201);
    await api()
      .patch(`/api/invoices/${draft.body.id as string}/issue`)
      .set(adminAuth())
      .expect(200);

    // AT: seven years after the year of the document, instead of three.
    const after = await version();
    expect(after.retain_until!.getUTCFullYear()).toBe(
      calendarYearInVienna(before.valid_from!) + 7,
    );
  });

  it('WHEN a payer phone approval is withdrawn THEN the earlier payer approval and its limit return', async () => {
    const finding = await seedOrderWithFinding();
    // A day well before this run; a date column keeps no time of day.
    const earlierDay = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000);
    earlierDay.setUTCHours(0, 0, 0, 0);
    const earlier = {
      payer_approval_number: 'FG-1',
      payer_approval_name: 'Frau Alt',
      payer_approval_limit_cents: 5000,
      payer_approval_date: earlierDay,
      payer_approval_recorded_at: earlierDay,
    };
    await letPayerApprove(finding.orderId, earlier);
    const approved = await yes(finding, {
      approval_number: 'FG-2',
    }).expect(201);
    const raised = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: finding.orderId },
    });
    expect(raised.payer_approval_limit_cents).toBe(12000);

    await withdraw(approved.body.version_id as string);

    const restored = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: finding.orderId },
    });
    expect(restored).toMatchObject(earlier);
  });

  it('WHEN the total changed since the dialog opened THEN the answer is refused with the new total and nothing is saved', async () => {
    const finding = await seedOrderWithFinding();

    const res = await yes(finding, { expected_total_gross: '96.00' }).expect(
      409,
    );

    expect(res.body).toMatchObject({
      code: 'ESTIMATE_TOTAL_CHANGED',
      current_total_gross: '120.00',
    });
    await expectUntouched(finding);
  });

  it('WHEN the payer approves THEN the approval number is required and kept on the order', async () => {
    const finding = await seedOrderWithFinding();
    await letPayerApprove(finding.orderId);

    const refused = await yes(finding).expect(422);
    expect(refused.body.code).toBe('ESTIMATE_APPROVAL_NUMBER_REQUIRED');
    await expectUntouched(finding);

    await yes(finding, { approval_number: 'FG-4711' }).expect(201);
    const order = await prisma.workshopOrder.findFirstOrThrow({
      where: { id: finding.orderId },
    });
    expect(order.payer_approval_number).toBe('FG-4711');
  });

  it('WHEN a technician calls either endpoint THEN both are refused with 403', async () => {
    const finding = await seedOrderWithFinding();
    const tech = { Authorization: `Bearer ${techToken}` };

    await api()
      .post(`${finding.url}/preview`)
      .set(tech)
      .send(finding.lines)
      .expect(403);
    await api()
      .post(finding.url)
      .set(tech)
      .send({
        ...finding.lines,
        expected_total_gross: '120.00',
        amount_gross: '120.00',
        customer_name: 'Erika Musterfrau',
        channel: 'PHONE',
      })
      .expect(403);
    await expectUntouched(finding);
  });
});
