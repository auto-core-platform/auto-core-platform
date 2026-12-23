import { INestApplication } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  seedTestTenantMember,
  TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(60000);

const OLD_DOCUMENTS = 350;
const day = new Date('2024-03-01T00:00:00.000Z');

/** One customer with a record in each section that AUT-4414 adds. */
async function seedCustomer(prisma: PrismaService, tenant: TestTenantResult) {
  const tenant_id = tenant.tenantId;
  const db = createTenantAwarePrisma(prisma, tenant_id);
  const site = await db.site.findFirstOrThrow({ where: { tenant_id } });
  const customer = await db.customer.create({
    data: {
      tenant_id,
      first_name: 'Erika',
      last_name: `Muster-${tenant_id}`,
      email: `erika-4414-${tenant_id}@example.com`,
    },
  });
  const vehicle = await db.vehicle.create({
    data: {
      tenant_id,
      customer_id: customer.id,
      make: 'VW',
      model: 'Golf',
      year: 2020,
    },
  });

  const job = await db.importJob.create({
    data: {
      tenant_id,
      entity_type: 'CUSTOMER',
      source_system: 'legacy-dms',
      file_name: 'history.csv',
      file_sha256: '0'.repeat(64),
      mapping_json: {},
      options_json: {},
      totals_json: {},
    },
  });
  const documents = Array.from({ length: OLD_DOCUMENTS }, (_, index) => ({
    id: crypto.randomUUID(),
    tenant_id,
    customer_id: customer.id,
    source_system: 'legacy-dms',
    external_id: `OLD-${index}`,
    doc_type: 'INVOICE' as const,
    origin: 'PRIOR_SYSTEM' as const,
    doc_no: `OLD-${index}`,
    doc_date: day,
    currency: 'EUR',
    net_total: 10,
    vat_total: 2,
    gross_total: 12,
    payload_json: { source_row: { purchase_cost: 'INTERNAL-COST' } },
    payload_sha256: '0'.repeat(64),
    retain_until: day,
    import_job_id: job.id,
  }));
  await db.legacyDocument.createMany({ data: documents });
  await db.legacyDocumentLine.createMany({
    data: documents.map((document) => ({
      tenant_id,
      legacy_document_id: document.id,
      line_no: 1,
      line_type: 'PART' as const,
      code: 'P1',
      description: 'Ölfilter',
      quantity: 1,
      unit_price: 10,
      net: 10,
      vat_rate: 20,
      payload_json: { quantity: '1.000', net: '10.00' },
    })),
  });

  const invoice = await db.invoice.create({
    data: {
      tenant_id,
      site_id: site.id,
      legal_entity_id: site.legal_entity_id,
      customer_id: customer.id,
      status: 'FINALIZED',
      invoice_number: `RE-4414-${tenant_id}`,
      due_date: new Date(),
      total_net: 100,
      total_tax: 20,
      total_gross: 120,
    },
  });
  await db.creditNote.create({
    data: {
      tenant_id,
      site_id: site.id,
      legal_entity_id: site.legal_entity_id,
      original_invoice_id: invoice.id,
      date: new Date(),
      reason: 'Kulanz',
    },
  });
  await db.payment.create({
    data: {
      tenant_id,
      site_id: site.id,
      legal_entity_id: site.legal_entity_id,
      invoice_id: invoice.id,
      status: 'SETTLED',
      method: 'CASH',
      amount: 120,
      currency: 'EUR',
      idempotency_key: `4414-${tenant_id}`,
      request_hash: '4414',
    },
  });
  await db.tyreSet.create({
    data: {
      tenant_id,
      site_id: site.id,
      customer_id: customer.id,
      vehicle_id: vehicle.id,
      number: `R-4414-${Date.now()}`,
      label: 'Winterreifen',
      season: 'WINTER',
    },
  });
  await db.vehiclePurchase.create({
    data: {
      tenant_id,
      site_id: site.id,
      purchase_number: 'AK-4414',
      seller_type: 'CUSTOMER',
      customer_id: customer.id,
      make: 'Opel',
      model: 'Corsa',
      year: 2015,
      purchase_price: 4000,
    },
  });
  // Bought from a company, owned by this customer before: the price was not paid to the customer.
  await db.vehiclePurchase.create({
    data: {
      tenant_id,
      site_id: site.id,
      purchase_number: 'AK-4414-PREV',
      seller_type: 'VENDOR',
      previous_owner_customer_id: customer.id,
      make: 'Opel',
      model: 'Astra',
      year: 2016,
      purchase_price: 5432.1,
    },
  });
  await db.vehicleSale.create({
    data: {
      tenant_id,
      site_id: site.id,
      sale_number: 'VK-4414',
      vehicle_id: vehicle.id,
      customer_id: customer.id,
      sale_price: 9000,
      cost_basis_snapshot: 7654.32,
      purchase_price_snapshot: 7000,
      margin_vat_snapshot: 333.33,
    },
  });
  return { db, customerId: customer.id };
}

