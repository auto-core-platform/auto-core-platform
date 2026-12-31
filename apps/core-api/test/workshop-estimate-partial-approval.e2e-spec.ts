import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { WorkshopEstimatePdfRenderer } from '../src/workshop/workshop-estimate-pdf.renderer.js';
import { createInMemoryPdfArchive } from './support/in-memory-pdf-archive.js';
import {
  cleanupTestUsers,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  seedTestTenantMember,
} from './tenant-test-utils.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import { sendWhileWorkHoldsTask } from './helpers/workshop-lock-order.js';
import { teardownTestApp } from './test-lifecycle.js';
import { ThrottlerStorageService } from './support/throttler.shim.js';

const SEND_FLAG = 'CUSTOMER_ESTIMATE_SEND_ENABLED';
const APPROVAL_BASE = 'https://portal.example.at';
const LINK_TOKEN = /\/approve\/([A-Za-z0-9_-]{43})/;

describe('Partial estimate approval (e2e, AUT-3886)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let adminToken: string;
  let customerId: string;
  let customerEmail: string;
  let siteId: string;
  let binId: string;
  const createdUserIds: string[] = [];
  let previousSendFlag: string | undefined;
  let previousApprovalBaseUrl: string | undefined;

  const api = () => request(app.getHttpServer());
  const adminAuth = () => ({ Authorization: `Bearer ${adminToken}` });

  beforeAll(async () => {
    previousSendFlag = process.env[SEND_FLAG];
    previousApprovalBaseUrl = process.env.ESTIMATE_APPROVAL_BASE_URL;
    process.env.ESTIMATE_APPROVAL_BASE_URL = APPROVAL_BASE;
    process.env[SEND_FLAG] = 'true';

    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideProvider(PdfStorage)
      .useValue(createInMemoryPdfArchive('e2e-public-approval-archive'))
      .overrideProvider(WorkshopEstimatePdfRenderer)
      .useValue({
        render: async () => Buffer.from('%PDF-1.4 public approval stub'),
      })
      .compile();

    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();

    basePrisma = app.get<PrismaService>(PrismaService);
    prisma = basePrisma;
    const testTenant = await createTestTenant(prisma);
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(prisma, tenantId);
    adminToken = createTestAuthToken(app.get(AuthService), testTenant);
    await seedReadySellerAndAccountingProfile(prisma, tenantId);

    customerEmail = `public-${Date.now()}@example.com`;
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        first_name: 'Anna',
        last_name: 'Beispiel',
        email: customerEmail,
        type: 'PRIVATE',
        address_street: 'Hauptstraße 2',
        address_zip: '8010',
        address_city: 'Graz',
        address_country: 'AT',
        contact_email_ok: true,
      },
    });
    customerId = customer.id;
    siteId = (
      await prisma.site.findFirstOrThrow({
        where: { tenant_id: tenantId },
        select: { id: true },
      })
    ).id;
    binId = (
      await prisma.storageLocation.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          code: `PART-BIN-${Date.now()}`,
          name: 'Bin',
          type: 'bin',
        },
      })
    ).id;
  });

  afterAll(async () => {
    if (previousSendFlag === undefined) {
      delete process.env[SEND_FLAG];
    } else {
      process.env[SEND_FLAG] = previousSendFlag;
    }
    if (previousApprovalBaseUrl === undefined) {
      delete process.env.ESTIMATE_APPROVAL_BASE_URL;
    } else {
      process.env.ESTIMATE_APPROVAL_BASE_URL = previousApprovalBaseUrl;
    }

    await prisma.workshopEstimateBrandAssetReference.deleteMany();
    // Evidence and estimate email rows reference the versions and orders (RESTRICT), so they go first.
    await prisma.workshopEstimateApproval.deleteMany();
    await prisma.notificationOutbox.deleteMany();
    await prisma.workshopEstimateApprovalToken.deleteMany();
    await prisma.workshopEstimateOverrun.deleteMany();
    await prisma.workshopEstimateVersion.deleteMany();
    await prisma.workshopEstimate.deleteMany();
    await prisma.workshopEstimateSequence.deleteMany();
    await prisma.tyreWheelReading.deleteMany();
    await prisma.tyreMeasurement.deleteMany();
    await prisma.workshopMedia.deleteMany();
    await prisma.workshopCheckIn.deleteMany();
    await prisma.employee.deleteMany();
    // Invoices and part reservations reference the order lines, so they go first.
    await prisma.invoiceItem.deleteMany();
    await prisma.invoice.deleteMany();
    await prisma.invoiceSequence.deleteMany();
    await prisma.partsReservation.deleteMany();
    await prisma.workshopTaskLineItem.deleteMany();
    await prisma.workshopSafetyDefect.deleteMany();
    await prisma.workshopTask.deleteMany();
    await prisma.workshopOrder.deleteMany();
    await prisma.vehicle.deleteMany();
    await prisma.customer.deleteMany();
    await cleanupTestUsers(basePrisma, createdUserIds);
    await teardownTestApp(app, prisma);
  });

  async function stockedPart(name: string) {
    const catalogItem = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `PART-${randomUUID()}`,
        name,
        cost_price: 5,
        retail_price: 20,
      },
    });
    await prisma.inventoryStock.create({
      data: {
        tenant_id: tenantId,
        catalog_item_id: catalogItem.id,
        site_id: siteId,
        location_id: binId,
        quantity_on_hand: 5,
      },
    });
    return catalogItem;
  }

  async function addTask(
    orderId: string,
    title: string,
    labor: number,
    part: number,
  ) {
    const item = await stockedPart(`${title} Teil`);
    const task = await api()
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set(adminAuth())
      .send({ title })
      .expect(201);
    const taskId = task.body.id as string;
    await api()
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
      .set(adminAuth())
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'LABOR',
            itemNo: 'LAB',
            description: `${title} Arbeit`,
            qty: 1,
            unitPrice: labor,
          },
          {
            type: 'PART',
            itemNo: item.sku,
            description: item.name,
            catalogItemId: item.id,
            qty: 1,
            unitPrice: part,
          },
        ],
      })
      .expect(200);
    return taskId;
  }

  /** "Bremsen" (net 133.40) and "Ölwechsel" (net 99.99), sent by email. */
  async function sentEstimate(options: { brakesMandatory?: boolean } = {}) {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2019,
        vin: `VIN-PART-${randomUUID()}`,
        customer_id: customerId,
      },
    });
    const order = await api()
      .post('/api/workshop/orders')
      .set(adminAuth())
      .send({
        customerId,
        vehicleId: vehicle.id,
        odometer: 120000,
        fuelLevel: 40,
      })
      .expect(201);
    const orderId = order.body.id as string;
    const brakesId = await addTask(orderId, 'Bremsen', 100.07, 33.33);
    const oilId = await addTask(orderId, 'Ölwechsel', 80, 19.99);
    if (options.brakesMandatory) {
      await api()
        .patch(`/api/workshop/orders/${orderId}/tasks/${brakesId}`)
        .set(adminAuth())
        .send({ isMandatory: true })
        .expect(200);
    }
    const created = await api()
      .post(`/api/workshop/orders/${orderId}/estimates`)
      .set(adminAuth())
      .expect(201);
    const versionId = created.body.versions[0].id as string;
    await api()
      .post(`/api/workshop/estimates/${versionId}/send`)
      .set(adminAuth())
      .send({ notifyCustomerByEmail: true })
      .expect(200);
    const row = await prisma.notificationOutbox.findFirstOrThrow({
      where: { source_entity_id: versionId },
      select: { body: true },
    });
    const rawToken = LINK_TOKEN.exec(row.body ?? '')?.[1] as string;
    return {
      orderId,
      vehicleId: vehicle.id,
      versionId,
      rawToken,
      brakesId,
      oilId,
    };
  }

  const publicUrl = (rawToken: string) =>
    `/api/public/estimate-approvals/${rawToken}`;

  const quote = (rawToken: string, keys: string[]) =>
    api()
      .post(`${publicUrl(rawToken)}/selection`)
      .send({ declined_task_keys: keys });

  const approve = (rawToken: string, keys: string[]) =>
    api().post(publicUrl(rawToken)).send({
      decision: 'APPROVE',
      typed_full_name: 'Anna Beispiel',
      legal_blocks_accepted: true,
      b2c_declaration_accepted: true,
      declined_task_keys: keys,
    });

  const linesOf = (taskId: string) =>
    prisma.workshopTaskLineItem.findMany({
      where: {
        workshop_task_id: taskId,
        OR: [
          { part_execution_status: null },
          { part_execution_status: { not: 'CANCELLED' } },
        ],
      },
    });

  it('WHEN the advisor marks nothing THEN every task is optional, and a mandatory one cannot be declined', async () => {
    const plain = await sentEstimate();
    const open = await api().get(publicUrl(plain.rawToken)).expect(200);
    expect(open.body.tasks).toEqual([
      { key: '1', title: 'Bremsen', mandatory: false },
      { key: '2', title: 'Ölwechsel', mandatory: false },
    ]);
    const empty = await quote(plain.rawToken, ['1', '2']).expect(422);
    expect(empty.body.code).toBe('ESTIMATE_SELECTION_EMPTY');
    const unknown = await quote(plain.rawToken, ['9']).expect(422);
    expect(unknown.body.code).toBe('ESTIMATE_SELECTION_INVALID');

    const marked = await sentEstimate({ brakesMandatory: true });
    const refused = await approve(marked.rawToken, ['1']).expect(422);
    expect(refused.body.code).toBe('ESTIMATE_TASK_MANDATORY');
    expect(await linesOf(marked.brakesId)).toHaveLength(2);
    await approve(marked.rawToken, ['2']).expect(200);
  });

  it('WHEN the customer declines a task THEN amounts are exact and order, pick list, invoice and vehicle agree', async () => {
    const sent = await sentEstimate();
    const priced = await quote(sent.rawToken, ['2']).expect(200);
    expect(priced.body.totals).toMatchObject({
      total_net: '133.40',
      total_tax: '26.68',
      total_gross: '160.08',
    });

    await approve(sent.rawToken, ['2']).expect(200);

    expect(await linesOf(sent.brakesId)).toHaveLength(2);
    expect(await linesOf(sent.oilId)).toHaveLength(0);
    const declined = await prisma.workshopTask.findFirstOrThrow({
      where: { id: sent.oilId },
    });
    expect(declined.customer_declined_at).not.toBeNull();
    const evidence = await prisma.workshopEstimateApproval.findFirstOrThrow({
      where: { workshop_estimate_version_id: sent.versionId },
    });
    expect(evidence.amount_quoted_gross?.toFixed(2)).toBe('160.08');
    // The confirmation mail names the approved part, not the sent total.
    const mail = await prisma.notificationOutbox.findFirstOrThrow({
      where: {
        source_entity_id: sent.versionId,
        event_type: 'CUSTOMER_ESTIMATE_APPROVAL_CONFIRMED',
      },
    });
    expect(JSON.stringify(mail)).toContain('160,08');
    expect(JSON.stringify(mail)).not.toContain('280,07');
    const reserved = await prisma.partsReservation.findMany({
      where: {
        workshop_task_line_item: { workshop_task_id: sent.oilId },
        status: { in: ['OPEN', 'ORDERED', 'STAGED'] },
      },
    });
    expect(reserved).toHaveLength(0);

    const pickList = await api()
      .get('/api/workshop/pick-list')
      .set(adminAuth())
      .expect(200);
    // A declined part with a reservation stays as a cancelled line of quantity 0: only the approved one is open.
    expect(
      (pickList.body.data as Array<{ id: string; progress: unknown }>).find(
        (row) => row.id === sent.orderId,
      )?.progress,
    ).toEqual({ open: 1, total: 1 });

    // The approved part is issued; the declined one is cancelled and blocks nothing.
    await prisma.workshopTaskLineItem.updateMany({
      where: { workshop_task_id: sent.brakesId, type: 'PART' },
      data: { part_execution_status: 'CONSUMED' },
    });
    await prisma.partsReservation.updateMany({
      where: { workshop_task_line_item: { workshop_task_id: sent.brakesId } },
      data: { status: 'FULFILLED', quantity_consumed: 1 },
    });
    await prisma.workshopOrder.update({
      where: { id: sent.orderId },
      data: { status: 'COMPLETED' },
    });
    const draft = await api()
      .post('/api/invoices/drafts')
      .set(adminAuth())
      .send({ workshopOrderId: sent.orderId })
      .expect(201);
    const items = await prisma.invoiceItem.findMany({
      where: { invoice_id: draft.body.id as string },
    });
    expect(items.map((item) => item.description).sort()).toEqual([
      'Bremsen Arbeit',
      'Bremsen Teil',
    ]);
    expect(draft.body).toMatchObject({ total_gross: '160.08' });

    const onVehicle = await api()
      .get(`/api/workshop/vehicles/${sent.vehicleId}/declined-work`)
      .set(adminAuth())
      .expect(200);
    expect(onVehicle.body).toEqual([
      expect.objectContaining({ title: 'Ölwechsel', gross: '119.99' }),
    ]);
    // The order is measured against the approved part, so the declined task causes no overrun.
    const estimates = await api()
      .get(`/api/workshop/orders/${sent.orderId}/estimates`)
      .set(adminAuth())
      .expect(200);
    expect(estimates.body.data[0].overrun_warning).toBeNull();
  });

  it('WHEN the advisor records the same choice on the phone THEN the quoted amount is that of the selection', async () => {
    const sent = await sentEstimate();
    const priced = await api()
      .post(`/api/workshop/estimates/${sent.versionId}/selection-quote`)
      .set(adminAuth())
      .send({ declined_task_keys: ['2'] })
      .expect(200);
    expect(priced.body).toEqual({
      total_net: '133.40',
      total_tax: '26.68',
      total_gross: '160.08',
    });
    const record = (amount: string) =>
      api()
        .post(`/api/workshop/estimates/${sent.versionId}/approve-advisor`)
        .set(adminAuth())
        .send({
          decision: 'APPROVED',
          channel: 'PHONE',
          amount_quoted_gross: amount,
          note: 'Telefonisch besprochen',
          declined_task_keys: ['2'],
        });

    const wrong = await record('280.07').expect(422);
    expect(wrong.body.code).toBe('ESTIMATE_AMOUNT_MISMATCH');
    const recorded = await record('160.08').expect(201);

    expect(recorded.body.approved_total_gross).toBe('160.08');
    expect(recorded.body.tasks).toEqual([
      { key: '1', title: 'Bremsen', mandatory: false, declined: false },
      { key: '2', title: 'Ölwechsel', mandatory: false, declined: true },
    ]);
    expect(await linesOf(sent.oilId)).toHaveLength(0);
  });

  it('WHEN the customer declines a task while the order is worked on THEN the answer waits without holding the order', async () => {
    const sent = await sentEstimate();

    const response = await sendWhileWorkHoldsTask(
      {
        prisma: basePrisma,
        tenantPrisma: prisma,
        tenantId,
        workshopOrderId: sent.orderId,
      },
      () => approve(sent.rawToken, ['2']),
    );

    expect(response.status).toBe(200);
    expect(await linesOf(sent.oilId)).toHaveLength(0);
  });

  it('WHEN a partly approved decision is withdrawn THEN it is refused and nothing changes', async () => {
    const sent = await sentEstimate();
    await approve(sent.rawToken, ['2']).expect(200);
    const approval = await prisma.workshopEstimateApproval.findFirstOrThrow({
      where: { workshop_estimate_version_id: sent.versionId },
    });

    const refused = await api()
      .post(`/api/workshop/estimates/${sent.versionId}/revoke-decision`)
      .set(adminAuth())
      .send({
        approval_id: approval.id,
        reason: 'Kunde hat es sich überlegt',
        revoked_by_customer: true,
      })
      .expect(409);

    expect(refused.body.code).toBe('ESTIMATE_DECISION_PARTIAL');
    const version = await prisma.workshopEstimateVersion.findFirstOrThrow({
      where: { id: sent.versionId },
    });
    expect(version.status).toBe('APPROVED');
  });

  it('WHEN work on a declined task has started THEN nothing changes', async () => {
    const sent = await sentEstimate();
    await prisma.workshopTask.update({
      where: { id: sent.oilId },
      data: { status: 'IN_PROGRESS' },
    });

    const refused = await approve(sent.rawToken, ['2']).expect(409);

    expect(refused.body.code).toBe('ESTIMATE_TASK_ALREADY_STARTED');
    expect(await linesOf(sent.oilId)).toHaveLength(2);
    const version = await prisma.workshopEstimateVersion.findFirstOrThrow({
      where: { id: sent.versionId },
    });
    expect(version.status).toBe('SENT');
    await approve(sent.rawToken, []).expect(200);
  });

  const orderOf = (orderId: string) =>
    prisma.workshopOrder.findFirstOrThrow({ where: { id: orderId } });

  const taskOf = (taskId: string) =>
    prisma.workshopTask.findFirstOrThrow({ where: { id: taskId } });

  const patchTask = (orderId: string, taskId: string, body: object) =>
    api()
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .set(adminAuth())
      .send(body)
      .expect(200);

  /** The advisor adds the labour of the declined oil change to the order again. */
  async function offerAgain(orderId: string, oilId: string) {
    const task = await taskOf(oilId);
    await api()
      .patch(`/api/workshop/orders/${orderId}/tasks/${oilId}/line-items`)
      .set(adminAuth())
      .send({
        expectedLineItemsVersion: task.line_items_version,
        items: [
          {
            type: 'LABOR',
            itemNo: 'LAB',
            description: 'Ölwechsel Arbeit',
            qty: 1,
            unitPrice: 80,
          },
        ],
      })
      .expect(200);
  }

  /** The declined oil change is offered again with a new price, sent and approved by phone. */
  async function offerAgainAndApprove(orderId: string, oilId: string) {
    await offerAgain(orderId, oilId);
    const created = await api()
      .post(`/api/workshop/orders/${orderId}/estimates/revisions`)
      .set(adminAuth())
      .expect(201);
    const versionId = created.body.id as string;
    await api()
      .post(`/api/workshop/estimates/${versionId}/send`)
      .set(adminAuth())
      .send({ notifyCustomerByEmail: true })
      .expect(200);
    await api()
      .post(`/api/workshop/estimates/${versionId}/approve-advisor`)
      .set(adminAuth())
      .send({
        decision: 'APPROVED',
        channel: 'PHONE',
        // Brakes 133.40 and the oil change's labour 80.00, plus 20 % VAT.
        amount_quoted_gross: '256.08',
        note: 'Doch gewünscht',
      })
      .expect(201);
  }

  it('WHEN declined work is offered again and the phone answer to a finding approves it THEN it is open work again', async () => {
    const sent = await sentEstimate();
    await approve(sent.rawToken, ['2']).expect(200);
    await offerAgain(sent.orderId, sent.oilId);
    const finding = await prisma.agentProposal.create({
      data: {
        tenant_id: tenantId,
        trace_id: randomUUID(),
        action_type: 'workshop_order.mechanic_finding',
        payload_json: {
          workshop_order_id: sent.orderId,
          workshop_task_id: sent.brakesId,
          site_id: siteId,
          finding: { text: 'Bremsscheiben verschlissen', media: [] },
        },
        preview_json: { execution_context: { site_id: siteId } },
        tier: 'PROPOSE',
        status: 'PENDING',
      },
    });

    await api()
      .post(
        `/api/workshop/orders/${sent.orderId}/findings/${finding.id}/phone-approval`,
      )
      .set(adminAuth())
      .send({
        expected_total_gross: '256.08',
        amount_gross: '256.08',
        customer_name: 'Anna Beispiel',
        channel: 'PHONE',
      })
      .expect(201);

    expect(await taskOf(sent.oilId)).toMatchObject({
      status: 'NOT_STARTED',
      customer_declined_at: null,
    });
    const onVehicle = await api()
      .get(`/api/workshop/vehicles/${sent.vehicleId}/declined-work`)
      .set(adminAuth())
      .expect(200);
    expect(onVehicle.body).toEqual([]);
  });

  it('WHEN work is declined before it starts and a task is edited THEN the order status stays', async () => {
    const sent = await sentEstimate();
    const before = (await orderOf(sent.orderId)).status;

    await approve(sent.rawToken, ['2']).expect(200);
    await patchTask(sent.orderId, sent.brakesId, { isMandatory: true });

    expect((await orderOf(sent.orderId)).status).toBe(before);
  });

  it('WHEN only declined work was open THEN the order completes and can be invoiced', async () => {
    const sent = await sentEstimate();
    await prisma.workshopTaskLineItem.updateMany({
      where: { workshop_task_id: sent.brakesId, type: 'PART' },
      data: { part_execution_status: 'CONSUMED' },
    });
    await prisma.partsReservation.updateMany({
      where: { workshop_task_line_item: { workshop_task_id: sent.brakesId } },
      data: { status: 'FULFILLED', quantity_consumed: 1 },
    });
    await patchTask(sent.orderId, sent.brakesId, {
      status: 'DONE',
      estimateOverrideReason: 'Telefonisch zugesagt',
    });
    expect((await orderOf(sent.orderId)).status).toBe('IN_PROGRESS');

    await approve(sent.rawToken, ['2']).expect(200);

    expect((await orderOf(sent.orderId)).status).toBe('COMPLETED');
    await api()
      .post('/api/invoices/drafts')
      .set(adminAuth())
      .send({ workshopOrderId: sent.orderId })
      .expect(201);
  });

  it('WHEN a safety defect is open and the last open task is declined THEN only an answer completes the order', async () => {
    const sent = await sentEstimate();
    await prisma.workshopSafetyDefect.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: sent.orderId,
        workshop_task_id: sent.brakesId,
        proposal_id: randomUUID(),
        finding_text: 'Bremsleitung undicht',
        reported_by_employee_id: randomUUID(),
      },
    });
    await prisma.workshopTaskLineItem.updateMany({
      where: { workshop_task_id: sent.brakesId, type: 'PART' },
      data: { part_execution_status: 'CONSUMED' },
    });
    await prisma.partsReservation.updateMany({
      where: { workshop_task_line_item: { workshop_task_id: sent.brakesId } },
      data: { status: 'FULFILLED', quantity_consumed: 1 },
    });
    await patchTask(sent.orderId, sent.brakesId, {
      status: 'DONE',
      estimateOverrideReason: 'Telefonisch zugesagt',
    });

    await approve(sent.rawToken, ['2']).expect(200);
    await patchTask(sent.orderId, sent.brakesId, { isMandatory: true });
    expect((await orderOf(sent.orderId)).status).toBe('IN_PROGRESS');

    const unanswered = await api()
      .patch(`/api/workshop/orders/${sent.orderId}/tasks/${sent.brakesId}`)
      .set(adminAuth())
      .send({ status: 'DONE' })
      .expect(409);
    expect(unanswered.body.code).toBe('WORKSHOP_SAFETY_DEFECT_ANSWER_REQUIRED');
    await patchTask(sent.orderId, sent.brakesId, {
      status: 'DONE',
      safetyDefectAnswer: {
        customerInformed: true,
        informedName: 'Anna Beispiel',
      },
    });
    expect((await orderOf(sent.orderId)).status).toBe('COMPLETED');
  });

  it('WHEN declined work is offered again and approved THEN it is open work again', async () => {
    const sent = await sentEstimate();
    await approve(sent.rawToken, ['2']).expect(200);

    await offerAgainAndApprove(sent.orderId, sent.oilId);

    expect(await taskOf(sent.oilId)).toMatchObject({
      status: 'NOT_STARTED',
      customer_declined_at: null,
    });
  });

  it('WHEN a TECH session or another tenant asks THEN the selection and the declined work are refused', async () => {
    const sent = await sentEstimate();
    const firebaseUid = `part-tech-${randomUUID()}`;
    const email = `${firebaseUid}@example.com`;
    const user = await basePrisma.user.create({
      data: { firebaseUid, email },
    });
    createdUserIds.push(user.id);
    await seedTestTenantMember(basePrisma, {
      tenantId,
      userId: user.id,
      role: 'TECH',
    });
    const tech = {
      Authorization: `Bearer ${app.get(AuthService).createTestToken({
        sub: firebaseUid,
        email,
        tenantId,
        role: 'TECH',
      })}`,
    };
    const quoteUrl = `/api/workshop/estimates/${sent.versionId}/selection-quote`;
    const workUrl = `/api/workshop/vehicles/${sent.vehicleId}/declined-work`;

    await api()
      .post(quoteUrl)
      .set(tech)
      .send({ declined_task_keys: [] })
      .expect(403);
    await api().get(workUrl).set(tech).expect(403);

    const other = await createTestTenant(basePrisma);
    const otherAuth = {
      Authorization: `Bearer ${createTestAuthToken(app.get(AuthService), other)}`,
    };
    await api()
      .post(quoteUrl)
      .set(otherAuth)
      .send({ declined_task_keys: [] })
      .expect(404);
    const foreign = await api().get(workUrl).set(otherAuth).expect(200);
    expect(foreign.body).toEqual([]);
  });
});
