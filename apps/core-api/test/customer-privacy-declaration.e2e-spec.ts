import { createHash, randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import { jest } from '@jest/globals';
import { stampProofChainRetainUntil } from '../src/customer-consent/customer-consent-retention.helpers.js';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrivacyDeclarationSignatureHandler } from '../src/customer-privacy-declaration/privacy-declaration-signature.handler.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import type { SignatureEvidence } from '../src/signature/signature-subject-handler.js';
import { SignatureSubjectHandlerRegistry } from '../src/signature/signature-subject-handler.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
  type TestTenantResult,
} from './tenant-test-utils.js';
import {
  addSalesSiteMembership,
  createSecretsE2eApp,
  firstLegalEntityId,
  teardownTenants,
} from './helpers/consent-e2e-setup.js';

jest.setTimeout(60000);

const KIND = 'CUSTOMER_PRIVACY_DECLARATION' as const;
const SERVICE_FIELD = 'consent_service_email';
const NEWSLETTER_FIELD = 'consent_newsletter_email';
const SEASONAL_FIELD = 'consent_seasonal_post';
const PDF = Buffer.from('%PDF-1.7 privacy declaration fixture');

const MANIFEST = [
  {
    pdf_field: SERVICE_FIELD,
    kind: 'CONSENT',
    purpose: 'SERVICE_REMINDER',
    channel: 'EMAIL',
    required: false,
    text_snapshot: 'Ich willige in Service-Erinnerungen per E-Mail ein.',
  },
  {
    pdf_field: NEWSLETTER_FIELD,
    kind: 'CONSENT',
    purpose: 'NEWSLETTER',
    channel: 'EMAIL',
    required: false,
    text_snapshot: 'Ich willige in den Newsletter per E-Mail ein.',
  },
  {
    pdf_field: SEASONAL_FIELD,
    kind: 'CONSENT',
    purpose: 'SEASONAL_OFFERS',
    channel: 'POST',
    required: false,
    text_snapshot: 'Ich willige in saisonale Angebote per Post ein.',
  },
  {
    pdf_field: 'ACP~Customer~Name',
    kind: 'PREFILL',
    required: false,
    text_snapshot: '',
  },
];

type Fixture = {
  customerId: string;
  requestId: string;
  versionId: string;
  sentAt: Date;
  signedAt: Date;
};

