import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { FakeWithdrawalTextSource } from '../src/workshop/distance-contract/distance-contract.spec.support.js';
import { WithdrawalTextSource } from '../src/workshop/distance-contract/withdrawal-text.source.js';
import { WorkshopEstimatePdfRenderer } from '../src/workshop/workshop-estimate-pdf.renderer.js';
import { createInMemoryPdfArchive } from './support/in-memory-pdf-archive.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import { cleanupE2eTenantGraph, teardownTestApp } from './test-lifecycle.js';
import { resetRateLimits } from './support/reset-rate-limits.js';

const SEND_FLAG = 'CUSTOMER_ESTIMATE_SEND_ENABLED';
const LINK_TOKEN = /\/approve\/([A-Za-z0-9_-]{43})/;
const PAST = new Date('2020-01-01T00:00:00.000Z');

describe('Distance contract and withdrawal (e2e, AUT-4239)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let adminToken: string;
  let otherAdminToken: string;
  let privateId: string;
  let companyId: string;
  let previousSendFlag: string | undefined;
  let previousApprovalBaseUrl: string | undefined;

  const api = () => request(app.getHttpServer());
  const auth = (token = adminToken) => ({ Authorization: `Bearer ${token}` });
  const publicUrl = (rawToken: string) =>
    `/api/public/estimate-approvals/${rawToken}`;
  const publicRead = (rawToken: string) => api().get(publicUrl(rawToken));
  const publicDecide = (rawToken: string, body: Record<string, unknown>) =>
    api().post(publicUrl(rawToken)).send(body);
  const withdrawalRead = (rawToken: string) =>
    api().get(`${publicUrl(rawToken)}/withdrawal`);
  const withdraw = (rawToken: string) =>
    api()
      .post(`${publicUrl(rawToken)}/withdrawal`)
      .send({});

  const APPROVE = {
    decision: 'APPROVE',
    typed_full_name: 'Anna Beispiel',
    legal_blocks_accepted: true,
    b2c_declaration_accepted: true,
  };

  async function setSellerCountry(country: 'AT' | 'DE') {
    await prisma.legalEntity.updateMany({
      where: { tenant_id: tenantId },
      data: { country_iso: country },
    });
  }

  async function buildApp(withFakeTexts: boolean): Promise<INestApplication> {
    const builder = Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(PdfStorage)
      .useValue(createInMemoryPdfArchive('e2e-distance-contract-archive'))
      .overrideProvider(WorkshopEstimatePdfRenderer)
      .useValue({
        render: async () => Buffer.from('%PDF-1.4 distance contract stub'),
      });
    if (withFakeTexts) {
      builder
        .overrideProvider(WithdrawalTextSource)
        .useValue(new FakeWithdrawalTextSource());
    }
    const moduleFixture: TestingModule = await builder.compile();
    const nest = moduleFixture.createNestApplication();
    nest.setGlobalPrefix('api');
    nest.useGlobalPipes(createGlobalValidationPipe());
    await nest.init();
    return nest;
  }

  async function createOrder(customerId: string) {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2019,
        vin: `VIN-DIST-${randomUUID()}`,
        customer_id: customerId,
      },
    });
    const order = await api()
      .post('/api/workshop/orders')
      .set(auth())
      .send({
        customerId,
        vehicleId: vehicle.id,
        odometer: 120000,
        fuelLevel: 40,
        notes: 'Ölwechsel',
      })
      .expect(201);
    const orderId = order.body.id as string;
    const task = await api()
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set(auth())
      .send({ title: 'Ölwechsel' })
      .expect(201);
    await api()
      .patch(
        `/api/workshop/orders/${orderId}/tasks/${task.body.id as string}/line-items`,
      )
      .set(auth())
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'LABOR',
            itemNo: 'LAB-OIL',
            description: 'Ölwechsel',
            qty: 2,
            unitPrice: 80,
          },
        ],
      })
      .expect(200);
    return orderId;
  }

  async function sendEstimate(
    customerId = privateId,
    intakeChannel: 'REMOTE_ONLY' | 'IN_PERSON' | undefined = 'REMOTE_ONLY',
  ) {
    const orderId = await createOrder(customerId);
    const created = await api()
      .post(`/api/workshop/orders/${orderId}/estimates`)
      .set(auth())
      .expect(201);
    const versionId = created.body.versions[0].id as string;
    await api()
      .post(`/api/workshop/estimates/${versionId}/send`)
      .set(auth())
      .send({
        notifyCustomerByEmail: true,
        ...(intakeChannel && { intakeChannel }),
      })
      .expect(200);
    const row = await prisma.notificationOutbox.findFirstOrThrow({
      where: { source_entity_id: versionId },
      select: { body: true },
    });
    const rawToken = LINK_TOKEN.exec(row.body ?? '')?.[1];
    if (!rawToken) {
      throw new Error('the queued email carries no approval link');
    }
    return { orderId, versionId, rawToken };
  }

  async function orderRemotely(extra: Record<string, unknown> = {}) {
    const sent = await sendEstimate();
    const view = await publicRead(sent.rawToken).expect(200);
    await publicDecide(sent.rawToken, {
      ...APPROVE,
      withdrawal_text_sha256: view.body.distance_contract.text_sha256,
      ...extra,
    }).expect(200);
    const contract = await prisma.workshopDistanceContract.findFirstOrThrow({
      where: { tenant_id: tenantId, workshop_order_id: sent.orderId },
    });
    return { ...sent, view: view.body, contract };
  }

  const mails = (orderId: string, eventType: string) =>
    prisma.notificationOutbox.findMany({
      where: {
        tenant_id: tenantId,
        workshop_order_id: orderId,
        event_type: eventType as never,
      },
    });

  async function expireLink(versionId: string) {
    await prisma.workshopEstimateVersion.update({
      where: { id: versionId },
      data: { valid_until: PAST },
    });
    await prisma.workshopEstimateApprovalToken.updateMany({
      where: { workshop_estimate_version_id: versionId },
      data: { expires_at: PAST },
    });
  }

  beforeAll(async () => {
    previousSendFlag = process.env[SEND_FLAG];
    previousApprovalBaseUrl = process.env.ESTIMATE_APPROVAL_BASE_URL;
    process.env.ESTIMATE_APPROVAL_BASE_URL = 'https://portal.example.at';
    process.env[SEND_FLAG] = 'true';

    app = await buildApp(true);
    basePrisma = app.get<PrismaService>(PrismaService);
    const testTenant = await createTestTenant(basePrisma);
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    adminToken = createTestAuthToken(app.get(AuthService), testTenant);
    const otherTenant = await createTestTenant(basePrisma);
    otherTenantId = otherTenant.tenantId;
    otherAdminToken = createTestAuthToken(app.get(AuthService), otherTenant);
    const { entity } = await seedReadySellerAndAccountingProfile(
      basePrisma,
      tenantId,
    );
    await prisma.legalEntity.update({
      where: { id: entity.id },
      data: { email: 'werkstatt@example.at' },
    });

    const person = {
      tenant_id: tenantId,
      address_street: 'Hauptstraße 2',
      address_zip: '8010',
      address_city: 'Graz',
      address_country: 'AT',
      contact_email_ok: true,
    };
    const privateCustomer = await prisma.customer.create({
      data: {
        ...person,
        type: 'PRIVATE',
        first_name: 'Anna',
        last_name: 'Beispiel',
        email: `distance-${randomUUID()}@example.com`,
      },
    });
    privateId = privateCustomer.id;
    const company = await prisma.customer.create({
      data: {
        ...person,
        type: 'COMPANY',
        company_name: 'Beispiel GmbH',
        first_name: 'Bert',
        last_name: 'Beispiel',
        email: `distance-company-${randomUUID()}@example.com`,
      },
    });
    companyId = company.id;
  });

  beforeEach(() => {
    resetRateLimits(app);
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
    // Rows that keep the tenant graph cleanup from deleting what they reference.
    await prisma.workshopDistanceContract.deleteMany();
    await prisma.domainEventConsumerDelivery.deleteMany();
    await cleanupE2eTenantGraph(basePrisma, tenantId);
    await cleanupE2eTenantGraph(basePrisma, otherTenantId);
    await teardownTestApp(app, basePrisma);
  });

  it('shows the terms of a private remote order on the read', async () => {
    const { rawToken } = await sendEstimate();

    const view = await publicRead(rawToken).expect(200);

    expect(view.body.online_order_available).toBe(true);
    expect(view.body.distance_contract.text_sha256).toMatch(/^[0-9a-f]{64}$/);
    expect(view.body.distance_contract.de.instruction[0]).toContain(
      'FAKE instruction paragraph',
    );
    expect(view.body.distance_contract.de.instruction[0]).toContain(
      'werkstatt@example.at',
    );
  });

  it('orders without the early start, stores the evidence and mails the texts once', async () => {
    const { orderId, view, contract } = await orderRemotely();

    expect(contract).toMatchObject({
      country_iso: 'AT',
      text_version: 'fake-v1',
      text_sha256: view.distance_contract.text_sha256,
      early_start_requested: false,
      withdrawn_at: null,
    });
    expect(contract.texts).toMatchObject({ de: view.distance_contract.de });
    expect(contract.withdrawal_ends_at.getTime()).toBeGreaterThan(
      contract.concluded_at.getTime() + 13 * 86_400_000,
    );
    const sent = await mails(orderId, 'CUSTOMER_ESTIMATE_APPROVAL_CONFIRMED');
    expect(sent).toHaveLength(1);
    for (const paragraph of [
      ...view.distance_contract.de.information,
      ...view.distance_contract.de.instruction,
      ...view.distance_contract.de.modelForm,
    ] as string[]) {
      expect(sent[0].body).toContain(paragraph);
    }
    expect(sent[0].body).not.toContain(
      view.distance_contract.de.earlyStartConsent,
    );
    const slots = await api()
      .get('/api/workshop/planner/slots')
      .query({ durationMinutes: 60, orderId })
      .set(auth())
      .expect(200);
    expect(slots.body.earliestStartDate).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it('orders with the early start and repeats the request in the mail', async () => {
    const { orderId, view, contract } = await orderRemotely({
      early_start_requested: true,
    });

    expect(contract.early_start_requested).toBe(true);
    const [mail] = await mails(orderId, 'CUSTOMER_ESTIMATE_APPROVAL_CONFIRMED');
    expect(mail.body).toContain(view.distance_contract.de.earlyStartConsent);
    const slots = await api()
      .get('/api/workshop/planner/slots')
      .query({ durationMinutes: 60, orderId })
      .set(auth())
      .expect(200);
    expect(slots.body).not.toHaveProperty('earliestStartDate');
  });

  it('answers 409 for another text checksum and records nothing', async () => {
    const { orderId, versionId, rawToken } = await sendEstimate();

    for (const withdrawal_text_sha256 of ['0'.repeat(64), undefined]) {
      const refused = await publicDecide(rawToken, {
        ...APPROVE,
        withdrawal_text_sha256,
      }).expect(409);
      expect(refused.body.code).toBe('ESTIMATE_WITHDRAWAL_TEXT_CHANGED');
    }

    const version = await prisma.workshopEstimateVersion.findFirstOrThrow({
      where: { id: versionId },
      select: { status: true },
    });
    expect(version.status).toBe('SENT');
    expect(
      await prisma.workshopDistanceContract.count({
        where: { tenant_id: tenantId, workshop_order_id: orderId },
      }),
    ).toBe(0);
  });

  it('withdraws without login after the link expired: receipt mail, task, staff field and history', async () => {
    const { orderId, versionId, rawToken } = await orderRemotely();
    await expireLink(versionId);

    const before = await withdrawalRead(rawToken).expect(200);
    expect(before.body.withdrawal).toMatchObject({
      open: true,
      withdrawn_at: null,
    });
    expect(before.headers['cache-control']).toBe('no-store');
    const done = await withdraw(rawToken).expect(200);

    expect(done.body.withdrawal).toMatchObject({
      open: false,
      receipt_email: true,
    });
    const receivedAt = done.body.withdrawal.withdrawn_at as string;
    expect(receivedAt).toEqual(expect.any(String));
    const receipts = await mails(orderId, 'CUSTOMER_WITHDRAWAL_RECEIPT');
    expect(receipts).toHaveLength(1);
    expect(receipts[0].body).toContain(done.body.withdrawal.order_number);
    const tasks = await prisma.staffTask.findMany({
      where: { tenant_id: tenantId, workshop_order_id: orderId },
    });
    expect(tasks).toHaveLength(1);
    expect(tasks[0].text).toContain(done.body.withdrawal.order_number);

    const staff = await api()
      .get(`/api/workshop/orders/${orderId}/estimates`)
      .set(auth())
      .expect(200);
    expect(staff.body.data[0].versions[0].distance_contract).toMatchObject({
      early_start_requested: false,
      withdrawn_at: receivedAt,
    });
    const history = await api()
      .get(`/api/workshop/orders/${orderId}/communications`)
      .set(auth())
      .expect(200);
    expect(JSON.stringify(history.body)).toContain('ESTIMATE_WITHDRAWN');

    const again = await withdraw(rawToken).expect(200);
    expect(again.body.withdrawal.withdrawn_at).toBe(receivedAt);
    expect(await mails(orderId, 'CUSTOMER_WITHDRAWAL_RECEIPT')).toHaveLength(1);
    expect(
      await prisma.staffTask.count({
        where: { tenant_id: tenantId, workshop_order_id: orderId },
      }),
    ).toBe(1);
  });

  it('answers 410 once the period is over and 404 for an unknown link', async () => {
    const { rawToken, orderId } = await sendEstimate();
    const view = await publicRead(rawToken).expect(200);
    await publicDecide(rawToken, {
      ...APPROVE,
      withdrawal_text_sha256: view.body.distance_contract.text_sha256,
    }).expect(200);
    jest.useFakeTimers({
      now: new Date(Date.now() + 30 * 86_400_000),
      advanceTimers: true,
    });
    try {
      const late = await withdraw(rawToken).expect(410);
      expect(late.body.code).toBe('ESTIMATE_WITHDRAWAL_PERIOD_ENDED');
    } finally {
      jest.useRealTimers();
    }
    expect(await mails(orderId, 'CUSTOMER_WITHDRAWAL_RECEIPT')).toHaveLength(0);
    const unknown = await withdraw('B'.repeat(43)).expect(404);
    expect(unknown.body.code).toBe('ESTIMATE_APPROVAL_NOT_FOUND');
  });

  it.each([
    ['a company', () => companyId, 'REMOTE_ONLY'],
    ['a private customer in the shop', () => privateId, 'IN_PERSON'],
  ] as const)(
    'shows %s nothing of it and records no contract',
    async (_name, customer, intakeChannel) => {
      const { rawToken, orderId } = await sendEstimate(
        customer(),
        intakeChannel,
      );

      const view = await publicRead(rawToken).expect(200);
      expect(view.body.online_order_available).toBe(true);
      expect(view.body.distance_contract).toBeNull();
      await publicDecide(rawToken, APPROVE).expect(200);

      const after = await withdrawalRead(rawToken).expect(200);
      expect(after.body).toEqual({ withdrawal: null });
      const refused = await withdraw(rawToken).expect(404);
      expect(refused.body.code).toBe('ESTIMATE_WITHDRAWAL_NOT_AVAILABLE');
      expect(
        await prisma.workshopDistanceContract.count({
          where: { tenant_id: tenantId, workshop_order_id: orderId },
        }),
      ).toBe(0);
      const [mail] = await mails(
        orderId,
        'CUSTOMER_ESTIMATE_APPROVAL_CONFIRMED',
      );
      expect(mail.body).not.toContain('FAKE');
    },
  );

  it('hides the order from another tenant and the link of a deactivated tenant', async () => {
    const { orderId, rawToken } = await orderRemotely();

    await api()
      .get(`/api/workshop/orders/${orderId}/estimates`)
      .set(auth(otherAdminToken))
      .expect(404);
    await basePrisma.tenant.update({
      where: { id: tenantId },
      data: { is_active: false },
    });
    try {
      await withdrawalRead(rawToken).expect(404);
      await withdraw(rawToken).expect(404);
    } finally {
      await basePrisma.tenant.update({
        where: { id: tenantId },
        data: { is_active: true },
      });
    }
  });

  it('lets the database refuse a change of the evidence or of a recorded withdrawal', async () => {
    const { rawToken, contract } = await orderRemotely();
    const change = (data: Record<string, unknown>) =>
      prisma.workshopDistanceContract.update({
        where: { id: contract.id },
        data,
      });

    await expect(change({ text_sha256: 'changed' })).rejects.toThrow(
      /never changes/,
    );
    await expect(change({ early_start_requested: true })).rejects.toThrow(
      /never changes/,
    );
    await withdraw(rawToken).expect(200);
    await expect(change({ withdrawn_at: PAST })).rejects.toThrow(
      /recorded once/,
    );
    await expect(change({ withdrawn_at: null })).rejects.toThrow(
      /recorded once/,
    );
  });

  it('includes the contract in the Art. 15 export', async () => {
    const { contract } = await orderRemotely();

    const exported = await api()
      .get(`/api/customers/${privateId}/art15-export`)
      .set(auth())
      .expect(200);

    const json = JSON.stringify(exported.body);
    expect(json).toContain('FAKE instruction paragraph');
    expect(json).toContain(contract.concluded_at.toISOString());
  });

  it.each(['AT', 'DE'] as const)(
    'shows and records nothing for %s while the country is switched off',
    async (country) => {
      delete process.env.DISTANCE_CONTRACT_COUNTRIES;
      await setSellerCountry(country);
      const { orderId, rawToken } = await sendEstimate();
      const withFake = app;
      const production = await buildApp(false);
      app = production;
      try {
        const view = await publicRead(rawToken).expect(200);
        expect(view.body.online_order_available).toBe(false);
        expect(view.body.distance_contract).toBeNull();
        expect(view.body.has_distance_contract).toBe(false);
        const refused = await publicDecide(rawToken, APPROVE).expect(409);
        expect(refused.body.code).toBe('ESTIMATE_ORDER_REMOTE_ONLY');
        const status = await api()
          .get(`/api/public/estimate-approvals/${rawToken}/withdrawal`)
          .expect(200);
        expect(status.body).toEqual({ withdrawal: null });
        await api()
          .post(`/api/public/estimate-approvals/${rawToken}/withdrawal`)
          .expect(404);
        await expect(
          prisma.workshopDistanceContract.count({
            where: { tenant_id: tenantId, workshop_order_id: orderId },
          }),
        ).resolves.toBe(0);
      } finally {
        app = withFake;
        await production.close();
        await setSellerCountry('AT');
      }
    },
  );
});
