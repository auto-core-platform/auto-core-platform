import { createHash, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { jest } from '@jest/globals';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
import { stampProofChainRetainUntil } from '../src/customer-consent/customer-consent-retention.helpers.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { RequestContextService } from '../src/common/services/request-context.service.js';
import { SignatureEvidenceRetentionService } from '../src/signature/signature-evidence-retention.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { createInMemoryPdfArchive } from './support/in-memory-pdf-archive.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

const KIND = 'CUSTOMER_PRIVACY_DECLARATION' as const;
const PDF = Buffer.from('%PDF-1.7 privacy declaration fixture');
const SCAN = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3, 4]);

const MANIFEST = [
  {
    pdf_field: 'consent_service_email',
    kind: 'CONSENT',
    purpose: 'SERVICE_REMINDER',
    channel: 'EMAIL',
    required: false,
    text_snapshot: 'Service-Erinnerungen per E-Mail.',
  },
  {
    pdf_field: 'consent_seasonal_post',
    kind: 'CONSENT',
    purpose: 'SEASONAL_OFFERS',
    channel: 'POST',
    required: false,
    text_snapshot: 'Saisonale Angebote per Post.',
  },
];

/** A day `days` before today (UTC), so no date in this suite goes stale. */
const daysAgo = (days: number) =>
  new Date(Date.now() - days * 86_400_000).toISOString().slice(0, 10);