describe('customer privacy declaration signature (e2e, AUT-2734)', () => {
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
  let connectionA: string;
  let versionA: string;
  let handler: PrivacyDeclarationSignatureHandler;

  beforeAll(async () => {
    app = await createSecretsE2eApp();
    basePrisma = app.get(PrismaService);
    const authService = app.get(AuthService);
    handler = app.get(PrivacyDeclarationSignatureHandler);
    tenantA = await createTestTenant(basePrisma, 'pdecl-a');
    tenantB = await createTestTenant(basePrisma, 'pdecl-b');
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
    entityA = await firstLegalEntityId(prisma, tenantA.tenantId);
    const salesUserId = await addSalesSiteMembership(
      basePrisma,
      prisma,
      tenantA.tenantId,
      siteA,
    );
    await basePrisma.user.update({
      where: { id: salesUserId },
      data: { active_site_id: siteA },
    });
    connectionA = (
      await prisma.autosignConnection.create({
        data: {
          tenant_id: tenantA.tenantId,
          legal_entity_id: entityA,
          base_url: 'https://autosign.example.com',
          api_user_id: 'acp-user',
          api_key_envelope: 'envelope:test',
          enabled: true,
          enabled_kinds: [KIND],
          avv_confirmed_at: new Date(),
        },
      })
    ).id;
    const template = await prisma.privacyDeclarationTemplate.create({
      data: {
        tenant_id: tenantA.tenantId,
        legal_entity_id: entityA,
        customer_type: 'PRIVATE',
      },
    });
    versionA = (
      await publishedVersion(template.id, 1, { requires_resign: false })
    ).id;
  });

  afterAll(async () => {
    await teardownTenants(app, basePrisma, [tenantA, tenantB]);
  });

  function publishedVersion(
    templateId: string,
    versionNumber: number,
    extra: { requires_resign?: boolean; status?: 'PUBLISHED' | 'RETIRED' } = {},
  ) {
    const status = extra.status ?? 'PUBLISHED';
    return prisma.privacyDeclarationTemplateVersion.create({
      data: {
        tenant_id: tenantA.tenantId,
        template_id: templateId,
        version_number: versionNumber,
        status,
        requires_resign: extra.requires_resign ?? false,
        notice_text_version: `2026-12-v${versionNumber}`,
        consent_text_version: `2026-12-v${versionNumber}`,
        pdf_file_name: 'dse.pdf',
        pdf_size_bytes: PDF.length,
        pdf_sha256: createHash('sha256').update(PDF).digest('hex'),
        pdf_bytes: PDF,
        field_manifest: MANIFEST,
        published_at: new Date(),
        retired_at: status === 'RETIRED' ? new Date() : null,
      },
    });
  }

  let customerSeq = 0;

  async function newCustomer(
    email: string | null = 'kunde',
    type: 'PRIVATE' | 'COMPANY' = 'PRIVATE',
  ) {
    return prisma.customer.create({
      data: {
        tenant_id: tenantA.tenantId,
        first_name: 'Erika',
        last_name: 'Muster',
        company_name: type === 'COMPANY' ? 'Muster KG' : null,
        email: email === null ? null : `${email}-${++customerSeq}@example.com`,
        type,
      },
    });
  }

  const post = (
    customerId: string,
    bearer: string,
    body: Record<string, unknown> = {},
    key?: string,
  ) => {
    const call = request(app.getHttpServer())
      .post(
        `/api/customers/${customerId}/privacy-declarations/signature-requests`,
      )
      .set('Authorization', bearer);
    if (key) call.set('Idempotency-Key', key);
    return call.send({
      controllerLegalEntityId: entityA,
      channel: 'TABLET',
      ...body,
    });
  };

  const get = (customerId: string, bearer: string) =>
    request(app.getHttpServer())
      .get(`/api/customers/${customerId}/privacy-declarations`)
      .set('Authorization', bearer);

  /** A SIGNED request as the core hands it to the handler, with times derived from "now". */
  async function signedFixture(
    email: string | null = 'kunde',
    version: { id: string; type: 'PRIVATE' | 'COMPANY' } = {
      id: versionA,
      type: 'PRIVATE',
    },
  ): Promise<Fixture> {
    const customer = await newCustomer(email, version.type);
    const now = Date.now();
    const sentAt = new Date(now - 60 * 60 * 1000);
    const signedAt = new Date(now - 30 * 60 * 1000);
    const id = randomUUID();
    await prisma.signatureRequest.create({
      data: {
        id,
        tenant_id: tenantA.tenantId,
        site_id: siteA,
        legal_entity_id: entityA,
        connection_id: connectionA,
        kind: KIND,
        customer_id: customer.id,
        privacy_template_version_id: version.id,
        channel: 'TABLET',
        status: 'SIGNED',
        external_folder_id: id,
        external_version_id: 'folder-version-1',
        document_sha256: createHash('sha256').update(PDF).digest('hex'),
        sent_at: sentAt,
        signed_at: signedAt,
        signing_location: 'Wien',
      },
    });
    return {
      customerId: customer.id,
      requestId: id,
      versionId: version.id,
      sentAt,
      signedAt,
    };
  }

  function evidenceFor(
    fixture: Fixture,
    fields: Record<string, string>,
    overrides: Record<string, string> = {},
  ): SignatureEvidence {
    const control = {
      'ACP~RequestId': fixture.requestId,
      'ACP~TemplateVersionId': fixture.versionId,
      'ACP~ControllerLegalEntityId': entityA,
      ...overrides,
    };
    return {
      signedAt: fixture.signedAt,
      signedObservedAt: new Date(),
      signingClientTime: fixture.signedAt,
      signeeName: 'Erika Muster',
      signeeEmail: null,
      signedPdf: {
        bucket: 'bucket',
        key: `signatures/${fixture.requestId}/signed.pdf`,
        generation: '1',
        sha256: 'a'.repeat(64),
      },
      evidence: {
        key: `signatures/${fixture.requestId}/evidence.json`,
        sha256: 'b'.repeat(64),
      },
      formFields: Object.entries({ ...control, ...fields }).map(
        ([key, value]) => ({ key, value }),
      ),
    };
  }

  async function applySigned(fixture: Fixture, evidence: SignatureEvidence) {
    await runWithTenantContext(tenantA.tenantId, () =>
      prisma.$transaction(async (tx) => {
        const current = await tx.signatureRequest.findFirstOrThrow({
          where: { tenant_id: tenantA.tenantId, id: fixture.requestId },
        });
        await handler.applySigned(tx, current, evidence);
      }),
    );
  }

  const ledger = (customerId: string) =>
    prisma.customerConsent.findMany({
      where: { tenant_id: tenantA.tenantId, customer_id: customerId },
      orderBy: [{ purpose: 'asc' }, { sequence: 'asc' }],
    });

  it('registers the handler for privacy declarations at the signature core', () => {
    expect(app.get(SignatureSubjectHandlerRegistry).find(KIND)).toBe(handler);
  });

  describe('POST /customers/:id/privacy-declarations/signature-requests', () => {
    it('WHEN an advisor requests a declaration THEN a PREPARING request for the published version exists', async () => {
      const customer = await newCustomer();
      const res = await post(customer.id, adminA).expect(201);

      expect(res.body).toEqual(
        expect.objectContaining({
          status: 'PREPARING',
          channel: 'TABLET',
          templateVersionId: versionA,
          integrityAlert: false,
        }),
      );
      const row = await prisma.signatureRequest.findFirstOrThrow({
        where: { tenant_id: tenantA.tenantId, id: res.body.id },
      });
      expect(row).toEqual(
        expect.objectContaining({
          kind: KIND,
          customer_id: customer.id,
          legal_entity_id: entityA,
          connection_id: connectionA,
          privacy_template_version_id: versionA,
        }),
      );
    });

    it('WHEN a second request follows THEN the old one is REPLACED and only one stays open', async () => {
      const customer = await newCustomer();
      const first = await post(customer.id, adminA).expect(201);
      const second = await post(customer.id, adminA).expect(201);

      expect(second.body.id).not.toBe(first.body.id);
      const rows = await prisma.signatureRequest.findMany({
        where: { tenant_id: tenantA.tenantId, customer_id: customer.id },
        orderBy: { created_at: 'asc' },
      });
      expect(rows.map((r) => [r.status, r.cancel_reason])).toEqual([
        ['CANCELLED', 'REPLACED'],
        ['PREPARING', null],
      ]);
      expect(rows[1].replaces_request_id).toBe(first.body.id);
    });

    it('WHEN the same Idempotency-Key is sent twice THEN one request exists', async () => {
      const customer = await newCustomer();
      const key = randomUUID();
      const first = await post(customer.id, adminA, {}, key).expect(201);
      const again = await post(customer.id, adminA, {}, key).expect(201);

      expect(again.body.id).toBe(first.body.id);
      expect(
        await prisma.signatureRequest.count({
          where: { tenant_id: tenantA.tenantId, customer_id: customer.id },
        }),
      ).toBe(1);
    });

    it('WHEN a link by email has no recipient THEN 400', async () => {
      const customer = await newCustomer(null);
      const res = await post(customer.id, adminA, {
        channel: 'LINK_EMAIL',
      }).expect(400);

      expect(res.body.message).toContain('recipient email');
    });

    it('WHEN no template is published for the customer type THEN 409', async () => {
      const company = await newCustomer('firma', 'COMPANY');
      const res = await post(company.id, adminA).expect(409);

      expect(res.body.message).toContain('No published privacy declaration');
    });

    it('WHEN Tenant B requests for a customer of Tenant A THEN 404', async () => {
      const customer = await newCustomer();

      await post(customer.id, adminB).expect(404);
    });

    it.each([
      ['SALES', () => salesA, 201],
      ['TECH', () => techA, 403],
      ['ACCOUNTING', () => accountingA, 403],
    ])('role matrix: %s gets %i', async (_role, bearer, status) => {
      const customer = await newCustomer();

      await post(customer.id, bearer()).expect(status);
    });
  });

  describe('GET /customers/:id/privacy-declarations', () => {
    it('WHEN Tenant B reads the declarations of a customer of Tenant A THEN 404', async () => {
      const customer = await newCustomer();

      await get(customer.id, adminB).expect(404);
    });

    it('WHEN TECH reads declarations THEN 403', async () => {
      const customer = await newCustomer();

      await get(customer.id, techA).expect(403);
    });

    it('WHEN the member has a site of entity A only THEN entity B is not listed and asking for it is 403', async () => {
      const customer = await newCustomer();
      const entityB = await prisma.legalEntity.create({
        data: {
          tenant_id: tenantA.tenantId,
          name: 'Muster KG',
          country_iso: 'DE',
          is_active: true,
        },
      });
      try {
        const res = await get(customer.id, salesA).expect(200);
        expect(
          res.body.controllers.map(
            (c: { controllerLegalEntityId: string }) =>
              c.controllerLegalEntityId,
          ),
        ).toEqual([entityA]);

        await request(app.getHttpServer())
          .get(
            `/api/customers/${customer.id}/privacy-declarations?controller_legal_entity_id=${entityB.id}`,
          )
          .set('Authorization', salesA)
          .expect(403);
      } finally {
        await prisma.legalEntity.update({
          where: { id: entityB.id },
          data: { is_active: false },
        });
      }
    });

    it('WHEN nothing was signed THEN the controller shows the published version and no receipt', async () => {
      const customer = await newCustomer();
      const res = await get(customer.id, adminA).expect(200);

      expect(res.body.controllers).toEqual([
        expect.objectContaining({
          controllerLegalEntityId: entityA,
          customerType: 'PRIVATE',
          currentVersion: expect.objectContaining({
            templateVersionId: versionA,
          }),
          newVersionOpen: false,
          receipts: [],
          requests: [],
        }),
      ]);
    });
  });

  describe('the last unsuccessful attempt (AUT-2829)', () => {
    it('WHEN a request failed THEN the read names its error type and no provider code', async () => {
      const customer = await newCustomer();
      const created = await post(customer.id, adminA).expect(201);
      // Not a bare number: the random ids in the response can contain those digits.
      const providerCode = 'PROVIDER-3001';
      await prisma.signatureRequest.update({
        where: { id: created.body.id },
        data: {
          status: 'FAILED',
          last_error_type: 'CLIENT_UNKNOWN',
          last_error_code: providerCode,
        },
      });

      const res = await get(customer.id, adminA).expect(200);

      const [request] = res.body.controllers[0].requests;
      expect(request).toMatchObject({
        status: 'FAILED',
        errorType: 'CLIENT_UNKNOWN',
      });
      expect(JSON.stringify(res.body)).not.toContain(providerCode);
    });
  });

  describe('GET /customers/:id/privacy-declarations without a template for the customer type (AUT-2830)', () => {
    const states = async (customerId: string, bearer: string) =>
      (await get(customerId, bearer).expect(200)).body.controllers;
    const company = () => newCustomer('kunde', 'COMPANY');
    const setConnection = (data: {
      enabled?: boolean;
      enabled_kinds?: (typeof KIND)[];
      paused_at?: Date | null;
      retired_at?: Date | null;
    }) =>
      prisma.autosignConnection.update({
        where: { id: connectionA },
        data,
      });

    afterEach(async () => {
      await setConnection({
        enabled: true,
        enabled_kinds: [KIND],
        paused_at: null,
        retired_at: null,
      });
    });

    it('WHEN autosign signs declarations THEN the controller is listed with no current version, also for SALES and while paused', async () => {
      const customer = await company();
      const expected = [
        expect.objectContaining({
          controllerLegalEntityId: entityA,
          customerType: 'COMPANY',
          currentVersion: null,
          receipts: [],
          requests: [],
        }),
      ];

      expect(await states(customer.id, adminA)).toEqual(expected);
      expect(await states(customer.id, salesA)).toEqual(expected);
      await setConnection({ paused_at: new Date() });
      expect(await states(customer.id, adminA)).toEqual(expected);
    });

    it.each([
      ['is disabled', { enabled: false }],
      ['is retired', { retired_at: new Date() }],
      ['does not sign declarations', { enabled_kinds: [] }],
    ])(
      'WHEN the autosign connection %s THEN no controller is listed',
      async (_name, data) => {
        const customer = await company();
        await setConnection(data);

        expect(await states(customer.id, adminA)).toEqual([]);
      },
    );

    it('WHEN the company has no autosign connection at all THEN no controller is listed', async () => {
      const customer = await prisma.customer.findFirstOrThrow({
        where: { tenant_id: tenantA.tenantId },
        select: { id: true },
      });
      const other = await createTestTenant(basePrisma, 'pdecl-none');
      try {
        const otherPrisma = createTenantAwarePrisma(basePrisma, other.tenantId);
        const otherCustomer = await otherPrisma.customer.create({
          data: {
            tenant_id: other.tenantId,
            first_name: 'Erika',
            last_name: 'Muster',
            company_name: 'Muster KG',
            type: 'COMPANY',
          },
        });
        const bearer = `Bearer ${createTestAuthToken(app.get(AuthService), other)}`;

        expect(await states(otherCustomer.id, bearer)).toEqual([]);
        await get(customer.id, bearer).expect(404);
      } finally {
        await cleanupTestTenantGraph(basePrisma, other.tenantId);
      }
    });
  });

  describe('GET /customers/:id/privacy-declarations/signature-options', () => {
    const optionsUrl = (customerId: string) =>
      `/api/customers/${customerId}/privacy-declarations/signature-options?controller_legal_entity_id=${entityA}`;

    it('WHEN the controller has autosign for declarations THEN the customer email flag is reported', async () => {
      const customer = await newCustomer();

      const res = await request(app.getHttpServer())
        .get(optionsUrl(customer.id))
        .set('Authorization', adminA)
        .expect(200);

      expect(res.body).toEqual(
        expect.objectContaining({
          connection: 'READY',
          customerHasEmail: false,
        }),
      );
    });

    it('WHEN TECH asks for the options THEN 403, and a foreign tenant gets 404', async () => {
      const customer = await newCustomer();

      await request(app.getHttpServer())
        .get(optionsUrl(customer.id))
        .set('Authorization', techA)
        .expect(403);
      await request(app.getHttpServer())
        .get(optionsUrl(customer.id))
        .set('Authorization', adminB)
        .expect(404);
    });
  });

  describe('document payload (anti-criterion: nothing pre-selected)', () => {
    it('THEN the payload carries control fields and read-only prefill but no consent field', async () => {
      const customer = await newCustomer();
      const created = await post(customer.id, adminA).expect(201);
      const row = await prisma.signatureRequest.findFirstOrThrow({
        where: { tenant_id: tenantA.tenantId, id: created.body.id },
      });

      const build = await runWithTenantContext(tenantA.tenantId, () =>
        handler.buildDocument(row),
      );

      expect(build.state).toBe('READY');
      if (build.state !== 'READY') return;
      const [document] = build.payload.documents;
      const keys = document.formFields?.map((field) => field.key) ?? [];
      expect(keys).toEqual(
        expect.arrayContaining([
          'ACP~RequestId',
          'ACP~TemplateVersionId',
          'ACP~ControllerLegalEntityId',
          'ACP~Customer~Name',
        ]),
      );
      expect(keys).not.toContain(SERVICE_FIELD);
      expect(keys).not.toContain(NEWSLETTER_FIELD);
      expect(keys).not.toContain(SEASONAL_FIELD);
      expect(document.formFields?.every((field) => field.readonly)).toBe(true);
      expect(createHash('sha256').update(document.file).digest('hex')).toBe(
        row.document_sha256,
      );
    });
  });

  describe('write-back of a signed declaration', () => {
    it('WHEN two of three consents are ticked THEN exactly two GRANTED events with text snapshot and evidence and one receipt exist', async () => {
      const fixture = await signedFixture();

      await applySigned(
        fixture,
        evidenceFor(fixture, {
          [SERVICE_FIELD]: 'true',
          [NEWSLETTER_FIELD]: 'true',
          [SEASONAL_FIELD]: 'false',
        }),
      );

      const events = await ledger(fixture.customerId);
      expect(events.map((e) => [e.purpose, e.channel, e.status])).toEqual([
        ['SERVICE_REMINDER', 'EMAIL', 'GRANTED'],
        ['NEWSLETTER', 'EMAIL', 'GRANTED'],
      ]);
      const service = events[0];
      expect(service).toEqual(
        expect.objectContaining({
          source: 'SIGNATURE',
          basis: 'CONSENT',
          signature_request_id: fixture.requestId,
          text_version: '2026-12-v1',
          text_snapshot: MANIFEST[0].text_snapshot,
          occurred_at: fixture.signedAt,
          idempotency_key: `sig:${fixture.requestId}:SERVICE_REMINDER:EMAIL`,
        }),
      );
      expect(service.evidence).toEqual(
        expect.objectContaining({
          signature_request_id: fixture.requestId,
          signed_pdf_sha256: 'a'.repeat(64),
          evidence_json_sha256: 'b'.repeat(64),
        }),
      );
      const receipts = await prisma.customerPrivacyNoticeReceipt.findMany({
        where: { tenant_id: tenantA.tenantId, customer_id: fixture.customerId },
      });
      expect(receipts).toHaveLength(1);
      expect(receipts[0]).toEqual(
        expect.objectContaining({
          template_version_id: versionA,
          notice_text_version: '2026-12-v1',
          notice_sha256: createHash('sha256').update(PDF).digest('hex'),
          source: 'SIGNATURE',
          delivery_channel: 'TABLET',
          signature_request_id: fixture.requestId,
          supplied_at: fixture.signedAt,
        }),
      );
      // A grant from this request is still active, so the receipt stays open.
      expect(receipts[0].retain_until).toBeNull();
      expect(receipts[0].evidence).toEqual(
        expect.objectContaining({
          fields: expect.arrayContaining([
            {
              purpose: 'SEASONAL_OFFERS',
              channel: 'POST',
              outcome: 'DECLINED_NO_GRANT',
            },
          ]),
        }),
      );
      const state = await prisma.customerCommunicationState.findFirstOrThrow({
        where: {
          tenant_id: tenantA.tenantId,
          customer_id: fixture.customerId,
          controller_legal_entity_id: entityA,
        },
      });
      expect(state.revision).toBe(2);

      const preferences = await request(app.getHttpServer())
        .get(`/api/customers/${fixture.customerId}/communication-preferences`)
        .set('Authorization', adminA)
        .expect(200);
      expect(
        preferences.body.preferences.find(
          (row: { purpose: string; channel: string }) =>
            row.purpose === 'SERVICE_REMINDER' && row.channel === 'EMAIL',
        ),
      ).toEqual(
        expect.objectContaining({
          source: 'SIGNATURE',
          signature_request_id: fixture.requestId,
        }),
      );
      const history = await request(app.getHttpServer())
        .get(`/api/customers/${fixture.customerId}/communication-history`)
        .set('Authorization', adminA)
        .expect(200);
      expect(history.body.data).toEqual(
        expect.arrayContaining([
          expect.objectContaining({
            purpose: 'SERVICE_REMINDER',
            source: 'SIGNATURE',
            text_version: '2026-12-v1',
            signature_request_id: fixture.requestId,
          }),
        ]),
      );
    });

    it('WHEN the declaration is signed at 10:00, unsubscribed at 10:05 and applied at 10:30 THEN the withdrawal stays and the field is NOT_APPLIED_NEWER_CHOICE', async () => {
      const fixture = await signedFixture();
      await prisma.customerConsent.create({
        data: {
          tenant_id: tenantA.tenantId,
          controller_legal_entity_id: entityA,
          customer_id: fixture.customerId,
          channel: 'EMAIL',
          purpose: 'NEWSLETTER',
          status: 'REVOKED',
          sequence: 1,
          occurred_at: new Date(fixture.signedAt.getTime() + 5 * 60 * 1000),
          recorded_at: new Date(fixture.signedAt.getTime() + 5 * 60 * 1000),
          source: 'UNSUBSCRIBE',
          idempotency_key: `unsub-${fixture.requestId}`,
        },
      });

      await applySigned(
        fixture,
        evidenceFor(fixture, {
          [SERVICE_FIELD]: 'false',
          [NEWSLETTER_FIELD]: 'true',
          [SEASONAL_FIELD]: 'false',
        }),
      );

      const newsletter = (await ledger(fixture.customerId)).filter(
        (e) => e.purpose === 'NEWSLETTER',
      );
      expect(newsletter.map((e) => [e.status, e.source])).toEqual([
        ['REVOKED', 'UNSUBSCRIBE'],
      ]);
      const receipt =
        await prisma.customerPrivacyNoticeReceipt.findFirstOrThrow({
          where: {
            tenant_id: tenantA.tenantId,
            customer_id: fixture.customerId,
          },
        });
      expect(receipt.evidence).toEqual(
        expect.objectContaining({
          fields: expect.arrayContaining([
            {
              purpose: 'NEWSLETTER',
              channel: 'EMAIL',
              outcome: 'NOT_APPLIED_NEWER_CHOICE',
            },
          ]),
        }),
      );
    });

    it('WHEN an existing grant is not ticked on the new declaration and no newer choice exists THEN REVOKED is appended', async () => {
      const fixture = await signedFixture();
      const earlier = new Date(fixture.sentAt.getTime() - 24 * 60 * 60 * 1000);
      await prisma.customerConsent.create({
        data: {
          tenant_id: tenantA.tenantId,
          controller_legal_entity_id: entityA,
          customer_id: fixture.customerId,
          channel: 'EMAIL',
          purpose: 'SERVICE_REMINDER',
          status: 'GRANTED',
          basis: 'CONSENT',
          sequence: 1,
          occurred_at: earlier,
          recorded_at: earlier,
          source: 'PROFILE',
          text_version: 'old',
          text_snapshot: 'alter Text',
          idempotency_key: `grant-${fixture.requestId}`,
        },
      });

      await applySigned(
        fixture,
        evidenceFor(fixture, {
          [SERVICE_FIELD]: 'false',
          [NEWSLETTER_FIELD]: 'false',
          [SEASONAL_FIELD]: 'false',
        }),
      );

      const service = (await ledger(fixture.customerId)).filter(
        (e) => e.purpose === 'SERVICE_REMINDER',
      );
      expect(service.map((e) => [e.sequence, e.status, e.source])).toEqual([
        [1, 'GRANTED', 'PROFILE'],
        [2, 'REVOKED', 'SIGNATURE'],
      ]);
      expect(service[1].retain_until).not.toBeNull();
      expect(service[0].retain_until).not.toBeNull();
    });

    it('WHEN a signed grant is revoked later THEN the receipt is open while active and then kept at least as long as the consent', async () => {
      const fixture = await signedFixture();
      await applySigned(
        fixture,
        evidenceFor(fixture, {
          [SERVICE_FIELD]: 'true',
          [NEWSLETTER_FIELD]: 'false',
          [SEASONAL_FIELD]: 'false',
        }),
      );
      const receiptOf = () =>
        prisma.customerPrivacyNoticeReceipt.findFirstOrThrow({
          where: {
            tenant_id: tenantA.tenantId,
            customer_id: fixture.customerId,
          },
        });
      expect((await receiptOf()).retain_until).toBeNull();

      await prisma.$transaction((tx) =>
        stampProofChainRetainUntil(tx, {
          tenantId: tenantA.tenantId,
          controllerLegalEntityId: entityA,
          customerId: fixture.customerId,
          channel: 'EMAIL',
          purposes: ['SERVICE_REMINDER'],
          cessationAt: new Date(
            fixture.signedAt.getTime() + 6 * 365 * 24 * 60 * 60 * 1000,
          ),
        }),
      );

      const consent = (await ledger(fixture.customerId))[0];
      const receipt = await receiptOf();
      expect(consent.retain_until).not.toBeNull();
      expect(receipt.retain_until?.getTime()).toBeGreaterThanOrEqual(
        consent.retain_until?.getTime() ?? Infinity,
      );
    });

    it('WHEN ACP~RequestId does not match THEN no ledger entry and no receipt exist and an integrity alert is recorded', async () => {
      const fixture = await signedFixture();

      await applySigned(
        fixture,
        evidenceFor(
          fixture,
          { [SERVICE_FIELD]: 'true' },
          { 'ACP~RequestId': randomUUID() },
        ),
      );

      expect(await ledger(fixture.customerId)).toHaveLength(0);
      expect(
        await prisma.customerPrivacyNoticeReceipt.count({
          where: {
            tenant_id: tenantA.tenantId,
            customer_id: fixture.customerId,
          },
        }),
      ).toBe(0);
      const row = await prisma.signatureRequest.findFirstOrThrow({
        where: { tenant_id: tenantA.tenantId, id: fixture.requestId },
      });
      expect(row.integrity_alert_at).not.toBeNull();
      const event = await prisma.signatureRequestEvent.findFirstOrThrow({
        where: {
          tenant_id: tenantA.tenantId,
          signature_request_id: fixture.requestId,
          type: 'INTEGRITY_ALERT',
        },
      });
      expect(event.details).toEqual(
        expect.objectContaining({ reason: 'CONTROL_MISMATCH' }),
      );
    });

    it('WHEN a manifest checkbox is missing from the returned form THEN it is an integrity alert and nothing is written', async () => {
      const fixture = await signedFixture();
      const evidence = evidenceFor(fixture, {
        [SERVICE_FIELD]: 'true',
        [NEWSLETTER_FIELD]: 'true',
      });

      await applySigned(fixture, evidence);

      expect(await ledger(fixture.customerId)).toHaveLength(0);
      const row = await prisma.signatureRequest.findFirstOrThrow({
        where: { tenant_id: tenantA.tenantId, id: fixture.requestId },
      });
      expect(row.integrity_alert_at).not.toBeNull();
    });

    it('WHEN the same signed folder is applied twice THEN no duplicate events or receipts exist', async () => {
      const fixture = await signedFixture();
      const evidence = evidenceFor(fixture, {
        [SERVICE_FIELD]: 'true',
        [NEWSLETTER_FIELD]: 'false',
        [SEASONAL_FIELD]: 'true',
      });

      await applySigned(fixture, evidence);
      await applySigned(fixture, evidence);

      expect(await ledger(fixture.customerId)).toHaveLength(2);
      expect(
        await prisma.customerPrivacyNoticeReceipt.count({
          where: {
            tenant_id: tenantA.tenantId,
            customer_id: fixture.customerId,
          },
        }),
      ).toBe(1);
    });

    it('WHEN an email consent is ticked but the customer has no email THEN it is NOT_APPLIED_NO_CONTACT', async () => {
      const fixture = await signedFixture(null);

      await applySigned(
        fixture,
        evidenceFor(fixture, {
          [SERVICE_FIELD]: 'true',
          [NEWSLETTER_FIELD]: 'false',
          [SEASONAL_FIELD]: 'true',
        }),
      );

      const events = await ledger(fixture.customerId);
      expect(events.map((e) => [e.purpose, e.status])).toEqual([
        ['SEASONAL_OFFERS', 'GRANTED'],
      ]);
      const receipt =
        await prisma.customerPrivacyNoticeReceipt.findFirstOrThrow({
          where: {
            tenant_id: tenantA.tenantId,
            customer_id: fixture.customerId,
          },
        });
      expect(receipt.evidence).toEqual(
        expect.objectContaining({
          fields: expect.arrayContaining([
            {
              purpose: 'SERVICE_REMINDER',
              channel: 'EMAIL',
              outcome: 'NOT_APPLIED_NO_CONTACT',
            },
          ]),
        }),
      );
    });

    it('THEN the domain event carries ids only, no names and no values', async () => {
      const fixture = await signedFixture();

      await applySigned(
        fixture,
        evidenceFor(fixture, {
          [SERVICE_FIELD]: 'true',
          [NEWSLETTER_FIELD]: 'false',
          [SEASONAL_FIELD]: 'false',
        }),
      );

      const event = await prisma.domainEvent.findFirstOrThrow({
        where: {
          tenant_id: tenantA.tenantId,
          event_type: 'customer_privacy_declaration.signed.v1',
          entity_id: fixture.customerId,
        },
      });
      expect(event.payload).toEqual({
        signature_request_id: fixture.requestId,
        customer_id: fixture.customerId,
        controller_legal_entity_id: entityA,
        template_version_id: versionA,
      });
      expect(JSON.stringify(event.payload)).not.toMatch(/Erika|Muster|kunde@/);
    });

    it('THEN a receipt cannot be edited, only its retention columns move', async () => {
      const fixture = await signedFixture();
      await applySigned(
        fixture,
        evidenceFor(fixture, {
          [SERVICE_FIELD]: 'false',
          [NEWSLETTER_FIELD]: 'false',
          [SEASONAL_FIELD]: 'false',
        }),
      );
      const receipt =
        await prisma.customerPrivacyNoticeReceipt.findFirstOrThrow({
          where: {
            tenant_id: tenantA.tenantId,
            customer_id: fixture.customerId,
          },
        });

      await expect(
        prisma.customerPrivacyNoticeReceipt.update({
          where: { id: receipt.id },
          data: { notice_text_version: 'tampered' },
        }),
      ).rejects.toThrow();
      await expect(
        prisma.customerPrivacyNoticeReceipt.update({
          where: { id: receipt.id },
          data: { legal_hold: true },
        }),
      ).resolves.toEqual(expect.objectContaining({ legal_hold: true }));
    });

    it('WHEN a newer version requires a new signature THEN the declarations show "new version open"', async () => {
      const template = await prisma.privacyDeclarationTemplate.create({
        data: {
          tenant_id: tenantA.tenantId,
          legal_entity_id: entityA,
          customer_type: 'COMPANY',
        },
      });
      const v1 = await publishedVersion(template.id, 1);
      const fixture = await signedFixture('firma', {
        id: v1.id,
        type: 'COMPANY',
      });
      await applySigned(
        fixture,
        evidenceFor(fixture, {
          [SERVICE_FIELD]: 'false',
          [NEWSLETTER_FIELD]: 'false',
          [SEASONAL_FIELD]: 'false',
        }),
      );
      const before = await get(fixture.customerId, adminA).expect(200);
      expect(before.body.controllers[0]).toEqual(
        expect.objectContaining({
          newVersionOpen: false,
          receipts: [
            expect.objectContaining({
              templateVersionId: v1.id,
              signatureRequestId: fixture.requestId,
              deliveryChannel: 'TABLET',
            }),
          ],
        }),
      );

      await prisma.privacyDeclarationTemplateVersion.update({
        where: { id: v1.id },
        data: { status: 'RETIRED', retired_at: new Date() },
      });
      const v2 = await publishedVersion(template.id, 2, {
        requires_resign: true,
      });

      const after = await get(fixture.customerId, adminA).expect(200);
      expect(after.body.controllers[0]).toEqual(
        expect.objectContaining({
          newVersionOpen: true,
          currentVersion: expect.objectContaining({ templateVersionId: v2.id }),
        }),
      );
      const stale = await request(app.getHttpServer())
        .get('/api/customers?privacy_stale=true&pageSize=100')
        .set('Authorization', adminA)
        .expect(200);
      expect(stale.body.data.map((c: { id: string }) => c.id)).toContain(
        fixture.customerId,
      );
      const fresh = await newCustomer('frisch', 'COMPANY');
      const notStale = await request(app.getHttpServer())
        .get('/api/customers?privacy_stale=true&pageSize=100')
        .set('Authorization', adminA)
        .expect(200);
      expect(notStale.body.data.map((c: { id: string }) => c.id)).not.toContain(
        fresh.id,
      );
      // Leave no published COMPANY version behind: the 409 test relies on it.
      await prisma.privacyDeclarationTemplateVersion.update({
        where: { id: v2.id },
        data: { status: 'RETIRED', retired_at: new Date() },
      });
    });
  });
});
