import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { einvoiceProfiles } from '../src/finance/einvoice/einvoice-profile.registry.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';

const RELEASE_ID = 'release-aut4292';

const SELLER_FACTS = {
  seller_contact_name: 'Erika Muster',
  electronic_address: 'rechnung@example.com',
  electronic_address_scheme: 'EM',
  payment_means_code: '58',
  profile_codes: ['XRECHNUNG_CII_3_0'],
  enabled: true,
};

describe('E-invoice master data (AUT-4292)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let authToken: string;
  let customerId: string;
  let legalEntityId: string;
  let previousReleaseId: string | undefined;

  beforeAll(async () => {
    previousReleaseId = process.env.E_INVOICE_RELEASE_ID;
    process.env.E_INVOICE_RELEASE_ID = RELEASE_ID;
    app = await createE2eApp();
    base = app.get<PrismaService>(PrismaService);
    tenant = await createTestTenant(base);
    prisma = createTenantAwarePrisma(base, tenant.tenantId);
    authToken = createTestAuthToken(app.get(AuthService), tenant);
    await seedReadySellerAndAccountingProfile(prisma, tenant.tenantId);
    customerId = (await seedInvoiceReadyCustomer(prisma, tenant.tenantId)).id;
    legalEntityId = (
      await prisma.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId },
      })
    ).id;
    await prisma.legalEntity.update({
      where: { id: legalEntityId },
      data: {
        iban: 'AT611904300234573201',
        email: 'buchhaltung@example.com',
        phone: '+43 1 2345678',
      },
    });
    await prisma.legalEntityEInvoiceSetting.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: legalEntityId,
        entitled: true,
      },
    });
  });

  afterAll(async () => {
    if (previousReleaseId === undefined) {
      delete process.env.E_INVOICE_RELEASE_ID;
    } else {
      process.env.E_INVOICE_RELEASE_ID = previousReleaseId;
    }
    await teardownTestApp(app, prisma);
  });

  const send = (
    method: 'get' | 'post' | 'put' | 'patch',
    url: string,
    bearer = `Bearer ${authToken}`,
  ) =>
    request(app.getHttpServer())
      [method](url)
      .set('Authorization', bearer);

  const bearers = new Map<string, string>();
  async function bearerOf(role: 'SALES' | 'ACCOUNTING' | 'TECH') {
    const token =
      bearers.get(role) ??
      (await createMemberBearer(base, app.get(AuthService), tenant, role));
    bearers.set(role, token);
    return token;
  }

  const sellerUrl = () => `/api/legal-entities/${legalEntityId}/e-invoicing`;

  async function recordEvidence(releaseId: string): Promise<void> {
    const gates = [
      'G1_RENDERING',
      'G1_PACKAGING',
      'G1_VALIDATION',
      'G2_BUNDLE',
      'G3_ACCEPTANCE',
    ] as const;
    await prisma.eInvoiceReleaseEvidence.createMany({
      data: gates.map((gate) => ({
        tenant_id: tenant.tenantId,
        legal_entity_id: legalEntityId,
        gate,
        release_id: releaseId,
        bundle_sha256:
          gate === 'G2_BUNDLE' ? einvoiceProfiles[1].bundleSha256 : '',
        evidence_reference: 'test',
        approved_by: 'test',
        approved_at: new Date(),
      })),
    });
  }

  async function createDraftInvoice(): Promise<string> {
    const order = await send('post', '/api/sales-orders')
      .send({
        customer_id: customerId,
        items: [
          { description: 'Teil', quantity: 1, unit_price: 100, tax_rate: 20 },
        ],
      })
      .expect(201);
    const invoice = await send(
      'post',
      `/api/sales-orders/${order.body.id}/create-invoice`,
    ).expect(201);
    return invoice.body.id as string;
  }

  it('rejects activation while the release evidence is missing or stale', async () => {
    const missing = await send('patch', sellerUrl())
      .send(SELLER_FACTS)
      .expect(409);
    expect(missing.body.code).toBe('E_INVOICE_RELEASE_EVIDENCE_MISSING');

    await recordEvidence('release-before');
    const stale = await send('patch', sellerUrl())
      .send(SELLER_FACTS)
      .expect(409);
    expect(stale.body.code).toBe('E_INVOICE_RELEASE_EVIDENCE_MISSING');
    const read = await send('get', sellerUrl()).expect(200);
    expect(read.body).toMatchObject({ enabled: false, entitled: true });
  });

  it('activates a complete seller and saves the recipient facts', async () => {
    await recordEvidence(RELEASE_ID);
    const seller = await send('patch', sellerUrl())
      .send(SELLER_FACTS)
      .expect(200);
    expect(seller.body).toMatchObject({
      enabled: true,
      missing_fields: [],
      missing_gates: [],
    });

    await send('put', `/api/customers/${customerId}/e-invoice-recipient`)
      .send({
        legal_entity_id: legalEntityId,
        customer_type: 'B2B',
        required_profile: 'XRECHNUNG_CII_3_0',
        buyer_reference: 'LW-1',
      })
      .expect(200);
    const list = await send(
      'get',
      `/api/customers/${customerId}/e-invoice-recipient`,
    ).expect(200);
    expect(list.body).toMatchObject({
      available: true,
      recipients: [{ buyer_reference: 'LW-1' }],
    });
  });

  it('keeps the explicit references of a draft when the bill-to party changes', async () => {
    const invoiceId = await createDraftInvoice();
    const url = `/api/invoices/${invoiceId}/e-invoice-recipient`;
    const other = await prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        type: 'PRIVATE',
        first_name: 'Ohne',
        last_name: 'Angaben',
      },
    });

    const saved = await send('patch', url)
      .send({ purchase_order_reference: 'PO-7' })
      .expect(200);
    expect(saved.body).toMatchObject({
      customer_type: 'B2B',
      defaults: { buyer_reference: 'LW-1' },
      overrides: { purchase_order_reference: 'PO-7' },
    });
    const preview = await send('get', `${url}?customerId=${other.id}`).expect(
      200,
    );
    expect(preview.body).toMatchObject({
      customer_type: null,
      defaults: { buyer_reference: null },
      overrides: { purchase_order_reference: 'PO-7' },
    });
  });

  it.each([
    ['BT-41', { seller_contact_name: null }],
    ['BT-84', { iban: null }],
  ])(
    'EI07: refuses activation and stops before numbering when %s is missing',
    async (_field, removed) => {
      const invoiceId = await createDraftInvoice();
      const before = await prisma.legalEntity.findFirstOrThrow({
        where: { id: legalEntityId },
      });
      await prisma.legalEntity.update({
        where: { id: legalEntityId },
        data: removed,
      });

      // Only switching on is checked, so start from a switched-off seller.
      const setEnabled = (enabled: boolean) =>
        prisma.legalEntityEInvoiceSetting.updateMany({
          where: { legal_entity_id: legalEntityId },
          data: { enabled },
        });
      await setEnabled(false);
      // The stored IBAN is gone; the contact name has to be left out of the request.
      const activation = await send('patch', sellerUrl()).send({
        ...SELLER_FACTS,
        ...('seller_contact_name' in removed ? removed : {}),
      });
      expect([activation.status, activation.body.code]).toEqual([
        422,
        'E_INVOICE_SELLER_DATA_INCOMPLETE',
      ]);

      await setEnabled(true);

      const res = await send(
        'put',
        `/api/sales/invoices/${invoiceId}/finalize`,
      );

      expect([res.status, res.body.code]).toEqual([
        409,
        'E_INVOICE_SELLER_DATA_INCOMPLETE',
      ]);
      await expect(
        prisma.invoice.findFirstOrThrow({ where: { id: invoiceId } }),
      ).resolves.toMatchObject({ status: 'DRAFT', invoice_number: null });
      await expect(
        prisma.invoiceSequence.count({
          where: { tenant_id: tenant.tenantId },
        }),
      ).resolves.toBe(0);
      await prisma.legalEntity.update({
        where: { id: legalEntityId },
        data: {
          iban: before.iban,
          seller_contact_name: before.seller_contact_name,
        },
      });
    },
  );

  it.each([
    ['SALES', 'patch', 'seller'],
    ['ACCOUNTING', 'patch', 'seller'],
    ['TECH', 'get', 'seller'],
    ['TECH', 'put', 'recipient'],
    ['ACCOUNTING', 'patch', 'invoice'],
  ] as const)('refuses %s: %s %s with 403', async (role, method, target) => {
    const bearer = await bearerOf(role);
    const url = {
      seller: sellerUrl(),
      recipient: `/api/customers/${customerId}/e-invoice-recipient`,
      invoice: `/api/invoices/${legalEntityId}/e-invoice-recipient`,
    }[target];

    const res = await send(method, url, bearer).send({});
    expect(res.status).toBe(403);
  });
});
