import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import type { AutosignConnection } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { encryptSecretEnvelope } from '../src/common/crypto/secret-envelope.js';
import { DOMAIN_EVENT_TYPES } from '../src/domain-event-store/domain-event.constants.js';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
import { RequestContextService } from '../src/common/services/request-context.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  SIGNATURE_PROVIDER,
  type SignatureFolderObservation,
} from '../src/signature/signature-provider.port.js';
import { SignatureDispatchService } from '../src/signature/signature-dispatch.service.js';
import { SignatureSyncService } from '../src/signature/signature-sync.service.js';
import { WorkshopEstimatePdfRenderer } from '../src/workshop/workshop-estimate-pdf.renderer.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import { createInMemoryPdfArchive } from './support/in-memory-pdf-archive.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';

jest.setTimeout(120000);

const KEK = Buffer.alloc(32, 7);
const SEND_FLAG = 'CUSTOMER_ESTIMATE_SEND_ENABLED';
const SIGNED_PDF = Buffer.from('%PDF-1.4 signed by the pilot customer');
const HOUR = 3_600_000;
const TABLET_ID = randomUUID();
const OTHER_TABLET_ID = randomUUID();

const provider = {
  listClients: jest.fn(),
  fetchStatus: jest.fn(),
  listPendingAcknowledgement: jest.fn(),
  createRequest: jest.fn(),
  pushToClient: jest.fn(),
  downloadSignedDocument: jest.fn(),
  acknowledge: jest.fn(),
};

function observation(
  folderId: string,
  status: SignatureFolderObservation['status'],
  clientTime: Date | null = null,
): SignatureFolderObservation {
  const version = { id: 'ver-1', number: 1, time: new Date(0).toISOString() };
  return {
    folderId,
    referenceId: null,
    status,
    version,
    versions: [version],
    signingDetails:
      status === 'SIGNED'
        ? [
            {
              signatoryPartyId: null,
              clientId: TABLET_ID,
              clientTime: clientTime?.toISOString() ?? null,
              clientTimeZoneId: 'Europe/Vienna',
              signee: 'Erika Musterfrau',
              signatoryParty: 'customer',
              signingLocation: 'Wien',
              email: null,
              emailConfirmation: null,
            },
          ]
        : [],
    formFields: [],
    acknowledgement: null,
    actionType: null,
  };
}