describe('Art. 15 export of linked records (AUT-4414 e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let tenants: TestTenantResult[];
  let adminToken: string;
  let salesToken: string;
  let customerId: string;
  let otherCustomerId: string;
  let emptyCustomerId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();
    app = moduleFixture.createNestApplication();
    app.setGlobalPrefix('api');
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    prisma = app.get(PrismaService);
    const authService = app.get(AuthService);

    tenants = [
      await createTestTenant(prisma, 'aut4414'),
      await createTestTenant(prisma, 'aut4414-other'),
    ];
    adminToken = createTestAuthToken(authService, tenants[0], {
      role: 'ADMIN',
    });
    const salesUser = await prisma.user.create({
      data: {
        firebaseUid: `e2e-sales-4414-${tenants[0].tenantId}`,
        email: `sales-4414-${tenants[0].tenantId}@example.com`,
      },
    });
    await seedTestTenantMember(prisma, {
      tenantId: tenants[0].tenantId,
      userId: salesUser.id,
      role: 'SALES',
    });
    salesToken = createTestAuthToken(authService, tenants[0], {
      sub: salesUser.firebaseUid ?? undefined,
      email: salesUser.email ?? undefined,
      role: 'SALES',
    });
    const seeded = await seedCustomer(prisma, tenants[0]);
    customerId = seeded.customerId;
    otherCustomerId = (await seedCustomer(prisma, tenants[1])).customerId;
    emptyCustomerId = (
      await seeded.db.customer.create({
        data: {
          tenant_id: tenants[0].tenantId,
          first_name: 'Lea',
          last_name: 'Leer',
        },
      })
    ).id;
  });

  afterAll(async () => {
    for (const { tenantId } of tenants) {
      await createTenantAwarePrisma(prisma, tenantId).payment.deleteMany({});
      await cleanupTestTenantGraph(prisma, tenantId);
    }
    await teardownTestApp(app);
  });

  const art15 = (id: string, token = adminToken) =>
    request(app.getHttpServer())
      .get(`/api/customers/${id}/art15-export`)
      .set('Authorization', `Bearer ${token}`);

  it('WHEN the customer has old documents, a credit note, a payment, tyres and car deals THEN all are exported', async () => {
    const { body } = await art15(customerId).expect(200);

    expect(body.legacy_documents).toHaveLength(OLD_DOCUMENTS);
    expect(body.legacy_documents[0].jobs[0].lines[0]).toMatchObject({
      description: 'Ölfilter',
      net: '10.00',
    });
    expect(body.credit_notes).toEqual([
      expect.objectContaining({ reason: 'Kulanz' }),
    ]);
    expect(body.payments).toEqual([
      expect.objectContaining({ method: 'CASH' }),
    ]);
    expect(body.tyre_sets).toEqual([
      expect.objectContaining({ label: 'Winterreifen' }),
    ]);
    expect(body.vehicle_purchases).toEqual([
      expect.objectContaining({
        customer_role: 'SELLER',
        purchase_number: 'AK-4414',
      }),
      expect.objectContaining({
        customer_role: 'PREVIOUS_OWNER',
        purchase_number: 'AK-4414-PREV',
      }),
    ]);
    expect(body.vehicle_sales).toEqual([
      expect.objectContaining({ sale_number: 'VK-4414' }),
    ]);
  });

  it('WHEN the car sale has internal cost figures THEN the export leaves them out', async () => {
    const { text } = await art15(customerId).expect(200);

    for (const secret of [
      'INTERNAL-COST',
      'cost_basis',
      'purchase_price_snapshot',
      'margin_vat',
      '7654.32',
      '5432.1',
    ]) {
      expect(text).not.toContain(secret);
    }
  });

  it('WHEN the customer has no linked records THEN every new section is empty', async () => {
    const { body } = await art15(emptyCustomerId).expect(200);

    for (const section of [
      'legacy_documents',
      'credit_notes',
      'payments',
      'tyre_sets',
      'vehicle_purchases',
      'vehicle_sales',
      'booking_requests',
    ]) {
      expect(body[section]).toEqual([]);
    }
  });

  it('WHEN the customer belongs to another tenant THEN the export is 404', async () => {
    await art15(otherCustomerId).expect(404);
  });

  it('WHEN a SALES user asks for the export THEN it is 403', async () => {
    await art15(customerId, salesToken).expect(403);
  });
});