describe('customer privacy declaration signed on paper (e2e, AUT-2833)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantA: TestTenantResult;
  let tenantB: TestTenantResult;
  let adminA: string;
  let adminB: string;
  let salesA: string;
  let techA: string;
  let accountingA: string;
  let entityA: string;
  let siteA: string;
  let templateA: string;
  let oldVersionA: string;
  let versionA: string;
  let draftVersionA: string;
  const storage = createInMemoryPdfArchive('e2e-privacy-paper');
  const stream = jest.fn(async (params: { key: string }) => {
    const { Readable } = await import('node:stream');
    const stored = storage.objectsByKey.get(params.key)?.[0];
    return { stream: Readable.from(stored?.body ?? Buffer.alloc(0)) };
  });

  const deleteArchiveObject = async (params: { key: string }) => {
    storage.objectsByKey.delete(params.key);
  };

  let previousBucket: string | undefined;

  beforeAll(async () => {
    process.env.SECRET_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
    previousBucket = process.env.INVOICE_PDF_BUCKET;
    process.env.INVOICE_PDF_BUCKET = 'e2e-privacy-paper';
    app = await createE2eApp(
      (builder) =>
        builder
          .overrideProvider(PdfStorage)
          .useValue({ ...storage, getPdfStream: stream, deleteArchiveObject }),
      { productionErrorFilter: true },
    );
    basePrisma = app.get(PrismaService);
    const authService = app.get(AuthService);
    tenantA = await createTestTenant(basePrisma, 'ppaper-a');
    tenantB = await createTestTenant(basePrisma, 'ppaper-b');
    adminA = `Bearer ${createTestAuthToken(authService, tenantA)}`;
    adminB = `Bearer ${createTestAuthToken(authService, tenantB)}`;
    salesA = await createMemberBearer(
      basePrisma,
      authService,
      tenantA,
      'SALES',
    );
    techA = await createMemberBearer(basePrisma, authService, tenantA, 'TECH');
    accountingA = await createMemberBearer(
      basePrisma,
      authService,
      tenantA,
      'ACCOUNTING',
    );
    prisma = createTenantAwarePrisma(basePrisma, tenantA.tenantId);
    siteA = await resolveTestMainSiteId(basePrisma, tenantA.tenantId);
    entityA = (
      await prisma.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenantA.tenantId },
        select: { id: true },
      })
    ).id;
    const salesUser = await basePrisma.user.findFirstOrThrow({
      where: { email: `sales-${tenantA.tenantId}@example.com` },
      select: { id: true },
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenantA.tenantId,
        user_id: salesUser.id,
        site_id: siteA,
        is_active: true,
      },
    });
    await basePrisma.user.update({
      where: { id: salesUser.id },
      data: {
        active_site_id: siteA,
        firstName: 'Sabine',
        lastName: 'Berger',
      },
    });
    templateA = (
      await prisma.privacyDeclarationTemplate.create({
        data: {
          tenant_id: tenantA.tenantId,
          legal_entity_id: entityA,
          customer_type: 'PRIVATE',
        },
      })
    ).id;
    oldVersionA = (await version(1, 'RETIRED')).id;
    versionA = (await version(2, 'PUBLISHED')).id;
    draftVersionA = (await version(3, 'DRAFT')).id;
  });

  afterAll(async () => {
    for (const tenant of [tenantA, tenantB]) {
      await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    }
    await teardownTestApp(app, basePrisma);
    if (previousBucket === undefined) delete process.env.INVOICE_PDF_BUCKET;
    else process.env.INVOICE_PDF_BUCKET = previousBucket;
  });

  function version(
    versionNumber: number,
    status: 'DRAFT' | 'PUBLISHED' | 'RETIRED',
  ) {
    return prisma.privacyDeclarationTemplateVersion.create({
      data: {
        tenant_id: tenantA.tenantId,
        template_id: templateA,
        version_number: versionNumber,
        status,
        notice_text_version: `paper-v${versionNumber}`,
        consent_text_version: `paper-v${versionNumber}`,
        pdf_file_name: 'dse.pdf',
        pdf_size_bytes: PDF.length,
        pdf_sha256: createHash('sha256').update(PDF).digest('hex'),
        pdf_bytes: PDF,
        field_manifest: MANIFEST,
        published_at: status === 'DRAFT' ? null : new Date(),
        retired_at: status === 'RETIRED' ? new Date() : null,
      },
    });
  }

  let customerSeq = 0;

  const newCustomer = () =>
    prisma.customer.create({
      data: {
        tenant_id: tenantA.tenantId,
        first_name: 'Erika',
        last_name: 'Muster',
        email: `paper-${++customerSeq}-${tenantA.tenantId}@example.com`,
        type: 'PRIVATE',
      },
    });

  type Paper = {
    templateVersionId?: string;
    signedOn?: string;
    granted?: string[];
    file?: Buffer | null;
  };

  function record(customerId: string, bearer: string, paper: Paper = {}) {
    const call = request(app.getHttpServer())
      .post(`/api/customers/${customerId}/privacy-declarations/paper`)
      .set('Authorization', bearer)
      .field('controllerLegalEntityId', entityA)
      .field('templateVersionId', paper.templateVersionId ?? versionA)
      .field('signedOn', paper.signedOn ?? daysAgo(1));
    for (const key of paper.granted ?? []) call.field('granted', key);
    if (paper.file !== null) {
      call.attach('file', paper.file ?? SCAN, 'unterschrieben.jpg');
    }
    return call;
  }

  const get = (path: string, bearer: string) =>
    request(app.getHttpServer()).get(path).set('Authorization', bearer);

  const ledger = (customerId: string) =>
    prisma.customerConsent.findMany({
      where: { tenant_id: tenantA.tenantId, customer_id: customerId },
      orderBy: [{ purpose: 'asc' }, { sequence: 'asc' }],
    });

  const receipts = (customerId: string) =>
    prisma.customerPrivacyNoticeReceipt.findMany({
      where: { tenant_id: tenantA.tenantId, customer_id: customerId },
    });

  it('WHEN a paper signature is recorded without any autosign connection THEN receipt, scan, version, date, person and consents are stored', async () => {
    const customer = await newCustomer();
    const signedOn = daysAgo(400);

    const response = await record(customer.id, salesA, {
      signedOn,
      granted: ['SERVICE_REMINDER:EMAIL'],
    });

    expect(response.status).toBe(201);
    const [state] = response.body.controllers;
    expect(state.receipts).toHaveLength(1);
    expect(state.receipts[0]).toMatchObject({
      source: 'PAPER',
      noticeTextVersion: 'paper-v2',
      deliveryChannel: null,
      signatureRequestId: null,
      recordedByName: 'Sabine Berger',
      suppliedAt: `${signedOn}T12:00:00.000Z`,
    });
    const [receipt] = await receipts(customer.id);
    expect(receipt).toMatchObject({
      tenant_id: tenantA.tenantId,
      paper_filename: 'unterschrieben.jpg',
      paper_content_type: 'image/jpeg',
      paper_sha256: createHash('sha256').update(SCAN).digest('hex'),
      retain_until: null,
    });
    expect(receipt.paper_storage_key).toContain(tenantA.tenantId);
    const events = await ledger(customer.id);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      purpose: 'SERVICE_REMINDER',
      status: 'GRANTED',
      source: 'PAPER',
      signature_request_id: null,
      text_version: 'paper-v2',
      text_snapshot: 'Service-Erinnerungen per E-Mail.',
    });
    expect(events[0].actor_member_id).not.toBeNull();

    const document = await get(
      `/api/customers/${customer.id}/privacy-declarations/receipts/${receipt.id}/document`,
      salesA,
    ).responseType('blob');
    expect(document.status).toBe(200);
    expect(document.headers['content-type']).toContain('image/jpeg');
    expect(document.body).toEqual(SCAN);
  });

  it('WHEN the last paper consent is withdrawn THEN the paper receipt gets its retention date', async () => {
    const customer = await newCustomer();
    await record(customer.id, adminA, {
      granted: ['SERVICE_REMINDER:EMAIL'],
    }).expect(201);
    const [event] = await ledger(customer.id);
    await prisma.customerConsent.create({
      data: {
        id: randomUUID(),
        tenant_id: tenantA.tenantId,
        controller_legal_entity_id: entityA,
        customer_id: customer.id,
        channel: 'EMAIL',
        purpose: 'SERVICE_REMINDER',
        status: 'REVOKED',
        sequence: event.sequence + 1,
        occurred_at: new Date(),
        source: 'PROFILE',
      },
    });

    await prisma.$transaction((tx) =>
      stampProofChainRetainUntil(tx, {
        tenantId: tenantA.tenantId,
        controllerLegalEntityId: entityA,
        customerId: customer.id,
        channel: 'EMAIL',
        purposes: ['SERVICE_REMINDER'],
        cessationAt: new Date(),
      }),
    );

    const [receipt] = await receipts(customer.id);
    expect(receipt.retain_until).not.toBeNull();
  });

  it('WHEN the customer decided after the paper date THEN that choice stays and the receipt says so', async () => {
    const customer = await newCustomer();
    await prisma.customerConsent.create({
      data: {
        id: randomUUID(),
        tenant_id: tenantA.tenantId,
        controller_legal_entity_id: entityA,
        customer_id: customer.id,
        channel: 'POST',
        purpose: 'SEASONAL_OFFERS',
        status: 'REVOKED',
        sequence: 1,
        occurred_at: new Date(Date.now() - 2 * 86_400_000),
        source: 'PROFILE',
      },
    });

    const response = await record(customer.id, adminA, {
      signedOn: daysAgo(30),
      granted: ['SEASONAL_OFFERS:POST'],
    });

    expect(response.status).toBe(201);
    expect(response.body.controllers[0].receipts[0].fields).toContainEqual({
      purpose: 'SEASONAL_OFFERS',
      channel: 'POST',
      outcome: 'NOT_APPLIED_NEWER_CHOICE',
    });
    expect(await ledger(customer.id)).toHaveLength(1);
  });

  const revoked = (customerId: string, occurredAt: Date) =>
    prisma.customerConsent.create({
      data: {
        id: randomUUID(),
        tenant_id: tenantA.tenantId,
        controller_legal_entity_id: entityA,
        customer_id: customerId,
        channel: 'POST',
        purpose: 'SEASONAL_OFFERS',
        status: 'REVOKED',
        sequence: 1,
        occurred_at: occurredAt,
        source: 'PROFILE',
      },
    });

  // A summer day in Vienna (UTC+2) of last year: 00:30 the next night is still the signing day in UTC.
  const summer = `${new Date().getUTCFullYear() - 1}-07-01`;

  it.each([
    ['after midnight', `${summer}T22:30:00.000Z`],
    ['on the signing day itself', `${summer}T07:00:00.000Z`],
  ])(
    'WHEN the customer withdrew %s THEN the paper does not grant again',
    async (_label, at) => {
      const customer = await newCustomer();
      await revoked(customer.id, new Date(at));

      const response = await record(customer.id, adminA, {
        signedOn: summer,
        granted: ['SEASONAL_OFFERS:POST'],
      });

      expect(response.status).toBe(201);
      expect(response.body.controllers[0].receipts[0].fields).toContainEqual({
        purpose: 'SEASONAL_OFFERS',
        channel: 'POST',
        outcome: 'NOT_APPLIED_NEWER_CHOICE',
      });
      expect(await ledger(customer.id)).toHaveLength(1);
    },
  );

  it('WHEN the customer was erased THEN no scan is stored and nothing is recorded', async () => {
    const customer = await newCustomer();
    await prisma.auditLog.create({
      data: {
        tenant_id: tenantA.tenantId,
        entity_type: 'Customer',
        entity_id: customer.id,
        action: 'UPDATE',
        actor_type: 'SYSTEM',
        source: 'GDPR_ERASURE',
      },
    });
    const storedBefore = storage.objectsByKey.size;

    const response = await record(customer.id, adminA, {
      granted: ['SERVICE_REMINDER:EMAIL'],
    });

    expect(response.status).toBe(409);
    expect(response.body.code).toBe('SIGNATURE_CUSTOMER_ERASED');
    expect(storage.objectsByKey.size).toBe(storedBefore);
    expect(await receipts(customer.id)).toHaveLength(0);
    expect(await ledger(customer.id)).toHaveLength(0);
  });

  const purge = (now: Date) =>
    app
      .get(RequestContextService)
      .runAsWorker(
        tenantA.tenantId,
        () =>
          app
            .get(SignatureEvidenceRetentionService)
            .purgeForTenant(tenantA.tenantId, now),
        { workerId: 'autosign-evidence-purge' },
      );

  const inYears = (years: number) =>
    new Date(Date.now() + years * 366 * 86_400_000);

  it('WHEN the proof of a paper signature has expired THEN the scan is deleted once and the receipt stays', async () => {
    const customer = await newCustomer();
    const scan = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9, 1]);
    // Older than the retention period and without a consent: not due on its first night.
    await record(customer.id, adminA, {
      signedOn: daysAgo(3650),
      file: scan,
    }).expect(201);
    const [before] = await receipts(customer.id);
    const key = before.paper_storage_key ?? '';

    await purge(new Date());
    expect(storage.objectsByKey.has(key)).toBe(true);

    await prisma.customerPrivacyNoticeReceipt.updateMany({
      where: { tenant_id: tenantA.tenantId, id: before.id },
      data: { legal_hold: true },
    });
    await purge(inYears(10));
    expect(storage.objectsByKey.has(key)).toBe(true);
    await prisma.customerPrivacyNoticeReceipt.updateMany({
      where: { tenant_id: tenantA.tenantId, id: before.id },
      data: { legal_hold: false },
    });

    await purge(inYears(10));

    expect(storage.objectsByKey.has(key)).toBe(false);
    const [after] = await receipts(customer.id);
    expect(after).toMatchObject({
      paper_storage_bucket: null,
      paper_storage_key: null,
      paper_filename: null,
      paper_content_type: null,
      paper_sha256: before.paper_sha256,
      recorded_by_user_id: before.recorded_by_user_id,
    });
    expect(after.paper_purged_at).not.toBeNull();
    expect(
      await prisma.auditLog.count({
        where: {
          tenant_id: tenantA.tenantId,
          entity_type: 'CustomerPrivacyNoticeReceipt',
          entity_id: before.id,
        },
      }),
    ).toBe(1);
    await get(
      `/api/customers/${customer.id}/privacy-declarations/receipts/${before.id}/document`,
      adminA,
    ).expect(404);
  });

  it('WHEN a consent from the paper is still active THEN its scan is kept', async () => {
    const customer = await newCustomer();
    const scan = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9, 2]);
    await record(customer.id, adminA, {
      granted: ['SERVICE_REMINDER:EMAIL'],
      file: scan,
    }).expect(201);
    const [receipt] = await receipts(customer.id);
    await prisma.customerPrivacyNoticeReceipt.updateMany({
      where: { tenant_id: tenantA.tenantId, id: receipt.id },
      data: { retain_until: new Date(Date.now() - 86_400_000) },
    });

    await purge(new Date());

    expect(storage.objectsByKey.has(receipt.paper_storage_key ?? '')).toBe(
      true,
    );
  });

  it('WHEN the customer is merged into another THEN receipt, scan and consent move with them', async () => {
    const source = await newCustomer();
    const target = await newCustomer();
    await record(source.id, adminA, {
      granted: ['SERVICE_REMINDER:EMAIL'],
      file: Buffer.from([0xff, 0xd8, 0xff, 0xe0, 9, 9, 3]),
    }).expect(201);
    const [receipt] = await receipts(source.id);

    await request(app.getHttpServer())
      .post(`/api/customers/${source.id}/merge`)
      .set('Authorization', adminA)
      .send({ targetCustomerId: target.id, fieldSources: {} })
      .expect(200);

    expect((await receipts(target.id)).map((row) => row.id)).toEqual([
      receipt.id,
    ]);
    expect(await ledger(target.id)).toHaveLength(1);
    await get(
      `/api/customers/${target.id}/privacy-declarations/receipts/${receipt.id}/document`,
      adminA,
    ).expect(200);
  });

  it('WHEN anything else tries to drop the scan THEN the database refuses', async () => {
    const customer = await newCustomer();
    await record(customer.id, adminA).expect(201);
    const [receipt] = await receipts(customer.id);

    await expect(
      prisma.customerPrivacyNoticeReceipt.updateMany({
        where: { tenant_id: tenantA.tenantId, id: receipt.id },
        data: { paper_storage_key: null },
      }),
    ).rejects.toThrow();
  });

  it('WHEN an autosign request is open and the connection is paused THEN the paper replaces the request', async () => {
    const customer = await newCustomer();
    const connection = await prisma.autosignConnection.create({
      data: {
        tenant_id: tenantA.tenantId,
        legal_entity_id: entityA,
        base_url: 'https://autosign.example.com',
        api_user_id: 'acp-user',
        api_key_envelope: 'envelope:test',
        enabled: false,
        enabled_kinds: [KIND],
      },
    });
    const open = await prisma.signatureRequest.create({
      data: {
        tenant_id: tenantA.tenantId,
        site_id: siteA,
        legal_entity_id: entityA,
        connection_id: connection.id,
        kind: KIND,
        customer_id: customer.id,
        privacy_template_version_id: versionA,
        channel: 'LINK_HANDOUT',
        status: 'SENT',
        external_folder_id: randomUUID(),
        document_sha256: createHash('sha256').update(PDF).digest('hex'),
        sent_at: new Date(),
      },
    });

    await record(customer.id, adminA).expect(201);

    const after = await prisma.signatureRequest.findFirstOrThrow({
      where: { tenant_id: tenantA.tenantId, id: open.id },
    });
    expect(after).toMatchObject({
      status: 'CANCELLED',
      cancel_reason: 'REPLACED',
    });
  });

  it('WHEN a signed paper belongs to an earlier version THEN that Fassung is recorded', async () => {
    const customer = await newCustomer();

    const response = await record(customer.id, adminA, {
      templateVersionId: oldVersionA,
    });

    expect(response.status).toBe(201);
    expect(response.body.controllers[0].receipts[0].noticeTextVersion).toBe(
      'paper-v1',
    );
    expect(
      response.body.controllers[0].paperVersions.map(
        (entry: { noticeTextVersion: string }) => entry.noticeTextVersion,
      ),
    ).toEqual(['paper-v2', 'paper-v1']);
  });

  it('WHEN file or date are missing or wrong THEN nothing is saved', async () => {
    const customer = await newCustomer();

    const noFile = await record(customer.id, adminA, { file: null });
    expect(noFile.status).toBe(400);
    expect(noFile.body.code).toBe('PURCHASE_DOCUMENT_REQUIRED');
    const noDate = await record(customer.id, adminA, { signedOn: '' });
    expect(noDate.status).toBe(400);
    const future = await record(customer.id, adminA, { signedOn: daysAgo(-3) });
    expect(future.body.code).toBe('PRIVACY_PAPER_DATE_INVALID');
    const text = await record(customer.id, adminA, {
      file: Buffer.from('plain text'),
    });
    expect(text.status).toBe(415);
    expect(text.body.code).toBe('PRIVACY_PAPER_TYPE_UNSUPPORTED');
    const unknown = await record(customer.id, adminA, {
      granted: ['NEWSLETTER:EMAIL'],
    });
    expect(unknown.body.code).toBe('PRIVACY_PAPER_UNKNOWN_CONSENT');
    const draft = await record(customer.id, adminA, {
      templateVersionId: draftVersionA,
    });
    expect(draft.status).toBe(409);

    expect(await receipts(customer.id)).toHaveLength(0);
    expect(await ledger(customer.id)).toHaveLength(0);
  });

  it('WHEN the same scan is sent again THEN it is refused and nothing is doubled', async () => {
    const customer = await newCustomer();
    await record(customer.id, adminA, {
      granted: ['SEASONAL_OFFERS:POST'],
    }).expect(201);

    const again = await record(customer.id, adminA, {
      granted: ['SEASONAL_OFFERS:POST'],
    });

    expect(again.status).toBe(409);
    expect(again.body.code).toBe('PRIVACY_PAPER_ALREADY_RECORDED');
    expect(await receipts(customer.id)).toHaveLength(1);
    expect(await ledger(customer.id)).toHaveLength(1);
  });

  it('WHEN the template is printed THEN the published PDF is returned', async () => {
    const customer = await newCustomer();

    const response = await get(
      `/api/customers/${customer.id}/privacy-declarations/template-pdf?controller_legal_entity_id=${entityA}`,
      salesA,
    ).responseType('blob');

    expect(response.status).toBe(200);
    expect(response.headers['content-type']).toContain('application/pdf');
    expect(response.body).toEqual(PDF);
  });

  it('WHEN a role without the consent permissions or another tenant calls the routes THEN it is refused', async () => {
    const customer = await newCustomer();
    await record(customer.id, adminA).expect(201);
    const [receipt] = await receipts(customer.id);
    const base = `/api/customers/${customer.id}/privacy-declarations`;
    const paths = [
      `${base}/template-pdf?controller_legal_entity_id=${entityA}`,
      `${base}/receipts/${receipt.id}/document`,
    ];

    for (const bearer of [techA, accountingA]) {
      expect((await record(customer.id, bearer)).status).toBe(403);
      for (const path of paths) {
        expect((await get(path, bearer)).status).toBe(403);
      }
    }
    expect((await record(customer.id, adminB)).status).toBe(404);
    expect((await get(paths[1], adminB)).status).toBe(404);
  });
});