/** AUT-2733: a KVA sent through autosign, and the signature taken over as the approval. */
describe('Workshop estimate via autosign (e2e, AUT-2733)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantA: TestTenantResult;
  let tenantB: TestTenantResult;
  let connection: AutosignConnection;
  let customerId: string;
  const bearers: Record<string, string> = {};
  const original: Record<string, string | undefined> = {};

  const api = () => request(app.getHttpServer());
  const as = (role: string) => ({ Authorization: bearers[role] });

  beforeAll(async () => {
    for (const key of [SEND_FLAG, 'SECRET_ENCRYPTION_KEY']) {
      original[key] = process.env[key];
    }
    process.env[SEND_FLAG] = 'true';
    process.env.SECRET_ENCRYPTION_KEY = KEK.toString('base64');
    app = await createE2eApp((builder) =>
      builder
        .overrideProvider(SIGNATURE_PROVIDER)
        .useValue(provider)
        .overrideProvider(PdfStorage)
        .useValue(createInMemoryPdfArchive('e2e-estimate-autosign-archive'))
        .overrideProvider(WorkshopEstimatePdfRenderer)
        .useValue({
          render: async () => Buffer.from('%PDF-1.4 workshop estimate stub'),
        }),
    );
    basePrisma = app.get(PrismaService);
    const auth = app.get(AuthService);
    tenantA = await createTestTenant(basePrisma, 'aut2733a');
    tenantB = await createTestTenant(basePrisma, 'aut2733b');
    prisma = createTenantAwarePrisma(basePrisma, tenantA.tenantId);
    for (const role of ['OWNER', 'ADMIN', 'SALES', 'TECH'] as const) {
      bearers[role] = await createMemberBearer(basePrisma, auth, tenantA, role);
    }
    bearers.OWNER_B = await createMemberBearer(
      basePrisma,
      auth,
      tenantB,
      'OWNER',
    );
    // Staff work on a site: the member rows start without an active one.
    for (const tenant of [tenantA, tenantB]) {
      const scoped = createTenantAwarePrisma(basePrisma, tenant.tenantId);
      const siteId = await resolveTestMainSiteId(basePrisma, tenant.tenantId);
      const users = await basePrisma.user.findMany({
        where: { active_tenant_id: tenant.tenantId, active_site_id: null },
        select: { id: true },
      });
      for (const user of users) {
        await scoped.siteMembership.create({
          data: {
            tenant_id: tenant.tenantId,
            user_id: user.id,
            site_id: siteId,
            is_active: true,
          },
        });
        await basePrisma.user.update({
          where: { id: user.id },
          data: { active_site_id: siteId },
        });
      }
    }
    const { entity } = await seedReadySellerAndAccountingProfile(
      prisma,
      tenantA.tenantId,
    );
    customerId = (
      await prisma.customer.create({
        data: {
          tenant_id: tenantA.tenantId,
          first_name: 'Erika',
          last_name: 'Musterfrau',
          email: `aut2733-${Date.now()}@example.com`,
          type: 'PRIVATE',
          contact_email_ok: true,
          address_street: 'Ringstraße 9',
          address_zip: '8020',
          address_city: 'Graz',
          address_country: 'AT',
        },
      })
    ).id;
    const connectionId = randomUUID();
    connection = await prisma.autosignConnection.create({
      data: {
        id: connectionId,
        tenant_id: tenantA.tenantId,
        legal_entity_id: entity.id,
        base_url: 'https://autosign.example.com',
        api_user_id: 'acp',
        api_key_envelope: encryptSecretEnvelope(
          'the-key',
          `autosign-connection:${tenantA.tenantId}:${connectionId}`,
          KEK,
        ),
        enabled: true,
        avv_confirmed_at: new Date(),
        enabled_kinds: ['WORKSHOP_ESTIMATE'],
      },
    });
  });

  afterAll(async () => {
    if (!app) return;
    try {
      await prisma.domainEventConsumerDelivery.deleteMany({
        where: { tenant_id: tenantA.tenantId },
      });
      await prisma.notificationOutbox.deleteMany({
        where: { tenant_id: tenantA.tenantId },
      });
      if (tenantA) await cleanupTestTenantGraph(basePrisma, tenantA.tenantId);
      if (tenantB) await cleanupTestTenantGraph(basePrisma, tenantB.tenantId);
    } finally {
      await teardownTestApp(app, basePrisma);
      for (const [key, value] of Object.entries(original)) {
        if (value === undefined) delete process.env[key];
        else process.env[key] = value;
      }
    }
  });

  beforeEach(() => {
    Object.values(provider).forEach((fn) => fn.mockReset());
    provider.pushToClient.mockResolvedValue(undefined);
    provider.createRequest.mockResolvedValue({
      versionId: 'ver-1',
      signingExternalUrl: 'https://sign.example.com/s/abc',
    });
    provider.downloadSignedDocument.mockResolvedValue(SIGNED_PDF);
    provider.acknowledge.mockResolvedValue(undefined);
    provider.fetchStatus.mockImplementation(async (_creds, folderId: string) =>
      observation(folderId, 'PENDING'),
    );
  });

  async function createOrder() {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenantA.tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2019,
        vin: `VIN-AS-${randomUUID()}`,
        customer_id: customerId,
      },
    });
    const order = await api()
      .post('/api/workshop/orders')
      .set(as('OWNER'))
      .send({
        customerId,
        vehicleId: vehicle.id,
        odometer: 90000,
        fuelLevel: 50,
        notes: 'Inspektion',
      })
      .expect((res) => {
        if (res.status !== 201) throw new Error(JSON.stringify(res.body));
      });
    const orderId = order.body.id as string;
    const task = await api()
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set(as('OWNER'))
      .send({ title: 'Inspektion' })
      .expect(201);
    await api()
      .patch(
        `/api/workshop/orders/${orderId}/tasks/${task.body.id as string}/line-items`,
      )
      .set(as('OWNER'))
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'LABOR',
            itemNo: 'LAB-INSP',
            description: 'Inspektion',
            qty: 2,
            unitPrice: 80,
          },
        ],
      })
      .expect(200);
    return orderId;
  }

  async function draftVersion(orderId: string) {
    const created = await api()
      .post(`/api/workshop/orders/${orderId}/estimates`)
      .set(as('OWNER'))
      .expect(201);
    return created.body.versions[0].id as string;
  }

  const sendWith = (versionId: string, body: Record<string, unknown>) =>
    api()
      .post(`/api/workshop/estimates/${versionId}/send`)
      .set(as('OWNER'))
      .send(body);

  const tabletSend = { signature: { channel: 'TABLET', clientId: TABLET_ID } };

  async function openRequest(versionId: string) {
    return prisma.signatureRequest.findFirstOrThrow({
      where: {
        tenant_id: tenantA.tenantId,
        workshop_estimate_version_id: versionId,
      },
      orderBy: { created_at: 'desc' },
    });
  }

  const asWorker = <T>(fn: () => Promise<T>) =>
    app
      .get(RequestContextService)
      .runAsWorker(tenantA.tenantId, fn, { workerId: 'aut2733-e2e' });

  /** Archives the PDF if the send did not, then runs the dispatch the Cloud Task would run. */
  async function dispatch(requestId: string, versionId: string) {
    const version = await prisma.workshopEstimateVersion.findFirstOrThrow({
      where: { id: versionId },
      select: { pdf_generated_at: true },
    });
    if (!version.pdf_generated_at) {
      await api()
        .post(`/api/workshop/estimates/${versionId}/pdf`)
        .set(as('OWNER'))
        .expect((res) => expect(res.status).toBeLessThan(300));
    }
    await prisma.signatureRequest.update({
      where: { id: requestId },
      data: { next_dispatch_at: new Date(Date.now() - 1000) },
    });
    await asWorker(() =>
      app.get(SignatureDispatchService).dispatch(requestId, tenantA.tenantId),
    );
    return prisma.signatureRequest.findFirstOrThrow({
      where: { id: requestId },
    });
  }

  const sync = (
    observations: SignatureFolderObservation[],
    now = new Date(),
  ) => {
    provider.listPendingAcknowledgement.mockResolvedValue(observations);
    return asWorker(() =>
      app.get(SignatureSyncService).syncTenant(tenantA.tenantId, now),
    );
  };

  const decidedEvents = (versionId: string) =>
    prisma.domainEvent.count({
      where: {
        tenant_id: tenantA.tenantId,
        event_type: DOMAIN_EVENT_TYPES.workshopEstimateDecidedV1,
        payload: { path: ['estimate_version_id'], equals: versionId },
      },
    });

  async function sentTabletVersion() {
    const orderId = await createOrder();
    const versionId = await draftVersion(orderId);
    await sendWith(versionId, tabletSend).expect(200);
    const created = await openRequest(versionId);
    const sent = await dispatch(created.id, versionId);
    return {
      orderId,
      versionId,
      requestId: sent.id,
      folderId: sent.external_folder_id,
    };
  }

  it('WHEN the customer signs on the tablet THEN the version is APPROVED via AUTOSIGN, decided.v1 fires once and the signed PDF is retrievable', async () => {
    const { versionId, requestId, folderId } = await sentTabletVersion();
    const sent = await openRequest(versionId);
    expect(sent.status).toBe('SENT');
    expect(provider.pushToClient).toHaveBeenCalledTimes(1);
    const version = await prisma.workshopEstimateVersion.findFirstOrThrow({
      where: { id: versionId },
    });
    expect(version).toMatchObject({ status: 'SENT', sent_channel: 'AUTOSIGN' });
    provider.fetchStatus.mockResolvedValue(observation(folderId, 'PENDING'));

    await sync([observation(folderId, 'SIGNED', new Date())]);
    // The provider re-lists a folder until it is acknowledged: a second poll must change nothing.
    await sync([observation(folderId, 'SIGNED', new Date())]);

    const after = await prisma.workshopEstimateVersion.findFirstOrThrow({
      where: { id: versionId },
    });
    expect(after.status).toBe('APPROVED');
    const approvals = await prisma.workshopEstimateApproval.findMany({
      where: { workshop_estimate_version_id: versionId },
    });
    expect(approvals).toHaveLength(1);
    expect(approvals[0]).toMatchObject({
      channel: 'AUTOSIGN',
      decision: 'APPROVED',
      signature_request_id: requestId,
    });
    expect(await decidedEvents(versionId)).toBe(1);
    expect((await openRequest(versionId)).status).toBe('SIGNED');

    const link = await api()
      .get(`/api/signature-requests/${requestId}/signed-document`)
      .set(as('SALES'))
      .expect(200);
    expect(link.body.url).toEqual(expect.any(String));
    expect(link.body.filename).toEqual(expect.any(String));
  });

  it('WHEN declined work is offered again and signed THEN it is open work again (AUT-3886)', async () => {
    const orderId = await createOrder();
    const added = await api()
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set(as('OWNER'))
      .send({ title: 'Ölwechsel' })
      .expect(201);
    const oilId = added.body.id as string;
    const priceOil = async (expectedLineItemsVersion: number) =>
      api()
        .patch(`/api/workshop/orders/${orderId}/tasks/${oilId}/line-items`)
        .set(as('OWNER'))
        .send({
          expectedLineItemsVersion,
          items: [
            {
              type: 'LABOR',
              itemNo: 'LAB-OIL',
              description: 'Ölwechsel',
              qty: 1,
              unitPrice: 80,
            },
          ],
        })
        .expect(200);
    await priceOil(0);
    const first = await draftVersion(orderId);
    await sendWith(first, {}).expect(200);
    await api()
      .post(`/api/workshop/estimates/${first}/approve-advisor`)
      .set(as('OWNER'))
      .send({
        decision: 'APPROVED',
        channel: 'PHONE',
        // The inspection alone: 2 x 80.00 plus 20 % VAT.
        amount_quoted_gross: '192.00',
        note: 'Ohne Ölwechsel',
        declined_task_keys: ['2'],
      })
      .expect(201);
    const declined = await prisma.workshopTask.findFirstOrThrow({
      where: { id: oilId },
    });
    expect(declined.customer_declined_at).not.toBeNull();

    await priceOil(declined.line_items_version);
    const revised = await api()
      .post(`/api/workshop/orders/${orderId}/estimates/revisions`)
      .set(as('OWNER'))
      .expect(201);
    const versionId = revised.body.id as string;
    await sendWith(versionId, tabletSend).expect(200);
    const request = await dispatch(
      (await openRequest(versionId)).id,
      versionId,
    );
    await sync([observation(request.external_folder_id, 'SIGNED', new Date())]);

    expect(
      await prisma.workshopTask.findFirstOrThrow({ where: { id: oilId } }),
    ).toMatchObject({ status: 'NOT_STARTED', customer_declined_at: null });
  });

  it('WHEN a new version is sent during an open request THEN the old request is CANCELLED and a later signature is stored but not applied', async () => {
    const { orderId, versionId, requestId, folderId } =
      await sentTabletVersion();
    const revised = await api()
      .post(`/api/workshop/orders/${orderId}/estimates/revisions`)
      .set(as('OWNER'))
      .expect(201);
    await sendWith(revised.body.id as string, {}).expect(200);

    const cancelled = await prisma.signatureRequest.findFirstOrThrow({
      where: { id: requestId },
    });
    expect(cancelled).toMatchObject({
      status: 'CANCELLED',
      cancel_reason: 'ESTIMATE_SUPERSEDED',
    });

    provider.fetchStatus.mockResolvedValue(observation(folderId, 'PENDING'));
    await sync([observation(folderId, 'SIGNED', new Date())]);

    const late = await prisma.signatureRequest.findFirstOrThrow({
      where: { id: requestId },
    });
    expect(late.late_signature_at).not.toBeNull();
    expect(late.signed_pdf_key).not.toBeNull();
    expect(
      await prisma.workshopEstimateApproval.count({
        where: { workshop_estimate_version_id: versionId },
      }),
    ).toBe(0);
    expect(await decidedEvents(versionId)).toBe(0);
  });

  it('WHEN the signature came before valid_until and the poll after it THEN lazy expiry did not matter and the version is still approved', async () => {
    const { orderId, versionId, requestId, folderId } =
      await sentTabletVersion();
    const now = Date.now();
    await prisma.signatureRequest.update({
      where: { id: requestId },
      data: { sent_at: new Date(now - 3 * HOUR) },
    });
    await prisma.workshopEstimateVersion.updateMany({
      where: { id: versionId },
      data: { valid_until: new Date(now - HOUR) },
    });
    // Reading the order's estimates is the lazy expiry.
    await api()
      .get(`/api/workshop/orders/${orderId}/estimates`)
      .set(as('OWNER'))
      .expect(200);
    expect(
      (
        await prisma.workshopEstimateVersion.findFirstOrThrow({
          where: { id: versionId },
        })
      ).status,
    ).toBe('EXPIRED');
    expect((await openRequest(versionId)).status).toBe('SENT');

    provider.fetchStatus.mockResolvedValue(observation(folderId, 'PENDING'));
    await sync([observation(folderId, 'SIGNED', new Date(now - 2 * HOUR))]);

    expect(
      (
        await prisma.workshopEstimateVersion.findFirstOrThrow({
          where: { id: versionId },
        })
      ).status,
    ).toBe('APPROVED');
    expect(
      await prisma.workshopEstimateApproval.count({
        where: {
          workshop_estimate_version_id: versionId,
          channel: 'AUTOSIGN',
        },
      }),
    ).toBe(1);
    expect(await decidedEvents(versionId)).toBe(1);
  });

  it('WHEN a link customer signs after valid_until THEN the signature is late and nothing is approved', async () => {
    const orderId = await createOrder();
    const versionId = await draftVersion(orderId);
    await sendWith(versionId, {
      signature: { channel: 'LINK_EMAIL' },
    }).expect((res) => {
      if (res.status !== 200) throw new Error(JSON.stringify(res.body));
    });
    const created = await openRequest(versionId);
    const sent = await dispatch(created.id, versionId);
    expect(sent.status).toBe('SENT');
    await prisma.workshopEstimateVersion.updateMany({
      where: { id: versionId },
      data: { valid_until: new Date(Date.now() - HOUR) },
    });
    provider.fetchStatus.mockResolvedValue(
      observation(sent.external_folder_id, 'PENDING'),
    );

    // The link channel has no trusted client clock: the observation time counts, and it is after valid_until.
    await sync([
      observation(
        sent.external_folder_id,
        'SIGNED',
        new Date(Date.now() - 2 * HOUR),
      ),
    ]);

    const after = await openRequest(versionId);
    expect(after.late_signature_at).not.toBeNull();
    expect(
      await prisma.workshopEstimateApproval.count({
        where: { workshop_estimate_version_id: versionId },
      }),
    ).toBe(0);
    expect(await decidedEvents(versionId)).toBe(0);
  });

  it('WHEN signature and notifyCustomerByEmail are combined THEN 400 ESTIMATE_SEND_CHANNEL_CONFLICT and nothing is sent', async () => {
    const orderId = await createOrder();
    const versionId = await draftVersion(orderId);

    const res = await sendWith(versionId, {
      ...tabletSend,
      notifyCustomerByEmail: true,
    }).expect(400);

    expect(res.body.code).toBe('ESTIMATE_SEND_CHANNEL_CONFLICT');
    expect(
      (
        await prisma.workshopEstimateVersion.findFirstOrThrow({
          where: { id: versionId },
        })
      ).status,
    ).toBe('DRAFT');
    expect(
      await prisma.signatureRequest.count({
        where: { workshop_estimate_version_id: versionId },
      }),
    ).toBe(0);
  });

  it('WHEN TECH creates a signature request THEN 403, while OWNER, ADMIN and SALES may', async () => {
    const orderId = await createOrder();
    const versionId = await draftVersion(orderId);
    await sendWith(versionId, {}).expect(200);
    const url = `/api/workshop/estimates/${versionId}/signature-requests`;

    await api()
      .post(url)
      .set(as('TECH'))
      .send({ channel: 'TABLET', clientId: TABLET_ID })
      .expect(403);
    expect(
      await prisma.signatureRequest.count({
        where: { workshop_estimate_version_id: versionId },
      }),
    ).toBe(0);
    await api()
      .post(url)
      .set(as('SALES'))
      .send({ channel: 'TABLET', clientId: TABLET_ID })
      .expect(201);
  });

  it('WHEN a send without signature runs THEN no signature request exists and the channel is unchanged', async () => {
    const orderId = await createOrder();
    const versionId = await draftVersion(orderId);
    await sendWith(versionId, {}).expect(200);

    const version = await prisma.workshopEstimateVersion.findFirstOrThrow({
      where: { id: versionId },
    });
    expect(version.sent_channel).not.toBe('AUTOSIGN');
    expect(
      await prisma.signatureRequest.count({
        where: { workshop_estimate_version_id: versionId },
      }),
    ).toBe(0);
  });

  it('WHEN a request for a sent version is created twice with one Idempotency-Key THEN the same request is returned', async () => {
    const orderId = await createOrder();
    const versionId = await draftVersion(orderId);
    await sendWith(versionId, {}).expect(200);
    const url = `/api/workshop/estimates/${versionId}/signature-requests`;
    const key = randomUUID();

    const first = await api()
      .post(url)
      .set(as('OWNER'))
      .set('Idempotency-Key', key)
      .send({ channel: 'TABLET', clientId: TABLET_ID })
      .expect(201);
    const second = await api()
      .post(url)
      .set(as('OWNER'))
      .set('Idempotency-Key', key)
      .send({ channel: 'TABLET', clientId: TABLET_ID });

    expect(second.body.id).toBe(first.body.id);
    const list = await api().get(url).set(as('SALES')).expect(200);
    expect(list.body).toHaveLength(1);
    // A second open request for the same version is refused.
    const other = await api()
      .post(url)
      .set(as('OWNER'))
      .send({ channel: 'TABLET', clientId: TABLET_ID })
      .expect(409);
    expect(other.body.code).toBe('SIGNATURE_REQUEST_OPEN');
  });

  it('WHEN no autosign connection is set up THEN the send is refused with 422 AUTOSIGN_NOT_CONFIGURED', async () => {
    const orderId = await createOrder();
    const versionId = await draftVersion(orderId);
    await prisma.autosignConnection.update({
      where: { id: connection.id },
      data: { enabled: false },
    });
    try {
      const res = await sendWith(versionId, tabletSend).expect(422);
      expect(res.body.code).toBe('AUTOSIGN_NOT_CONFIGURED');
    } finally {
      await prisma.autosignConnection.update({
        where: { id: connection.id },
        data: { enabled: true },
      });
    }
    expect(
      (
        await prisma.workshopEstimateVersion.findFirstOrThrow({
          where: { id: versionId },
        })
      ).status,
    ).toBe('DRAFT');
  });

  it('WHEN the archived PDF failed THEN the request is FAILED with ESTIMATE_PDF_FAILED', async () => {
    const orderId = await createOrder();
    const versionId = await draftVersion(orderId);
    await sendWith(versionId, tabletSend).expect(200);
    const created = await openRequest(versionId);
    await prisma.workshopEstimateVersion.updateMany({
      where: { id: versionId },
      data: { pdf_generated_at: null, pdf_generation_error: 'render failed' },
    });
    await prisma.signatureRequest.update({
      where: { id: created.id },
      data: { next_dispatch_at: new Date(Date.now() - 1000) },
    });

    await asWorker(() =>
      app.get(SignatureDispatchService).dispatch(created.id, tenantA.tenantId),
    );

    const failed = await openRequest(versionId);
    expect(failed.status).toBe('FAILED');
    expect(failed.last_error_type).toBe('ESTIMATE_PDF_FAILED');
    expect(provider.pushToClient).not.toHaveBeenCalled();
  });

  it('WHEN the order is cancelled with an open request THEN it is CANCELLED and a later signature is not applied (AUT-3873)', async () => {
    const { orderId, versionId, requestId, folderId } =
      await sentTabletVersion();

    await api()
      .post(`/api/workshop/orders/${orderId}/cancel`)
      .send({ reason: 'DUPLICATE' })
      .set(as('OWNER'))
      .expect(200);

    expect(await openRequest(versionId)).toMatchObject({
      id: requestId,
      status: 'CANCELLED',
      cancel_reason: 'ESTIMATE_EXPIRED',
    });
    provider.fetchStatus.mockResolvedValue(observation(folderId, 'PENDING'));
    await sync([observation(folderId, 'SIGNED', new Date())]);
    expect(
      await prisma.workshopEstimateApproval.count({
        where: { workshop_estimate_version_id: versionId },
      }),
    ).toBe(0);
  });

  it('WHEN the order is invoiced before the signature arrives THEN nothing is approved (AUT-3873)', async () => {
    const { orderId, versionId, folderId } = await sentTabletVersion();
    await prisma.workshopOrder.updateMany({
      where: { id: orderId },
      data: { status: 'INVOICED' },
    });
    provider.fetchStatus.mockResolvedValue(observation(folderId, 'PENDING'));

    await sync([observation(folderId, 'SIGNED', new Date())]);

    expect((await openRequest(versionId)).status).toBe('CANCELLED');
    expect(
      await prisma.workshopEstimateApproval.count({
        where: { workshop_estimate_version_id: versionId },
      }),
    ).toBe(0);
    expect(await decidedEvents(versionId)).toBe(0);
  });

  it('WHEN an advisor decides another channel THEN the open request is CANCELLED ESTIMATE_DECIDED and a later signature is not applied', async () => {
    const { versionId, requestId, folderId } = await sentTabletVersion();

    await api()
      .post(`/api/workshop/estimates/${versionId}/approve-advisor`)
      .set(as('OWNER'))
      .send({
        decision: 'APPROVED',
        channel: 'PHONE',
        amount_quoted_gross: '192.00',
        note: 'Telefonisch bestätigt, Kunde möchte Termin am Freitag.',
      })
      .expect(201);

    expect(
      await prisma.signatureRequest.findFirstOrThrow({
        where: { id: requestId },
      }),
    ).toMatchObject({ status: 'CANCELLED', cancel_reason: 'ESTIMATE_DECIDED' });
    provider.fetchStatus.mockResolvedValue(observation(folderId, 'PENDING'));
    await sync([observation(folderId, 'SIGNED', new Date())]);
    const approvals = await prisma.workshopEstimateApproval.findMany({
      where: { workshop_estimate_version_id: versionId },
    });
    expect(approvals).toHaveLength(1);
    expect(approvals[0].channel).toBe('PHONE');
    expect(await decidedEvents(versionId)).toBe(1);
  });

  it('WHEN a request is withdrawn or replaced THEN it is WITHDRAWN / REPLACED and the replacement is a new request', async () => {
    const { versionId, requestId } = await sentTabletVersion();

    const replaced = await api()
      .post(`/api/signature-requests/${requestId}/replace`)
      .set(as('ADMIN'))
      .send({ channel: 'TABLET', clientId: OTHER_TABLET_ID })
      .expect(201);
    expect(replaced.body.id).not.toBe(requestId);
    expect(
      (
        await prisma.signatureRequest.findFirstOrThrow({
          where: { id: requestId },
        })
      ).cancel_reason,
    ).toBe('REPLACED');

    const withdrawn = await api()
      .post(`/api/signature-requests/${replaced.body.id as string}/withdraw`)
      .set(as('SALES'))
      .expect(200);
    expect(withdrawn.body.status).toBe('CANCELLED');
    expect(
      (
        await prisma.signatureRequest.findFirstOrThrow({
          where: { id: replaced.body.id as string },
        })
      ).cancel_reason,
    ).toBe('WITHDRAWN');
    await api()
      .post(`/api/signature-requests/${replaced.body.id as string}/withdraw`)
      .set(as('TECH'))
      .expect(403);
    expect(await decidedEvents(versionId)).toBe(0);
  });

  it('WHEN a signing link is reminded THEN the mail is queued once and a second reminder within 24 h is refused', async () => {
    const orderId = await createOrder();
    const versionId = await draftVersion(orderId);
    await sendWith(versionId, { signature: { channel: 'LINK_EMAIL' } }).expect(
      200,
    );
    const created = await openRequest(versionId);
    const sent = await dispatch(created.id, versionId);
    expect(sent.status).toBe('SENT');
    const queued = () =>
      prisma.notificationOutbox.count({
        where: {
          tenant_id: tenantA.tenantId,
          event_type: 'CUSTOMER_ESTIMATE_SIGNATURE_LINK',
        },
      });
    const before = await queued();
    expect(before).toBeGreaterThanOrEqual(1);
    // The 24 h throttle counts from the last reminder; set it by hand to a time long ago.
    await prisma.signatureRequest.update({
      where: { id: sent.id },
      data: { last_reminded_at: new Date(Date.now() - 25 * HOUR) },
    });

    await api()
      .post(`/api/signature-requests/${sent.id}/remind`)
      .set(as('SALES'))
      .expect(200);
    expect(await queued()).toBe(before + 1);

    const again = await api()
      .post(`/api/signature-requests/${sent.id}/remind`)
      .set(as('SALES'))
      .expect(409);
    expect(again.body.code).toBe('SIGNATURE_REMINDER_TOO_SOON');
    expect(await queued()).toBe(before + 1);
  });

  it('WHEN another tenant calls the routes THEN it gets 404 and nothing changes', async () => {
    const { versionId, requestId } = await sentTabletVersion();
    const other = { Authorization: bearers.OWNER_B };

    await api()
      .get(`/api/workshop/estimates/${versionId}/signature-requests`)
      .set(other)
      .expect(404);
    await api()
      .post(`/api/workshop/estimates/${versionId}/signature-requests`)
      .set(other)
      .send({ channel: 'TABLET', clientId: TABLET_ID })
      .expect(404);
    await api()
      .post(`/api/signature-requests/${requestId}/withdraw`)
      .set(other)
      .expect(404);
    await api()
      .get(`/api/signature-requests/${requestId}/signed-document`)
      .set(other)
      .expect(404);
    expect((await openRequest(versionId)).status).toBe('SENT');
  });
});
