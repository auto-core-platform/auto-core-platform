import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';

describe('E-invoice gate at issuance (AUT-4289)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let authToken: string;
  let tenantId: string;
  let customerId: string;
  let legalEntityId: string;

  beforeAll(async () => {
    app = await createE2eApp();
    const base = app.get<PrismaService>(PrismaService);
    const tenant = await createTestTenant(base);
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(base, tenantId);
    authToken = createTestAuthToken(app.get(AuthService), tenant);
    await seedReadySellerAndAccountingProfile(prisma, tenantId);
    customerId = (await seedInvoiceReadyCustomer(prisma, tenantId)).id;
    legalEntityId = (
      await prisma.legalEntity.findFirstOrThrow({
        where: { tenant_id: tenantId },
      })
    ).id;
    await prisma.eInvoiceRecipientRequirement.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: legalEntityId,
        customer_id: customerId,
        customer_type: 'B2B',
        required_profile: 'XRECHNUNG_CII_3_0',
      },
    });
  });

  afterAll(async () => {
    await teardownTestApp(app, prisma);
  });

  const send = (method: 'post' | 'put', url: string) =>
    request(app.getHttpServer())
      [method](url)
      .set('Authorization', `Bearer ${authToken}`);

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

  it.each([
    ['inactive', false, 'E_INVOICE_PROFILE_INACTIVE'],
    ['activated but unsupported', true, 'E_INVOICE_PROFILE_UNSUPPORTED'],
  ])(
    'EI02: issuance fails without a PDF fallback when the mandated profile is %s',
    async (_name, active, code) => {
      const switches = { entitled: active, enabled: active };
      await prisma.legalEntityEInvoiceSetting.upsert({
        where: {
          tenant_id_legal_entity_id: {
            tenant_id: tenantId,
            legal_entity_id: legalEntityId,
          },
        },
        create: {
          tenant_id: tenantId,
          legal_entity_id: legalEntityId,
          ...switches,
        },
        update: switches,
      });
      // AUT-4292: an activated seller needs complete data before the writer check.
      await prisma.legalEntity.update({
        where: { id: legalEntityId },
        data: {
          iban: 'AT611904300234573201',
          email: 'buchhaltung@example.com',
          phone: '+43 1 2345678',
          seller_contact_name: 'Erika Muster',
          electronic_address: 'rechnung@example.com',
          electronic_address_scheme: 'EM',
          payment_means_code: '58',
        },
      });
      const invoiceId = await createDraftInvoice();

      const res = await send(
        'put',
        `/api/sales/invoices/${invoiceId}/finalize`,
      ).expect(409);

      expect(res.body.code).toBe(code);
      await expect(
        prisma.invoice.findFirstOrThrow({ where: { id: invoiceId } }),
      ).resolves.toMatchObject({
        status: 'DRAFT',
        invoice_number: null,
        snapshot: null,
        pdf_storage_key: null,
      });
      await expect(
        prisma.invoiceSequence.count({ where: { tenant_id: tenantId } }),
      ).resolves.toBe(0);
    },
  );
});
