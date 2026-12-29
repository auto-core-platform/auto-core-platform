import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
import { AuthService } from '../src/auth/auth.service.js';
import { MechanicMediaStorage } from '../src/mechanic/mechanic-media.storage.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { WorkshopEstimatePdfRenderer } from '../src/workshop/workshop-estimate-pdf.renderer.js';
import { createInMemoryPdfArchive } from './support/in-memory-pdf-archive.js';
import {
  cleanupTestUsers,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import { ThrottlerStorageService } from './support/throttler.shim.js';
import { DOMAIN_EVENT_TYPES } from '../src/domain-event-store/domain-event.constants.js';
import { WORKSHOP_ESTIMATE_DECIDED_INTERNAL_NOTICE_CONSUMER } from '../src/domain-event-consumer/domain-event-consumer.constants.js';
import { WorkshopEstimateDecidedConsumerService } from '../src/workshop/workshop-estimate-decided-consumer.service.js';
import { orderTyreMediaStorageKeyPrefix } from '../src/tyre-measurement/tyre-measurement-media-scope.js';
import { assertDomainEventHasNoToken } from './domain-event-assertions.js';

const SEND_FLAG = 'CUSTOMER_ESTIMATE_SEND_ENABLED';
const APPROVAL_BASE = 'https://portal.example.at';
const LINK_TOKEN = /\/approve\/([A-Za-z0-9_-]{43})/;

describe('Public estimate approval (e2e, ADR-0025 §7)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let adminToken: string;
  let customerId: string;
  let customerEmail: string;
  const createdUserIds: string[] = [];
  let previousSendFlag: string | undefined;
  let previousApprovalBaseUrl: string | undefined;

  const api = () => request(app.getHttpServer());
  const adminAuth = () => ({ Authorization: `Bearer ${adminToken}` });

  async function createOrderWithLabor(qty = 2, unitPrice = 80) {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2019,
        vin: `VIN-PUB-${randomUUID()}`,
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
        notes: 'Ölwechsel',
      })
      .expect(201);
    const orderId = order.body.id as string;
    const task = await api()
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set(adminAuth())
      .send({ title: 'Ölwechsel' })
      .expect(201);
    await api()
      .patch(
        `/api/workshop/orders/${orderId}/tasks/${task.body.id as string}/line-items`,
      )
      .set(adminAuth())
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'LABOR',
            itemNo: 'LAB-OIL',
            description: 'Ölwechsel',
            qty,
            unitPrice,
          },
        ],
      })
      .expect(200);
    return orderId;
  }

  async function sendWithEmail(versionId: string, intakeChannel?: string) {
    await api()
      .post(`/api/workshop/estimates/${versionId}/send`)
      .set(adminAuth())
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
    return rawToken;
  }

  async function estimateSentByEmail(qty = 2, unitPrice = 80) {
    const orderId = await createOrderWithLabor(qty, unitPrice);
    const created = await api()
      .post(`/api/workshop/orders/${orderId}/estimates`)
      .set(adminAuth())
      .expect(201);
    const versionId = created.body.versions[0].id as string;
    const rawToken = await sendWithEmail(versionId);
    return { orderId, versionId, rawToken };
  }

  function publicRead(rawToken: string) {
    return api().get(`/api/public/estimate-approvals/${rawToken}`);
  }

  function publicDecide(rawToken: string, body: Record<string, unknown>) {
    return api().post(`/api/public/estimate-approvals/${rawToken}`).send(body);
  }

  const APPROVE = {
    decision: 'APPROVE',
    typed_full_name: 'Anna Beispiel',
    legal_blocks_accepted: true,
    b2c_declaration_accepted: true,
  };

  const generateSignedReadUrlMock = jest.fn(
    async (_bucket: string, key: string, _mime: string, ttl: number) =>
      `https://storage.example.test/signed/${encodeURIComponent(key)}?ttl=${ttl}`,
  );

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
      .overrideProvider(MechanicMediaStorage)
      .useValue({
        generateSignedReadUrl: generateSignedReadUrlMock,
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
    await prisma.workshopEstimateVersion.deleteMany();
    await prisma.workshopEstimate.deleteMany();
    await prisma.workshopEstimateSequence.deleteMany();
    await prisma.tyreWheelReading.deleteMany();
    await prisma.tyreMeasurement.deleteMany();
    await prisma.workshopMedia.deleteMany();
    await prisma.workshopCheckIn.deleteMany();
    await prisma.employee.deleteMany();
    await prisma.workshopTaskLineItem.deleteMany();
    await prisma.workshopTask.deleteMany();
    await prisma.workshopOrder.deleteMany();
    await prisma.vehicle.deleteMany();
    await prisma.customer.deleteMany();
    await cleanupTestUsers(basePrisma, createdUserIds);
    await teardownTestApp(app, prisma);
  });

  it('shows a decidable estimate without any session, with no-store and noindex headers, and consumes nothing', async () => {
    const { versionId, rawToken } = await estimateSentByEmail();

    const first = await publicRead(rawToken).expect(200);
    const second = await publicRead(rawToken).expect(200);

    expect(first.body.document.estimate_number).toMatch(/^KV-/);
    expect(first.body.legal.paragraphs.length).toBeGreaterThan(0);
    expect(second.body.document.estimate_number).toBe(
      first.body.document.estimate_number,
    );
    expect(JSON.stringify(first.body)).not.toContain(customerEmail);
    expect(first.headers['cache-control']).toBe('no-store');
    expect(first.headers['referrer-policy']).toBe('no-referrer');
    expect(first.headers['x-robots-tag']).toBe('noindex, nofollow');

    const token = await prisma.workshopEstimateApprovalToken.findFirstOrThrow({
      where: { workshop_estimate_version_id: versionId },
    });
    expect(token.consumed_at).toBeNull();
  });

  it('answers a malformed trace id with 400 and still sends the headers, because the headers middleware runs first', async () => {
    const { rawToken } = await estimateSentByEmail();

    const response = await publicRead(rawToken)
      .set('X-Trace-Id', 'not-a-uuid')
      .expect(400);

    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-robots-tag']).toBe('noindex, nofollow');
  });

  it('answers not found for an unknown or malformed link, with the same headers', async () => {
    const unknown = await publicRead('B'.repeat(43)).expect(404);
    const malformed = await publicRead('short').expect(404);

    expect(unknown.body.code).toBe('ESTIMATE_APPROVAL_NOT_FOUND');
    expect(malformed.body.code).toBe('ESTIMATE_APPROVAL_NOT_FOUND');
    expect(unknown.headers['x-robots-tag']).toBe('noindex, nofollow');
  });

  it('refuses an approval without its confirmations and consumes nothing', async () => {
    const { versionId, rawToken } = await estimateSentByEmail();

    const refused = await publicDecide(rawToken, {
      ...APPROVE,
      legal_blocks_accepted: false,
    }).expect(422);

    expect(refused.body.code).toBe('ESTIMATE_APPROVAL_CONFIRMATION_INCOMPLETE');
    const version = await prisma.workshopEstimateVersion.findFirstOrThrow({
      where: { id: versionId },
      select: { status: true },
    });
    expect(version.status).toBe('SENT');
    expect(
      await prisma.workshopEstimateApproval.count({
        where: { workshop_estimate_version_id: versionId },
      }),
    ).toBe(0);
  });

  it('approves once: records the evidence, moves the version, keeps the link readable and refuses a second decision', async () => {
    const { orderId, versionId, rawToken } = await estimateSentByEmail();

    const decided = await publicDecide(rawToken, APPROVE).expect(200);

    expect(decided.body.decision).toBe('APPROVED');
    expect(typeof decided.body.decided_at).toBe('string');

    const version = await prisma.workshopEstimateVersion.findFirstOrThrow({
      where: { id: versionId },
      select: { status: true, snapshot_sha256: true },
    });
    expect(version.status).toBe('APPROVED');

    const evidence = await prisma.workshopEstimateApproval.findFirstOrThrow({
      where: { workshop_estimate_version_id: versionId },
    });
    expect(evidence).toMatchObject({
      channel: 'LINK',
      decision: 'APPROVED',
      content_sha256: version.snapshot_sha256,
      recipient_email: customerEmail,
      typed_full_name: 'Anna Beispiel',
      legal_blocks_accepted: true,
      b2c_declaration_accepted: true,
    });
    expect(evidence.approval_token_id).not.toBeNull();

    const token = await prisma.workshopEstimateApprovalToken.findFirstOrThrow({
      where: { workshop_estimate_version_id: versionId },
    });
    expect(token.consumed_at).not.toBeNull();
    expect(token.token_sha256).not.toContain(rawToken);

    const domainEvent = await prisma.domainEvent.findFirstOrThrow({
      where: {
        tenant_id: tenantId,
        event_type: DOMAIN_EVENT_TYPES.workshopEstimateDecidedV1,
      },
    });
    expect(domainEvent.payload).toMatchObject({
      estimate_version_id: versionId,
      decision: 'APPROVED',
    });
    assertDomainEventHasNoToken(domainEvent, rawToken);

    const reread = await publicRead(rawToken).expect(200);
    expect(reread.body.decision).toMatchObject({ decision: 'APPROVED' });
    expect(reread.body.decision.decided_at).toBe(decided.body.decided_at);
    expect(reread.body.lines).toEqual(expect.any(Array));
    expect(reread.body.totals.total_gross).toEqual(expect.any(String));
    const again = await publicDecide(rawToken, APPROVE).expect(410);
    expect(again.body.code).toBe('ESTIMATE_APPROVAL_UNAVAILABLE');
    expect(
      await prisma.workshopEstimateApproval.count({
        where: { workshop_estimate_version_id: versionId },
      }),
    ).toBe(1);

    const notices = await prisma.notificationOutbox.findMany({
      where: {
        tenant_id: tenantId,
        event_type: 'CUSTOMER_ESTIMATE_DECIDED',
        source_entity_id: versionId,
      },
    });
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({
      channel: 'IN_APP',
      status: 'ACCEPTED',
    });
    expect(notices[0].idempotency_key).toContain(domainEvent.id);
    expect(notices[0].payload).toMatchObject({
      decision: 'APPROVED',
      estimate_version_id: versionId,
      needs_human_review: false,
    });

    const consumer = app.get(WorkshopEstimateDecidedConsumerService);
    await consumer.processTenantBatch(tenantId);
    expect(
      await prisma.notificationOutbox.count({
        where: {
          tenant_id: tenantId,
          event_type: 'CUSTOMER_ESTIMATE_DECIDED',
          source_entity_id: versionId,
        },
      }),
    ).toBe(1);

    await prisma.domainEventConsumerDelivery.deleteMany({
      where: {
        tenant_id: tenantId,
        consumer_key: WORKSHOP_ESTIMATE_DECIDED_INTERNAL_NOTICE_CONSUMER,
        domain_event_id: domainEvent.id,
      },
    });
    await prisma.domainEventConsumerProgress.updateMany({
      where: {
        tenant_id: tenantId,
        consumer_key: WORKSHOP_ESTIMATE_DECIDED_INTERNAL_NOTICE_CONSUMER,
      },
      data: { cursor_sequence: BigInt(0), cursor_event_id: null },
    });
    await consumer.processTenantBatch(tenantId);
    expect(
      await prisma.notificationOutbox.count({
        where: {
          tenant_id: tenantId,
          event_type: 'CUSTOMER_ESTIMATE_DECIDED',
          source_entity_id: versionId,
        },
      }),
    ).toBe(1);

    const triage = await api()
      .get('/api/agent-supervision/triage')
      .set(adminAuth())
      .expect(200);
    expect(triage.body.data).toContainEqual(
      expect.objectContaining({
        kind: 'CUSTOMER_DECISION',
        entity_id: notices[0].id,
        reason: 'CUSTOMER_ESTIMATE_APPROVED',
      }),
    );

    await prisma.workshopOrder.update({
      where: { id: orderId },
      data: { status: 'INVOICED' },
    });
    const triageAfterInvoice = await api()
      .get('/api/agent-supervision/triage')
      .set(adminAuth())
      .expect(200);
    expect(triageAfterInvoice.body.data).not.toContainEqual(
      expect.objectContaining({
        kind: 'CUSTOMER_DECISION',
        entity_id: notices[0].id,
      }),
    );

    // AUT-2796: marking the hint as seen hides it over HTTP.
    await prisma.workshopOrder.update({
      where: { id: orderId },
      data: { status: 'INTAKE' },
    });
    await api()
      .post('/api/agent-supervision/triage/seen')
      .set(adminAuth())
      .send({ kind: 'CUSTOMER_DECISION', entity_id: notices[0].id })
      .expect(204);
    const triageAfterSeen = await api()
      .get('/api/agent-supervision/triage')
      .set(adminAuth())
      .expect(200);
    expect(triageAfterSeen.body.data).not.toContainEqual(
      expect.objectContaining({ entity_id: notices[0].id }),
    );
  });

  it('WHEN an English customer accepts THEN the evidence names the shown language and both checksums', async () => {
    // These decisions must not use up the per-IP budget of the later tests.
    app.get(ThrottlerStorageService).reset();
    await prisma.customer.update({
      where: { id: customerId },
      data: { preferred_language: 'en' },
    });
    const { versionId, rawToken } = await estimateSentByEmail();

    const view = await publicRead(rawToken).expect(200);
    expect(view.body.document.language).toBe('en');
    expect(view.body.legal_en.paragraphs.join(' ')).toContain(
      'will not be to your disadvantage as a consumer',
    );
    expect(view.body.legal.text_version).toBe('kv-legal-de-v2');

    await publicDecide(rawToken, { ...APPROVE, legal_language: 'en' }).expect(
      200,
    );

    const evidence = await prisma.workshopEstimateApproval.findFirstOrThrow({
      where: { tenant_id: tenantId, workshop_estimate_version_id: versionId },
    });
    expect(evidence).toMatchObject({
      legal_language: 'en',
      legal_text_version: 'kv-legal-de-v2',
      legal_text_sha256: view.body.legal.text_sha256,
      legal_translation_version: 'kv-legal-en-v2',
      legal_translation_sha256: view.body.legal_en.text_sha256,
    });
  });

  it('refuses an unknown legal language and consumes nothing', async () => {
    // These decisions must not use up the per-IP budget of the later tests.
    app.get(ThrottlerStorageService).reset();
    const { rawToken } = await estimateSentByEmail();

    await publicDecide(rawToken, { ...APPROVE, legal_language: 'it' }).expect(
      400,
    );
    await publicDecide(rawToken, APPROVE).expect(200);
  });

  it('declines without confirmations and records the decision', async () => {
    app.get(ThrottlerStorageService).reset();
    const { versionId, rawToken } = await estimateSentByEmail();

    const declined = await publicDecide(rawToken, {
      decision: 'DECLINE',
      legal_blocks_accepted: false,
      b2c_declaration_accepted: false,
    }).expect(200);

    expect(declined.body.decision).toBe('DECLINED');
    const version = await prisma.workshopEstimateVersion.findFirstOrThrow({
      where: { id: versionId },
      select: { status: true },
    });
    expect(version.status).toBe('DECLINED');
    const evidence = await prisma.workshopEstimateApproval.findFirstOrThrow({
      where: { workshop_estimate_version_id: versionId },
    });
    expect(evidence.decision).toBe('DECLINED');
    expect(evidence.typed_full_name).toBeNull();
  });

  it('answers not found for GET, POST and tyre photo while the tenant is deactivated', async () => {
    const { rawToken } = await estimateSentByEmail();
    const photoUrl = `/api/public/estimate-approvals/${rawToken}/tyre-photos/FL`;
    await publicRead(rawToken).expect(200);

    await basePrisma.tenant.update({
      where: { id: tenantId },
      data: { is_active: false },
    });
    try {
      const read = await publicRead(rawToken).expect(404);
      const decide = await publicDecide(rawToken, APPROVE).expect(404);
      const photo = await api().get(photoUrl).expect(404);
      for (const body of [read.body, decide.body, photo.body]) {
        expect(body.code).toBe('ESTIMATE_APPROVAL_NOT_FOUND');
      }
    } finally {
      await basePrisma.tenant.update({
        where: { id: tenantId },
        data: { is_active: true },
      });
    }

    await publicRead(rawToken).expect(200);
  });

  it('answers gone and marks the version expired once its validity has passed', async () => {
    const { versionId, rawToken } = await estimateSentByEmail();
    await prisma.workshopEstimateVersion.update({
      where: { id: versionId },
      data: { valid_until: new Date('2020-01-01T00:00:00.000Z') },
    });
    await prisma.workshopEstimateApprovalToken.updateMany({
      where: { workshop_estimate_version_id: versionId },
      data: { expires_at: new Date('2020-01-01T00:00:00.000Z') },
    });

    const read = await publicRead(rawToken).expect(410);
    expect(read.body.code).toBe('ESTIMATE_APPROVAL_EXPIRED');

    const version = await prisma.workshopEstimateVersion.findFirstOrThrow({
      where: { id: versionId },
      select: { status: true },
    });
    expect(version.status).toBe('EXPIRED');
    await publicDecide(rawToken, APPROVE).expect(410);
  });

  it('invalidates the link of a superseded version when a later version is sent', async () => {
    const { orderId, versionId, rawToken } = await estimateSentByEmail(1, 50);

    const revised = await api()
      .post(`/api/workshop/orders/${orderId}/estimates/revisions`)
      .set(adminAuth())
      .expect(201);
    await api()
      .post(`/api/workshop/estimates/${revised.body.id as string}/send`)
      .set(adminAuth())
      .send({})
      .expect(200);

    const read = await publicRead(rawToken).expect(410);
    expect(read.body.code).toBe('ESTIMATE_APPROVAL_SUPERSEDED');
    const superseded = await prisma.workshopEstimateVersion.findFirstOrThrow({
      where: { id: versionId },
      select: { status: true },
    });
    expect(superseded.status).toBe('SUPERSEDED');
  });

  it('freezes the latest tyre report in the snapshot and serves photos only for valid tokens', async () => {
    const orderId = await createOrderWithLabor();
    const employee =
      (await prisma.employee.findFirst({
        where: { tenant_id: tenantId },
        select: { id: true },
      })) ??
      (await prisma.employee.create({
        data: {
          tenant_id: tenantId,
          name: 'Test Mechanic',
          role: 'MECHANIC',
        },
        select: { id: true },
      }));
    const storageKey = `${orderTyreMediaStorageKeyPrefix(tenantId, orderId)}fl.jpg`;
    const media = await prisma.workshopMedia.create({
      data: {
        tenant_id: tenantId,
        workshop_order_id: orderId,
        purpose: 'GENERAL',
        uploaded_by_employee_id: employee.id,
        storage_bucket: 'workshop-media-e2e',
        storage_key: storageKey,
        url_strategy: 'SIGNED',
        mime_type: 'image/jpeg',
        size_bytes: 1024,
      },
      select: { id: true },
    });

    const postMeasurement = (flMiddleMm: number, mediaId?: string) =>
      api()
        .post(`/api/workshop-orders/${orderId}/tyre-measurements`)
        .set(adminAuth())
        .send({
          weightClass: 'UP_TO_3500_KG',
          wheels: [
            {
              position: 'FL',
              treadInnerMm: 4.0,
              treadMiddleMm: flMiddleMm,
              treadOuterMm: 4.5,
              season: 'SUMMER',
              ...(mediaId ? { mediaId } : {}),
            },
            {
              position: 'FR',
              treadInnerMm: 6.0,
              treadMiddleMm: 6.0,
              treadOuterMm: 6.0,
              season: 'SUMMER',
            },
            {
              position: 'RL',
              treadInnerMm: 6.0,
              treadMiddleMm: 6.0,
              treadOuterMm: 6.0,
              season: 'SUMMER',
            },
            {
              position: 'RR',
              treadInnerMm: 6.0,
              treadMiddleMm: 6.0,
              treadOuterMm: 6.0,
              season: 'SUMMER',
            },
          ],
        })
        .expect(201);

    await postMeasurement(2.5, media.id);

    const created = await api()
      .post(`/api/workshop/orders/${orderId}/estimates`)
      .set(adminAuth())
      .expect(201);
    const versionId = created.body.versions[0].id as string;
    const rawToken = await sendWithEmail(versionId);

    // Later tyre measurement edit must not change the already-sent snapshot.
    await postMeasurement(1.0);

    const read = await publicRead(rawToken).expect(200);
    expect(read.body.tyre_report.worst_status).toBe('RECOMMENDED');
    const flWheel = read.body.tyre_report.wheels.find(
      (wheel: { position: string }) => wheel.position === 'FL',
    );
    expect(flWheel).toMatchObject({
      position: 'FL',
      tread_middle_mm: 2.5,
      has_photo: true,
    });
    const serialised = JSON.stringify(read.body);
    expect(serialised).not.toContain(tenantId);
    expect(serialised).not.toContain(orderId);
    expect(serialised).not.toContain(media.id);
    expect(serialised).not.toContain(storageKey);

    generateSignedReadUrlMock.mockClear();
    const photoRes = await api()
      .get(`/api/public/estimate-approvals/${rawToken}/tyre-photos/FL`)
      .expect(302);
    expect(photoRes.headers.location).toContain(
      'https://storage.example.test/signed/',
    );
    expect(photoRes.headers['cache-control']).toBe('no-store');
    expect(generateSignedReadUrlMock).toHaveBeenCalledTimes(1);

    // Invalid token gets 404 without touching storage.
    generateSignedReadUrlMock.mockClear();
    await api()
      .get(`/api/public/estimate-approvals/${'X'.repeat(43)}/tyre-photos/FL`)
      .expect(404);
    expect(generateSignedReadUrlMock).not.toHaveBeenCalled();

    // A decided link still serves the frozen photos of the estimate it shows.
    await publicDecide(rawToken, APPROVE).expect(200);
    generateSignedReadUrlMock.mockClear();
    await api()
      .get(`/api/public/estimate-approvals/${rawToken}/tyre-photos/FL`)
      .expect(302);
    expect(generateSignedReadUrlMock).toHaveBeenCalledTimes(1);
  });

  describe('contact, questions and decline reason (AUT-3887)', () => {
    // Its requests must not count against the per-IP budget the other tests of this file share.
    const resetThrottle = () => app.get(ThrottlerStorageService).reset();
    beforeAll(resetThrottle);
    afterAll(resetThrottle);

  it('AUT-3887: answers the workshop phone, also on a used link', async () => {
    await prisma.legalEntity.updateMany({
      where: { tenant_id: tenantId },
      data: { phone: '+43 1 234567' },
    });
    const { rawToken } = await estimateSentByEmail();
    const read = await publicRead(rawToken).expect(200);
    expect(read.body.workshop_phone).toBe('+43 1 234567');
    await publicDecide(rawToken, {
      decision: 'DECLINE',
      legal_blocks_accepted: false,
      b2c_declaration_accepted: false,
    }).expect(200);
    const contact = await api()
      .get(`/api/public/estimate-approvals/${rawToken}/contact`)
      .expect(200);
    expect(contact.body).toEqual({ phone: '+43 1 234567' });
    await api()
      .get(`/api/public/estimate-approvals/${'z'.repeat(43)}/contact`)
      .expect(404);
  });

  it('AUT-3887: a question keeps the estimate open and shows on the order and in the follow-up list', async () => {
    const { orderId, versionId, rawToken } = await estimateSentByEmail();

    await api()
      .post(`/api/public/estimate-approvals/${rawToken}/questions`)
      .send({ question: 'x'.repeat(401) })
      .expect(400);
    await api()
      .post(`/api/public/estimate-approvals/${rawToken}/questions`)
      .send({ question: '   ' })
      .expect(422);
    await api()
      .post(`/api/public/estimate-approvals/${rawToken}/questions`)
      .send({ question: '<b>Geht es günstiger?</b>' })
      .expect(204);

    const version = await prisma.workshopEstimateVersion.findFirstOrThrow({
      where: { tenant_id: tenantId, id: versionId },
      select: { status: true },
    });
    expect(version.status).toBe('SENT');
    const task = await prisma.staffTask.findFirstOrThrow({
      where: { tenant_id: tenantId, workshop_estimate_version_id: versionId },
    });
    expect(task).toMatchObject({
      workshop_order_id: orderId,
      customer_id: customerId,
      status: 'OPEN',
    });
    expect(task.assignee_member_id).not.toBeNull();
    expect(task.unread_member_ids).toEqual([task.assignee_member_id]);

    const estimate = await api()
      .get(`/api/workshop/orders/${orderId}/estimates`)
      .set(adminAuth())
      .expect(200);
    expect(JSON.stringify(estimate.body)).toContain(
      '<b>Geht es günstiger?</b>',
    );
    const list = await api()
      .get('/api/workshop/estimates?status=SENT&limit=100')
      .set(adminAuth())
      .expect(200);
    const row = (
      list.body.data as Array<{
        version_id: string;
        customer_questions: string[];
      }>
    ).find((entry) => entry.version_id === versionId);
    expect(row?.customer_questions).toEqual([task.text]);
    await publicDecide(rawToken, APPROVE).expect(200);
  });

  it('AUT-3887: stores the optional decline reason and shows it on the order', async () => {
    const { orderId, rawToken } = await estimateSentByEmail();
    await publicDecide(rawToken, {
      decision: 'DECLINE',
      legal_blocks_accepted: false,
      b2c_declaration_accepted: false,
      decline_reason: 'TOO_EXPENSIVE',
      decline_comment: 'Zu viel',
    }).expect(200);

    const estimate = await api()
      .get(`/api/workshop/orders/${orderId}/estimates`)
      .set(adminAuth())
      .expect(200);
    expect(JSON.stringify(estimate.body)).toContain(
      '"decline_reason":"TOO_EXPENSIVE","decline_comment":"Zu viel"',
    );
  });
  });

  describe('closed orders (AUT-3873)', () => {
    // The public route allows 120 requests a minute per IP, and this whole file runs within one.
    beforeAll(() => {
      app.get(ThrottlerStorageService).reset();
    });

    const cancelOrder = (orderId: string) =>
      api()
        .post(`/api/workshop/orders/${orderId}/cancel`)
        .send({ reason: 'DUPLICATE' })
        .set(adminAuth());

    const invoiceOrder = (orderId: string) =>
      prisma.workshopOrder.update({
        where: { id: orderId },
        data: { status: 'INVOICED' },
      });

    async function advisorApprove(versionId: string) {
      const version = await prisma.workshopEstimateVersion.findFirstOrThrow({
        where: { id: versionId },
        select: { total_gross: true },
      });
      return api()
        .post(`/api/workshop/estimates/${versionId}/approve-advisor`)
        .set(adminAuth())
        .send({
          decision: 'APPROVED',
          channel: 'PHONE',
          amount_quoted_gross: version.total_gross!.toFixed(2),
          note: 'Telefonisch bestätigt, Kunde möchte Termin am Freitag.',
        });
    }

    async function statuses(orderId: string, versionId: string) {
      const order = await prisma.workshopOrder.findFirstOrThrow({
        where: { id: orderId },
      });
      const version = await prisma.workshopEstimateVersion.findFirstOrThrow({
        where: { id: versionId },
      });
      return { order: order.status, version: version.status };
    }

    async function expectLinkClosed(rawToken: string) {
      const read = await publicRead(rawToken).expect(410);
      expect(read.body.code).toBe('ESTIMATE_ORDER_CLOSED');
      const decide = await publicDecide(rawToken, APPROVE).expect(410);
      expect(decide.body.code).toBe('ESTIMATE_ORDER_CLOSED');
    }

    it('WHEN the order is cancelled THEN the sent version expires, the link refuses and the advisor cannot decide', async () => {
      const { orderId, versionId, rawToken } = await estimateSentByEmail();

      await cancelOrder(orderId).expect(200);

      expect(await statuses(orderId, versionId)).toEqual({
        order: 'CANCELLED',
        version: 'EXPIRED',
      });
      await expectLinkClosed(rawToken);
      const advisor = await advisorApprove(versionId);
      expect(advisor.status).toBe(409);
      expect(advisor.body.code).toBe('ESTIMATE_ORDER_CLOSED');
      expect(
        await prisma.workshopEstimateApproval.count({
          where: { workshop_estimate_version_id: versionId },
        }),
      ).toBe(0);
    });

    it('WHEN the order is invoiced THEN the link and the advisor decision refuse', async () => {
      const { orderId, versionId, rawToken } = await estimateSentByEmail();

      await invoiceOrder(orderId);

      await expectLinkClosed(rawToken);
      const advisor = await advisorApprove(versionId);
      expect(advisor.status).toBe(409);
      expect(advisor.body.code).toBe('ESTIMATE_ORDER_CLOSED');
      expect((await statuses(orderId, versionId)).version).toBe('SENT');
    });

    it.each(['CANCELLED', 'INVOICED'] as const)(
      'WHEN a decided version belongs to a %s order THEN its link stays readable',
      async (closedAs) => {
        const { orderId, rawToken } = await estimateSentByEmail();
        await publicDecide(rawToken, APPROVE).expect(200);

        if (closedAs === 'CANCELLED') await cancelOrder(orderId).expect(200);
        else await invoiceOrder(orderId);

        const read = await publicRead(rawToken).expect(200);
        expect(read.body.decision).toMatchObject({ decision: 'APPROVED' });
      },
    );

    it('WHEN the order is open again THEN a new version can be sent and decided', async () => {
      const { orderId, rawToken } = await estimateSentByEmail();
      await cancelOrder(orderId).expect(200);
      // No route reopens a cancelled order; the status is set directly.
      await prisma.workshopOrder.update({
        where: { id: orderId },
        data: { status: 'INTAKE' },
      });

      const revised = await api()
        .post(`/api/workshop/orders/${orderId}/estimates/revisions`)
        .set(adminAuth())
        .expect(201);
      const newToken = await sendWithEmail(revised.body.id as string);

      await publicDecide(newToken, APPROVE).expect(200);
      await publicDecide(rawToken, APPROVE).expect(410);
    });

    async function waitForLockWaiters(count: number) {
      for (let attempt = 0; attempt < 200; attempt += 1) {
        const [row] = await basePrisma.$queryRaw<Array<{ n: bigint }>>`
          SELECT count(*) AS n FROM pg_stat_activity
          WHERE datname = current_database() AND wait_event_type = 'Lock'`;
        if (Number(row.n) >= count) return;
        await new Promise((resolve) => setTimeout(resolve, 25));
      }
      throw new Error(`expected ${count} requests to wait for the order lock`);
    }

    /** Holds the order row, queues both requests behind it in the given order, then lets them run. */
    async function raceOnOrderLock(
      orderId: string,
      first: () => request.Test,
      second: () => request.Test,
    ) {
      const pending: Array<Promise<request.Response>> = [];
      await basePrisma.$transaction(
        async (tx) => {
          await tx.$queryRaw`SELECT id FROM workshop_orders WHERE id = ${orderId} FOR UPDATE`;
          pending.push(first().then((res) => res));
          await waitForLockWaiters(1);
          pending.push(second().then((res) => res));
          await waitForLockWaiters(2);
        },
        { timeout: 30_000 },
      );
      return Promise.all(pending);
    }

    it('WHEN cancel and accept run at once and cancel is first THEN the accept is refused', async () => {
      const { orderId, versionId, rawToken } = await estimateSentByEmail();

      const [cancelled, accepted] = await raceOnOrderLock(
        orderId,
        () => cancelOrder(orderId),
        () => publicDecide(rawToken, APPROVE),
      );

      expect(cancelled.status).toBe(200);
      expect(accepted.status).toBe(410);
      expect(await statuses(orderId, versionId)).toEqual({
        order: 'CANCELLED',
        version: 'EXPIRED',
      });
    });

    it('WHEN cancel and accept run at once and accept is first THEN the cancel is refused', async () => {
      const { orderId, versionId, rawToken } = await estimateSentByEmail();

      const [accepted, cancelled] = await raceOnOrderLock(
        orderId,
        () => publicDecide(rawToken, APPROVE),
        () => cancelOrder(orderId),
      );

      expect(accepted.status).toBe(200);
      expect(cancelled.status).toBe(409);
      expect(await statuses(orderId, versionId)).toEqual({
        order: 'INTAKE',
        version: 'APPROVED',
      });
    });
  });

  it('keeps online ordering off for a private customer who was never in the shop, until work starts (AUT-3885)', async () => {
    const orderId = await createOrderWithLabor(2, 80);
    const created = await api()
      .post(`/api/workshop/orders/${orderId}/estimates`)
      .set(adminAuth())
      .expect(201);
    expect(created.body.intake_question_required).toBe(true);
    const versionId = created.body.versions[0].id as string;
    const rawToken = await sendWithEmail(versionId, 'REMOTE_ONLY');

    const answered = await api()
      .get(`/api/workshop/orders/${orderId}/estimates`)
      .set(adminAuth())
      .expect(200);
    expect(answered.body.data[0].intake_question_required).toBe(false);
    const read = await publicRead(rawToken).expect(200);
    expect(read.body.online_order_available).toBe(false);
    const refused = await publicDecide(rawToken, APPROVE).expect(409);
    expect(refused.body.code).toBe('ESTIMATE_ORDER_REMOTE_ONLY');

    await prisma.workshopOrder.update({
      where: { id: orderId },
      data: { status: 'IN_PROGRESS' },
    });
    const arrived = await publicRead(rawToken).expect(200);
    expect(arrived.body.online_order_available).toBe(true);
    await publicDecide(rawToken, APPROVE).expect(200);
  });

  describe('changing a decision (AUT-3892)', () => {
    async function activeApproval(versionId: string) {
      return prisma.workshopEstimateApproval.findFirstOrThrow({
        where: { workshop_estimate_version_id: versionId, revoked_at: null },
      });
    }

    function revoke(versionId: string, body: Record<string, unknown>) {
      return api()
        .post(`/api/workshop/estimates/${versionId}/revoke-decision`)
        .set(adminAuth())
        .send(body);
    }

    async function advisorDecide(versionId: string, decision: string) {
      const version = await prisma.workshopEstimateVersion.findFirstOrThrow({
        where: { id: versionId },
      });
      return api()
        .post(`/api/workshop/estimates/${versionId}/approve-advisor`)
        .set(adminAuth())
        .send({
          decision,
          channel: 'PHONE',
          amount_quoted_gross: version.total_gross!.toFixed(2),
          note: 'Telefonisch besprochen.',
        });
    }

    async function declinedByAdvisor() {
      const sent = await estimateSentByEmail();
      await advisorDecide(sent.versionId, 'DECLINED').then((res) =>
        expect(res.status).toBe(201),
      );
      return { ...sent, approval: await activeApproval(sent.versionId) };
    }

    it('WHEN the advisor changes a decision with a reason THEN the version waits again, keeps the old row and takes a new decision', async () => {
      const { orderId, versionId, approval } = await declinedByAdvisor();

      const changed = await revoke(versionId, {
        approval_id: approval.id,
        reason: '  Kunde sagt doch zu  ',
      }).expect(201);

      expect(changed.body.status).toBe('SENT');
      expect(changed.body.approval).toBeNull();
      expect(changed.body.revoked_approvals).toEqual([
        expect.objectContaining({
          id: approval.id,
          decision: 'DECLINED',
          revoke_reason: 'Kunde sagt doch zu',
          revoked_by_customer: false,
          revoked_at: expect.any(String),
        }),
      ]);
      const row = await prisma.workshopEstimateApproval.findFirstOrThrow({
        where: { id: approval.id },
      });
      expect(row.revoked_by_user_id).not.toBeNull();

      const second = await advisorDecide(versionId, 'APPROVED');
      expect(second.status).toBe(201);
      expect(second.body.approval.decision).toBe('APPROVED');
      expect(second.body.revoked_approvals).toHaveLength(1);

      const timeline = await api()
        .get(`/api/workshop/orders/${orderId}/communications`)
        .set(adminAuth())
        .expect(200);
      const kinds = (timeline.body.data as Array<{ kind: string }>).map(
        (entry) => entry.kind,
      );
      expect(kinds).toContain('ESTIMATE_APPROVAL_REVOKED');
      expect(kinds.filter((k) => k === 'ESTIMATE_APPROVAL')).toHaveLength(2);
    });

    it('WHEN the validity has passed THEN a withdrawn version still waits and takes a new decision', async () => {
      const { versionId, approval } = await declinedByAdvisor();
      await prisma.workshopEstimateVersion.update({
        where: { id: versionId },
        data: { valid_until: new Date(Date.now() - 60_000) },
      });

      const changed = await revoke(versionId, {
        approval_id: approval.id,
        reason: 'Falsch erfasst',
      }).expect(201);
      expect(changed.body.status).toBe('SENT');
      expect(changed.body.valid_until).toBeNull();

      const second = await advisorDecide(versionId, 'APPROVED');
      expect(second.status).toBe(201);
      expect(second.body.status).toBe('APPROVED');
    });

    it('WHEN the reason is missing THEN the change is refused', async () => {
      const { versionId, approval } = await declinedByAdvisor();
      await revoke(versionId, {
        approval_id: approval.id,
        reason: '   ',
      }).expect(400);
    });

    it('WHEN the customer approved over the link THEN only a withdrawal by the customer changes it, and the used link dies', async () => {
      const { versionId, rawToken } = await estimateSentByEmail();
      await publicDecide(rawToken, APPROVE).expect(200);
      const approval = await activeApproval(versionId);

      const refused = await revoke(versionId, {
        approval_id: approval.id,
        reason: 'Irrtum',
      }).expect(422);
      expect(refused.body.code).toBe('ESTIMATE_CUSTOMER_REVOCATION_REQUIRED');

      const changed = await revoke(versionId, {
        approval_id: approval.id,
        reason: 'Kunde zieht zurück',
        revoked_by_customer: true,
      }).expect(201);
      expect(changed.body.status).toBe('SENT');
      expect(changed.body.revoked_approvals[0].revoked_by_customer).toBe(true);
      await publicRead(rawToken).expect(410);
    });

    it.each(['COMPLETED', 'INVOICED'] as const)(
      'WHEN the order is %s THEN the decision cannot be changed',
      async (status) => {
        const { orderId, versionId, approval } = await declinedByAdvisor();
        await prisma.workshopOrder.update({
          where: { id: orderId },
          data: { status },
        });

        const res = await revoke(versionId, {
          approval_id: approval.id,
          reason: 'Zu spät',
        }).expect(409);
        expect(res.body.code).toBe('ESTIMATE_DECISION_ORDER_COMPLETED');
      },
    );

    it('WHEN two changes run at once THEN one wins and the other is told the decision changed', async () => {
      const { versionId, approval } = await declinedByAdvisor();
      const body = { approval_id: approval.id, reason: 'Doch anders' };

      const results = await Promise.all([
        revoke(versionId, body),
        revoke(versionId, body),
      ]);

      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(results.find((r) => r.status === 409)?.body.code).toBe(
        'ESTIMATE_DECISION_CHANGED',
      );
      expect(
        await prisma.workshopEstimateApproval.count({
          where: { workshop_estimate_version_id: versionId },
        }),
      ).toBe(1);
    });

    it('WHEN another tenant asks THEN the version is not found', async () => {
      const { versionId, approval } = await declinedByAdvisor();
      const other = await createTestTenant(basePrisma);
      const token = createTestAuthToken(app.get(AuthService), other);

      await api()
        .post(`/api/workshop/estimates/${versionId}/revoke-decision`)
        .set({ Authorization: `Bearer ${token}` })
        .send({ approval_id: approval.id, reason: 'Fremd' })
        .expect(404);
    });
  });
});
