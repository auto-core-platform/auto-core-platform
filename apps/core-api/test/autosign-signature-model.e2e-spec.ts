import { INestApplication } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { PrismaService } from '../src/prisma/prisma.service.js';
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

type TenantFixture = {
  tenant: TestTenantResult;
  prisma: PrismaService;
  siteId: string;
  legalEntityId: string;
  privacyVersionId: string;
  customerId: string;
  orderId: string;
  connectionId: string;
  versionIds: string[];
};

describe('AUT-2727 autosign signature data model (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let a: TenantFixture;
  let b: TenantFixture;
  let seq = 0;

  async function seedTenant(prefix: string): Promise<TenantFixture> {
    const tenant = await createTestTenant(basePrisma, prefix);
    const prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    const siteId = await resolveTestMainSiteId(basePrisma, tenant.tenantId);
    const legalEntity = await prisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
      select: { id: true },
    });
    const customer = await prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: 'Sample',
        last_name: 'Customer',
        email: `${prefix}-${Date.now()}@example.com`,
        type: 'PRIVATE',
      },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        make: 'Skoda',
        model: 'Octavia',
        year: 2021,
        vin: `AUT2727${prefix.toUpperCase().padEnd(10, '0').slice(0, 10)}`,
      },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        order_number: `WO-${prefix}-1`,
        vehicle_id: vehicle.id,
        odometer: 1000,
        fuel_level: 50,
      },
    });
    const estimate = await prisma.workshopEstimate.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        workshop_order_id: order.id,
        estimate_number: `KV-${prefix}-1`,
        year: 2026,
      },
    });
    const versionIds: string[] = [];
    for (const version of [1, 2]) {
      const row = await prisma.workshopEstimateVersion.create({
        data: {
          tenant_id: tenant.tenantId,
          estimate_id: estimate.id,
          version,
          status: 'SENT',
        },
      });
      versionIds.push(row.id);
    }
    const connection = await prisma.autosignConnection.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: legalEntity.id,
        base_url: 'https://autosign.example.com',
        api_user_id: 'acp-user',
        api_key_envelope: 'envelope:test',
        enabled: true,
        avv_confirmed_at: new Date(),
      },
    });
    const template = await prisma.privacyDeclarationTemplate.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: legalEntity.id,
        customer_type: 'PRIVATE',
      },
    });
    const privacyVersion =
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
      });
    return {
      tenant,
      prisma,
      siteId,
      privacyVersionId: privacyVersion.id,
      legalEntityId: legalEntity.id,
      customerId: customer.id,
      orderId: order.id,
      connectionId: connection.id,
      versionIds,
    };
  }

  function requestData(
    f: TenantFixture,
    overrides: Partial<Prisma.SignatureRequestUncheckedCreateInput> = {},
  ): Prisma.SignatureRequestUncheckedCreateInput {
    seq += 1;
    return {
      tenant_id: f.tenant.tenantId,
      site_id: f.siteId,
      legal_entity_id: f.legalEntityId,
      connection_id: f.connectionId,
      kind: 'WORKSHOP_ESTIMATE',
      workshop_estimate_version_id: f.versionIds[0],
      workshop_order_id: f.orderId,
      customer_id: f.customerId,
      channel: 'TABLET',
      external_folder_id: `folder-${seq}-${Date.now()}`,
      document_sha256: 'a'.repeat(64),
      ...overrides,
    };
  }

  beforeAll(async () => {
    app = await createE2eApp();
    basePrisma = app.get(PrismaService);
    a = await seedTenant('aut2727a');
    b = await seedTenant('aut2727b');
  });

  afterAll(async () => {
    if (!app) return;
    try {
      if (a) await cleanupTestTenantGraph(basePrisma, a.tenant.tenantId);
      if (b) await cleanupTestTenantGraph(basePrisma, b.tenant.tenantId);
    } finally {
      await teardownTestApp(app, basePrisma);
    }
  });

  afterEach(async () => {
    await a.prisma.signatureRequestEvent.deleteMany({});
    await a.prisma.signatureRequest.deleteMany({});
  });

  it('rejects a second open request for the same estimate version and allows one after the first is terminal', async () => {
    const first = await a.prisma.signatureRequest.create({
      data: requestData(a),
    });
    await expect(
      a.prisma.signatureRequest.create({ data: requestData(a) }),
    ).rejects.toThrow(/signature_requests_open_version_key/);

    await a.prisma.signatureRequest.update({
      where: { id: first.id },
      data: { status: 'CANCELLED', cancel_reason: 'REPLACED' },
    });
    const second = await a.prisma.signatureRequest.create({
      data: requestData(a),
    });
    expect(second.status).toBe('PREPARING');
    expect(second.row_version).toBe(0);
  });

  it('allows open requests for different estimate versions', async () => {
    await a.prisma.signatureRequest.create({ data: requestData(a) });
    await expect(
      a.prisma.signatureRequest.create({
        data: requestData(a, {
          workshop_estimate_version_id: a.versionIds[1],
        }),
      }),
    ).resolves.toMatchObject({ status: 'PREPARING' });
  });

  it('rejects a WORKSHOP_ESTIMATE request without estimate version (CHECK)', async () => {
    await expect(
      a.prisma.signatureRequest.create({
        data: requestData(a, { workshop_estimate_version_id: null }),
      }),
    ).rejects.toThrow(/signature_requests_estimate_subject_chk/);
  });

  it('rejects an estimate version on a CUSTOMER_PRIVACY_DECLARATION request (CHECK)', async () => {
    await expect(
      a.prisma.signatureRequest.create({
        data: requestData(a, { kind: 'CUSTOMER_PRIVACY_DECLARATION' }),
      }),
    ).rejects.toThrow(/signature_requests_estimate_subject_chk/);
  });

  it('rejects a CUSTOMER_PRIVACY_DECLARATION request without template version (CHECK, AUT-2732)', async () => {
    await expect(
      a.prisma.signatureRequest.create({
        data: requestData(a, {
          kind: 'CUSTOMER_PRIVACY_DECLARATION',
          workshop_estimate_version_id: null,
          workshop_order_id: null,
        }),
      }),
    ).rejects.toThrow(/signature_requests_privacy_subject_chk/);
  });

  it('rejects a template version on a WORKSHOP_ESTIMATE request (CHECK, AUT-2732)', async () => {
    await expect(
      a.prisma.signatureRequest.create({
        data: requestData(a, {
          privacy_template_version_id: a.privacyVersionId,
        }),
      }),
    ).rejects.toThrow(/signature_requests_privacy_subject_chk/);
  });

  it('rejects a template version of another tenant (tenant-scoped FK, AUT-2732)', async () => {
    await expect(
      a.prisma.signatureRequest.create({
        data: requestData(a, {
          kind: 'CUSTOMER_PRIVACY_DECLARATION',
          workshop_estimate_version_id: null,
          workshop_order_id: null,
          privacy_template_version_id: b.privacyVersionId,
        }),
      }),
    ).rejects.toThrow(/signature_requests_privacy_version_fkey/);
  });

  it('allows one open privacy request per customer and legal entity', async () => {
    const privacy = (): Prisma.SignatureRequestUncheckedCreateInput =>
      requestData(a, {
        kind: 'CUSTOMER_PRIVACY_DECLARATION',
        workshop_estimate_version_id: null,
        workshop_order_id: null,
        privacy_template_version_id: a.privacyVersionId,
      });
    await a.prisma.signatureRequest.create({ data: privacy() });
    await expect(
      a.prisma.signatureRequest.create({ data: privacy() }),
    ).rejects.toThrow(/signature_requests_open_privacy_key/);
  });

  it('keeps observation_key unique per request but not across requests', async () => {
    const first = await a.prisma.signatureRequest.create({
      data: requestData(a),
    });
    const second = await a.prisma.signatureRequest.create({
      data: requestData(a, {
        workshop_estimate_version_id: a.versionIds[1],
      }),
    });
    const event = (requestId: string, observationKey: string | null) => ({
      tenant_id: a.tenant.tenantId,
      signature_request_id: requestId,
      type: 'OBSERVED' as const,
      observation_key: observationKey,
    });
    await a.prisma.signatureRequestEvent.create({
      data: event(first.id, 'obs-1'),
    });
    await expect(
      a.prisma.signatureRequestEvent.create({ data: event(first.id, 'obs-1') }),
    ).rejects.toThrow(/signature_request_events_observation_uq/);
    await expect(
      a.prisma.signatureRequestEvent.create({
        data: event(second.id, 'obs-1'),
      }),
    ).resolves.toMatchObject({ type: 'OBSERVED' });
    // Events without an observation key (CREATED, CANCELLED, ...) may repeat.
    await a.prisma.signatureRequestEvent.create({
      data: event(first.id, null),
    });
    await a.prisma.signatureRequestEvent.create({
      data: event(first.id, null),
    });
  });

  it('allows one enabled, non-retired connection per legal entity and a new one after retirement', async () => {
    const connection = (enabled: boolean) => ({
      tenant_id: a.tenant.tenantId,
      legal_entity_id: a.legalEntityId,
      base_url: 'https://autosign-2.example.com',
      api_user_id: 'acp-user-2',
      api_key_envelope: 'envelope:test-2',
      enabled,
      avv_confirmed_at: new Date(),
    });
    await expect(
      a.prisma.autosignConnection.create({ data: connection(true) }),
    ).rejects.toThrow(/autosign_connections_active_entity_key/);
    // A disabled connection does not count.
    const disabled = await a.prisma.autosignConnection.create({
      data: connection(false),
    });
    await a.prisma.autosignConnection.update({
      where: { id: a.connectionId },
      data: { retired_at: new Date() },
    });
    await a.prisma.autosignConnection.update({
      where: { id: disabled.id },
      data: { enabled: true },
    });
    // Restore the fixture for the other tests.
    await a.prisma.autosignConnection.update({
      where: { id: disabled.id },
      data: { enabled: false },
    });
    await a.prisma.autosignConnection.update({
      where: { id: a.connectionId },
      data: { retired_at: null },
    });
  });

  it('rejects a non-HTTPS base URL (CHECK)', async () => {
    await expect(
      a.prisma.autosignConnection.create({
        data: {
          tenant_id: a.tenant.tenantId,
          legal_entity_id: a.legalEntityId,
          base_url: 'http://autosign.example.com',
          api_user_id: 'u',
          api_key_envelope: 'envelope:x',
        },
      }),
    ).rejects.toThrow(/autosign_connections_base_url_https_chk/);
  });

  it('rejects a connection that belongs to another tenant (composite FK)', async () => {
    await expect(
      a.prisma.signatureRequest.create({
        data: requestData(a, { connection_id: b.connectionId }),
      }),
    ).rejects.toThrow();
  });

  it('hides tenant A requests, events and connections from tenant B', async () => {
    const request = await a.prisma.signatureRequest.create({
      data: requestData(a),
    });
    await a.prisma.signatureRequestEvent.create({
      data: {
        tenant_id: a.tenant.tenantId,
        signature_request_id: request.id,
        type: 'CREATED',
      },
    });

    await expect(
      b.prisma.signatureRequest.findFirst({ where: { id: request.id } }),
    ).resolves.toBeNull();
    await expect(b.prisma.signatureRequest.findMany({})).resolves.toEqual([]);
    await expect(
      b.prisma.signatureRequestEvent.findMany({
        where: { signature_request_id: request.id },
      }),
    ).resolves.toEqual([]);
    await expect(
      b.prisma.autosignConnection.findFirst({
        where: { id: a.connectionId },
      }),
    ).resolves.toBeNull();
    await expect(
      a.prisma.signatureRequest.findFirst({ where: { id: request.id } }),
    ).resolves.toMatchObject({ id: request.id });
  });

  it('links an approval to a request and restricts deleting a linked request', async () => {
    const request = await a.prisma.signatureRequest.create({
      data: requestData(a),
    });
    const approval = await a.prisma.workshopEstimateApproval.create({
      data: {
        tenant_id: a.tenant.tenantId,
        workshop_estimate_version_id: a.versionIds[0],
        channel: 'AUTOSIGN',
        decision: 'APPROVED',
        decided_at: new Date(),
        content_sha256: 'b'.repeat(64),
        legal_text_version: 'v1',
        legal_text_sha256: 'c'.repeat(64),
        signature_request_id: request.id,
      },
    });
    expect(approval.signature_request_id).toBe(request.id);
    await expect(
      a.prisma.signatureRequest.delete({ where: { id: request.id } }),
    ).rejects.toThrow();
    await a.prisma.workshopEstimateApproval.delete({
      where: { id: approval.id },
    });
  });

  it('links a SIGNATURE consent event to a request', async () => {
    const request = await a.prisma.signatureRequest.create({
      data: requestData(a),
    });
    const consent = await a.prisma.customerConsent.create({
      data: {
        tenant_id: a.tenant.tenantId,
        controller_legal_entity_id: a.legalEntityId,
        customer_id: a.customerId,
        channel: 'EMAIL',
        purpose: 'NEWSLETTER',
        status: 'GRANTED',
        sequence: 1,
        occurred_at: new Date(),
        source: 'SIGNATURE',
        signature_request_id: request.id,
      },
    });
    expect(consent.signature_request_id).toBe(request.id);
    await expect(
      a.prisma.signatureRequest.delete({ where: { id: request.id } }),
    ).rejects.toThrow();
    await a.prisma.customerConsent.delete({ where: { id: consent.id } });
  });
});
