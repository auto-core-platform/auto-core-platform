import { INestApplication } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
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

describe('Customer delete with signature references (AUT-2817, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let siteId: string;
  let legalEntityId: string;
  let connectionId: string;
  let privacyVersionId: string;
  let adminToken: string;
  let seq = 0;

  const api = () => request(app.getHttpServer());
  const deleteCustomer = (id: string) =>
    api()
      .delete(`/api/customers/${id}`)
      .set('Authorization', `Bearer ${adminToken}`);

  beforeAll(async () => {
    app = await createE2eApp(undefined, { productionErrorFilter: true });
    basePrisma = app.get(PrismaService);
    tenant = await createTestTenant(basePrisma, 'aut2817');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    siteId = await resolveTestMainSiteId(basePrisma, tenant.tenantId);
    adminToken = app.get(AuthService).createTestToken({
      sub: tenant.firebaseUid,
      email: tenant.email,
      tenantId: tenant.tenantId,
      role: 'ADMIN',
    });
    legalEntityId = (
      await prisma.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId },
        select: { id: true },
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

  async function createCustomer() {
    seq += 1;
    return (
      await prisma.customer.create({
        data: {
          tenant_id: tenant.tenantId,
          first_name: 'Delete',
          last_name: `Customer ${seq}`,
          email: `aut2817-${seq}-${Date.now()}@example.com`,
          type: 'PRIVATE',
        },
      })
    ).id;
  }

  async function createRequest(
    customerId: string,
    extra: Partial<Prisma.SignatureRequestUncheckedCreateInput> = {},
  ) {
    const id = crypto.randomUUID();
    await prisma.signatureRequest.create({
      data: {
        id,
        tenant_id: tenant.tenantId,
        site_id: siteId,
        legal_entity_id: legalEntityId,
        connection_id: connectionId,
        kind: 'CUSTOMER_PRIVACY_DECLARATION',
        privacy_template_version_id: privacyVersionId,
        customer_id: customerId,
        channel: 'TABLET',
        status: 'PREPARING',
        external_folder_id: id,
        document_sha256: 'a'.repeat(64),
        ...extra,
      },
    });
    return id;
  }

  it('ends an open PREPARING request with its events and deletes the customer', async () => {
    const customerId = await createCustomer();
    const requestId = await createRequest(customerId);
    await prisma.signatureRequestEvent.create({
      data: {
        tenant_id: tenant.tenantId,
        signature_request_id: requestId,
        type: 'CREATED',
        to_status: 'PREPARING',
        observation_key: `created-${requestId}`,
      },
    });

    const res = await deleteCustomer(customerId).expect(200);
    expect(res.body).toMatchObject({ id: customerId });
    expect(await prisma.customer.count({ where: { id: customerId } })).toBe(0);
    expect(
      await prisma.signatureRequest.count({ where: { id: requestId } }),
    ).toBe(0);
    expect(
      await prisma.signatureRequestEvent.count({
        where: { signature_request_id: requestId },
      }),
    ).toBe(0);
  });

  it('keeps the customer and answers CUSTOMER_HAS_SIGNATURE_PROOF for a SIGNED request', async () => {
    const customerId = await createCustomer();
    const requestId = await createRequest(customerId, {
      status: 'SIGNED',
      signed_at: new Date(),
    });
    const res = await deleteCustomer(customerId).expect(409);
    expect(res.body.code).toBe('CUSTOMER_HAS_SIGNATURE_PROOF');
    expect(await prisma.customer.count({ where: { id: customerId } })).toBe(1);
    expect(
      await prisma.signatureRequest.count({ where: { id: requestId } }),
    ).toBe(1);
  });

  it('answers CUSTOMER_HAS_SIGNATURE_PROOF for a privacy receipt', async () => {
    const customerId = await createCustomer();
    await prisma.customerPrivacyNoticeReceipt.create({
      data: {
        tenant_id: tenant.tenantId,
        controller_legal_entity_id: legalEntityId,
        customer_id: customerId,
        template_version_id: privacyVersionId,
        notice_text_version: '2026-12',
        notice_sha256: 'a'.repeat(64),
        language: 'de',
        supplied_at: new Date(),
        source: 'SIGNATURE',
        delivery_channel: 'TABLET',
        evidence: {},
      },
    });
    const res = await deleteCustomer(customerId).expect(409);
    expect(res.body.code).toBe('CUSTOMER_HAS_SIGNATURE_PROOF');
  });

  it('answers CUSTOMER_IS_COST_BEARER_PAYER for a cost bearer payer', async () => {
    const customerId = await createCustomer();
    await prisma.costBearerPayer.create({
      data: {
        tenant_id: tenant.tenantId,
        cost_bearer: 'WARRANTY',
        payer_customer_id: customerId,
      },
    });
    const res = await deleteCustomer(customerId).expect(409);
    expect(res.body.code).toBe('CUSTOMER_IS_COST_BEARER_PAYER');
    expect(await prisma.customer.count({ where: { id: customerId } })).toBe(1);
  });
});
