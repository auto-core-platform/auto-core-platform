import { INestApplication } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
import { RequestContextService } from '../src/common/services/request-context.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SignatureEvidenceRetentionService } from '../src/signature/signature-evidence-retention.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

const DAY_MS = 24 * 60 * 60 * 1000;

/** The object store, replaced: this spec proves the retention rules, not Cloud Storage. */
const storage = { deleteArchiveObject: jest.fn() };

describe('autosign evidence purge (e2e, AUT-2738)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let siteId: string;
  let legalEntityId: string;
  let customerId: string;
  let orderId: string;
  let estimateId: string;
  let connectionId: string;
  let privacyVersionId: string;
  let seq = 0;
  // Every date derives from this clock, never from a literal.
  const now = new Date();
  const past = new Date(now.getTime() - DAY_MS);
  const future = new Date(now.getTime() + DAY_MS);

  beforeAll(async () => {
    app = await createE2eApp((builder) =>
      builder.overrideProvider(PdfStorage).useValue(storage),
    );
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'aut2738');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    siteId = await resolveTestMainSiteId(basePrisma, tenant.tenantId);
    legalEntityId = (
      await prisma.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId },
        select: { id: true },
      })
    ).id;
    customerId = (
      await prisma.customer.create({
        data: {
          tenant_id: tenant.tenantId,
          first_name: 'Sample',
          last_name: 'Customer',
          email: `aut2738-${Date.now()}@example.com`,
          type: 'PRIVATE',
        },
      })
    ).id;
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2021,
        vin: `AUT2738${Date.now()}`.slice(0, 17),
      },
    });
    orderId = (
      await prisma.workshopOrder.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: siteId,
          order_number: `WO-2738-${Date.now()}`,
          vehicle_id: vehicle.id,
          odometer: 1000,
          fuel_level: 50,
        },
      })
    ).id;
    estimateId = (
      await prisma.workshopEstimate.create({
        data: {
          tenant_id: tenant.tenantId,
          site_id: siteId,
          workshop_order_id: orderId,
          estimate_number: `KV-2738-${Date.now()}`,
          year: 2026,
        },
      })
    ).id;
    connectionId = (
      await prisma.autosignConnection.create({
        data: {
          tenant_id: tenant.tenantId,
          legal_entity_id: legalEntityId,
          base_url: 'https://autosign.example.com',
          api_user_id: 'acp',
          api_key_envelope: 'envelope:test',
          enabled: true,
          avv_confirmed_at: new Date(),
        },
      })
    ).id;
    const template = await prisma.privacyDeclarationTemplate.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: legalEntityId,
        customer_type: 'PRIVATE',
      },
    });
    privacyVersionId = (
      await prisma.privacyDeclarationTemplateVersion.create({
        data: {
          tenant_id: tenant.tenantId,
          template_id: template.id,
          version_number: 1,
          notice_text_version: '2026-12',
          consent_text_version: '2026-12',
          pdf_file_name: 'dse.pdf',
          pdf_size_bytes: 4,
          pdf_sha256: 'a'.repeat(64),
          pdf_bytes: Buffer.from('%PDF'),
        },
      })
    ).id;
  });

  afterAll(async () => {
    if (!app) return;
    try {
      if (tenant) await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    } finally {
      await teardownTestApp(app, basePrisma);
    }
  });

  beforeEach(() => {
    storage.deleteArchiveObject.mockReset().mockResolvedValue(undefined);
  });

  const evidence = (id: string) => ({
    status: 'SIGNED' as const,
    signed_at: past,
    signee_name: 'Signee Name',
    signee_email: 'signee@example.com',
    signing_location: 'Wien',
    signed_pdf_bucket: 'bucket',
    signed_pdf_key: `signatures/${tenant.tenantId}/${id}/signed.pdf`,
    signed_pdf_generation: '7',
    signed_pdf_sha256: 'b'.repeat(64),
    evidence_key: `signatures/${tenant.tenantId}/${id}/evidence.json`,
    evidence_sha256: 'c'.repeat(64),
  });

  /** A signed KVA request on its own estimate version (one open request per version is unique). */
  async function seedEstimateRequest(
    version: { retain_until: Date | null; legal_hold?: boolean },
    request: Partial<Prisma.SignatureRequestUncheckedCreateInput> = {},
  ) {
    seq += 1;
    const created = await prisma.workshopEstimateVersion.create({
      data: {
        tenant_id: tenant.tenantId,
        estimate_id: estimateId,
        version: 1000 + seq,
        status: 'APPROVED',
        retain_until: version.retain_until,
        legal_hold: version.legal_hold ?? false,
      },
    });
    const id = crypto.randomUUID();
    return prisma.signatureRequest.create({
      data: {
        id,
        tenant_id: tenant.tenantId,
        site_id: siteId,
        legal_entity_id: legalEntityId,
        connection_id: connectionId,
        kind: 'WORKSHOP_ESTIMATE',
        workshop_estimate_version_id: created.id,
        workshop_order_id: orderId,
        customer_id: customerId,
        channel: 'TABLET',
        external_folder_id: id,
        document_sha256: 'a'.repeat(64),
        ...evidence(id),
        ...request,
      },
    });
  }

  /** A signed privacy request with its receipt and, optionally, one consent that references it. */
  async function seedPrivacyRequest(options: {
    /** `undefined`: the request has no receipt (an integrity alert wrote nothing to the ledger). */
    receiptRetainUntil?: Date | null;
    consent?: {
      retain_until: Date | null;
      legal_hold?: boolean;
    };
  }) {
    seq += 1;
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'Privacy',
        last_name: `Customer ${seq}`,
        email: `aut2738-p${seq}-${Date.now()}@example.com`,
        type: 'PRIVATE',
      },
    });
    const id = crypto.randomUUID();
    const created = await prisma.signatureRequest.create({
      data: {
        id,
        tenant_id: tenant.tenantId,
        site_id: siteId,
        legal_entity_id: legalEntityId,
        connection_id: connectionId,
        kind: 'CUSTOMER_PRIVACY_DECLARATION',
        privacy_template_version_id: privacyVersionId,
        customer_id: customer.id,
        channel: 'TABLET',
        external_folder_id: id,
        document_sha256: 'a'.repeat(64),
        ...evidence(id),
      },
    });
    const receipt =
      options.receiptRetainUntil === undefined
        ? null
        : await prisma.customerPrivacyNoticeReceipt.create({
            data: {
              tenant_id: tenant.tenantId,
              controller_legal_entity_id: legalEntityId,
              customer_id: customer.id,
              template_version_id: privacyVersionId,
              notice_text_version: '2026-12',
              notice_sha256: 'a'.repeat(64),
              language: 'de',
              supplied_at: past,
              source: 'SIGNATURE',
              delivery_channel: 'TABLET',
              signature_request_id: id,
              evidence: { signature_request_id: id },
              retain_until: options.receiptRetainUntil,
            },
          });
    const consent = options.consent
      ? await prisma.customerConsent.create({
          data: {
            tenant_id: tenant.tenantId,
            controller_legal_entity_id: legalEntityId,
            customer_id: customer.id,
            channel: 'EMAIL',
            purpose: 'NEWSLETTER',
            status: 'GRANTED',
            sequence: 1,
            occurred_at: past,
            source: 'SIGNATURE',
            signature_request_id: id,
            retain_until: options.consent.retain_until,
            legal_hold: options.consent.legal_hold ?? false,
          },
        })
      : null;
    return { request: created, receipt, consent };
  }

  const purge = () =>
    app
      .get(RequestContextService)
      .runAsWorker(
        tenant.tenantId,
        () =>
          app
            .get(SignatureEvidenceRetentionService)
            .purgeForTenant(tenant.tenantId, now),
        { workerId: 'autosign-evidence-purge' },
      );

  const reload = (id: string) =>
    prisma.signatureRequest.findFirstOrThrow({ where: { id } });

  it('WHEN retain_until has passed and there is no legal_hold THEN the purge deletes the evidence objects and audits it', async () => {
    const request = await seedEstimateRequest({ retain_until: past });
    const approval = await prisma.workshopEstimateApproval.create({
      data: {
        tenant_id: tenant.tenantId,
        workshop_estimate_version_id: request.workshop_estimate_version_id!,
        channel: 'AUTOSIGN',
        decision: 'APPROVED',
        decided_at: past,
        content_sha256: 'b'.repeat(64),
        legal_text_version: 'v1',
        legal_text_sha256: 'c'.repeat(64),
        signature_request_id: request.id,
      },
    });

    await expect(purge()).resolves.toBeGreaterThanOrEqual(1);

    expect(storage.deleteArchiveObject).toHaveBeenCalledWith({
      bucket: 'bucket',
      key: request.signed_pdf_key,
      generation: '7',
    });
    expect(storage.deleteArchiveObject).toHaveBeenCalledWith({
      bucket: 'bucket',
      key: request.evidence_key,
    });
    const after = await reload(request.id);
    expect(after).toMatchObject({
      status: 'SIGNED',
      signed_pdf_key: null,
      signed_pdf_sha256: null,
      evidence_key: null,
      evidence_sha256: null,
      signee_name: null,
      signee_email: null,
      signing_location: null,
    });
    const audit = await prisma.auditLog.findFirst({
      where: {
        tenant_id: tenant.tenantId,
        entity_type: 'SignatureRequest',
        entity_id: request.id,
        action: 'UPDATE',
      },
    });
    expect(audit).toMatchObject({
      actor_type: 'SYSTEM',
      after: { signed_pdf_key: null, evidence_key: null },
    });
    // The approval is the ledger entry of the decision: it stays.
    await expect(
      prisma.workshopEstimateApproval.count({ where: { id: approval.id } }),
    ).resolves.toBe(1);
    await prisma.workshopEstimateApproval.delete({
      where: { id: approval.id },
    });
  });

  it('WHEN legal_hold is set on the version or the request THEN nothing is deleted', async () => {
    const heldVersion = await seedEstimateRequest({
      retain_until: past,
      legal_hold: true,
    });
    const heldRequest = await seedEstimateRequest(
      { retain_until: past },
      { legal_hold: true },
    );

    await purge();

    for (const request of [heldVersion, heldRequest]) {
      expect((await reload(request.id)).signed_pdf_key).toBe(
        request.signed_pdf_key,
      );
    }
    for (const request of [heldVersion, heldRequest]) {
      expect(storage.deleteArchiveObject).not.toHaveBeenCalledWith(
        expect.objectContaining({ key: request.signed_pdf_key }),
      );
    }
  });

  it('keeps KVA evidence while the version is not expired or has no end date yet', async () => {
    const open = await seedEstimateRequest({ retain_until: future });
    const undated = await seedEstimateRequest({ retain_until: null });

    await purge();

    expect((await reload(open.id)).evidence_key).toBe(open.evidence_key);
    expect((await reload(undated.id)).evidence_key).toBe(undated.evidence_key);
  });

  it('follows the version: extending its retention keeps the evidence, the purge is idempotent', async () => {
    const request = await seedEstimateRequest({ retain_until: future });
    await purge();
    expect((await reload(request.id)).signed_pdf_key).not.toBeNull();

    await prisma.workshopEstimateVersion.update({
      where: { id: request.workshop_estimate_version_id! },
      data: { retain_until: past },
    });
    await purge();
    expect((await reload(request.id)).signed_pdf_key).toBeNull();

    storage.deleteArchiveObject.mockClear();
    await purge();
    expect(storage.deleteArchiveObject).not.toHaveBeenCalledWith(
      expect.objectContaining({ key: request.signed_pdf_key }),
    );
  });

  it('a failed object delete leaves the row untouched and the next run finishes it', async () => {
    const request = await seedEstimateRequest({ retain_until: past });
    storage.deleteArchiveObject.mockRejectedValueOnce(
      new Error('storage down'),
    );

    await purge();
    expect((await reload(request.id)).signed_pdf_key).toBe(
      request.signed_pdf_key,
    );

    await purge();
    expect((await reload(request.id)).signed_pdf_key).toBeNull();
  });

  it('privacy evidence goes when its receipt and consents have expired; ledger rows stay', async () => {
    const seeded = await seedPrivacyRequest({
      receiptRetainUntil: past,
      consent: { retain_until: past },
    });

    await purge();

    expect((await reload(seeded.request.id)).signed_pdf_key).toBeNull();
    await expect(
      prisma.customerPrivacyNoticeReceipt.count({
        where: { id: seeded.receipt!.id },
      }),
    ).resolves.toBe(1);
    await expect(
      prisma.customerConsent.count({ where: { id: seeded.consent!.id } }),
    ).resolves.toBe(1);
  });

  it('a receipt stays as long as the newest consent that references it (and legal_hold wins)', async () => {
    const consentActive = await seedPrivacyRequest({
      receiptRetainUntil: past,
      consent: { retain_until: null },
    });
    const consentLater = await seedPrivacyRequest({
      receiptRetainUntil: past,
      consent: { retain_until: future },
    });
    const consentHeld = await seedPrivacyRequest({
      receiptRetainUntil: past,
      consent: { retain_until: past, legal_hold: true },
    });
    const receiptOpen = await seedPrivacyRequest({
      receiptRetainUntil: null,
      consent: { retain_until: past },
    });
    const receiptLater = await seedPrivacyRequest({
      receiptRetainUntil: future,
    });

    await purge();

    for (const seeded of [
      consentActive,
      consentLater,
      consentHeld,
      receiptOpen,
      receiptLater,
    ]) {
      expect((await reload(seeded.request.id)).evidence_key).toBe(
        seeded.request.evidence_key,
      );
    }
  });

  it('a privacy request without a receipt (integrity alert) is never purged', async () => {
    const seeded = await seedPrivacyRequest({});

    await purge();

    expect((await reload(seeded.request.id)).evidence_key).toBe(
      seeded.request.evidence_key,
    );
  });
});
