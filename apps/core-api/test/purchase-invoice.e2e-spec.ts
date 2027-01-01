import { AuthService } from '../src/auth/auth.service.js';
import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AppModule } from './../src/app.module.js';
import { createGlobalValidationPipe } from './../src/common/index.js';
import { PrismaService } from './../src/prisma/prisma.service.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createMemberBearer,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import { seedTenantLockDate } from './fiscal-lock-test-utils.js';

describe('PurchaseInvoice (e2e)', () => {
  let app: INestApplication;
  let authToken: string;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let testTenantResult: TestTenantResult;
  let vendorId: string;
  let catalogItemId: string;
  let purchaseOrderId: string;
  let purchaseOrderItemId: string;

  beforeAll(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    app.useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    basePrisma = app.get<PrismaService>(PrismaService);

    const testTenant = await createTestTenant(basePrisma);
    testTenantResult = testTenant;
    tenantId = testTenant.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    authToken = createTestAuthToken(app.get(AuthService), testTenant);

    // Setup Test Data
    const vendor = await prisma.vendor.create({
      data: {
        tenant_id: tenantId,
        name: 'Test Invoice Vendor',
        email: `invoice-vendor-${Date.now()}@example.com`,
        account_number: 'INV123',
      },
    });
    vendorId = vendor.id;

    const catalogItem = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `PI-TEST-ITEM-${Date.now()}`,
        name: 'Invoice Test Item',
        cost_price: 10,
        retail_price: 20,
      },
    });
    catalogItemId = catalogItem.id;

    // Create PO and Receive Items
    const po = await prisma.purchaseOrder.create({
      data: {
        tenant_id: tenantId,
        vendor_id: vendorId,
        order_number: `PO-INV-${Date.now()}`,
        status: 'COMPLETED', // Simulating received
        items: {
          create: {
            tenant_id: tenantId,
            catalog_item_id: catalogItemId,
            quantity: 10,
            quantity_received: 10, // Full receipt
            unit_cost: 10,
          },
        },
      },
      include: { items: true },
    });
    purchaseOrderId = po.id;
    purchaseOrderItemId = po.items[0].id;
  });

  afterAll(async () => {
    // Cleanup
    await prisma.purchaseInvoicePayment.deleteMany();
    await prisma.purchaseInvoiceLine.deleteMany();
    await prisma.purchaseInvoice.deleteMany();
    await prisma.purchaseReceiptLine.deleteMany();
    await prisma.purchaseReceipt.deleteMany();
    await prisma.purchaseOrderItem.deleteMany();
    await prisma.purchaseOrder.deleteMany();
    await prisma.catalogItem.deleteMany();
    await prisma.vendor.deleteMany();
    await prisma.brand.deleteMany();
    if (tenantId) {
      await cleanupTestTenantGraph(basePrisma, tenantId);
    }
    await teardownTestApp(app, basePrisma);
  });

  it('/vendors/:id/unbilled-receipts (GET)', async () => {
    // Reset for isolation
    await prisma.purchaseOrderItem.updateMany({
      where: { id: purchaseOrderItemId },
      data: { quantity_invoiced: 0 },
    });

    const response = await request(app.getHttpServer())
      .get(`/vendors/${vendorId}/unbilled-receipts`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(response.body).toHaveLength(1);
    expect(response.body[0].purchaseOrderItemId).toBe(purchaseOrderItemId);
    expect(response.body[0].quantityPending).toBe(10);
  });

  it('/purchase-invoices (POST) - Create Draft', async () => {
    // Reset for isolation
    await prisma.purchaseOrderItem.updateMany({
      where: { id: purchaseOrderItemId },
      data: { quantity_invoiced: 0 },
    });

    const createDto = {
      vendorId: vendorId,
      vendorInvoiceNumber: 'INV-001',
      invoiceDate: new Date().toISOString().slice(0, 10),
      dueDate: new Date().toISOString().slice(0, 10),
      items: [
        {
          purchaseOrderItemId: purchaseOrderItemId,
          description: 'Invoice Test Item',
          quantity: 5,
          unitPrice: 10,
        },
      ],
    };

    const response = await request(app.getHttpServer())
      .post('/purchase-invoices')
      .set('Authorization', `Bearer ${authToken}`)
      .send(createDto)
      .expect(201);

    expect(response.body.status).toBe('DRAFT');
    expect(response.body.total_amount).toBe('60');

    // Verify PO Item updated
    const poItem = await prisma.purchaseOrderItem.findFirst({
      where: { id: purchaseOrderItemId },
    });
    expect(Number(poItem?.quantity_invoiced)).toBe(5);
  });

  it('/vendors/:id/unbilled-receipts (GET) - Check Remaining', async () => {
    // Make this test deterministic by setting the state it expects
    await prisma.purchaseOrderItem.updateMany({
      where: { id: purchaseOrderItemId },
      data: { quantity_invoiced: 5 },
    });

    const response = await request(app.getHttpServer())
      .get(`/vendors/${vendorId}/unbilled-receipts`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(response.body[0].quantityPending).toBe(5); // 10 received - 5 invoiced
  });

  it('/purchase-invoices (POST) - A draft takes the paper quantity above the delivered one (AUT-4594)', async () => {
    // Ensure we start with 5 already invoiced
    await prisma.purchaseOrderItem.updateMany({
      where: { id: purchaseOrderItemId },
      data: { quantity_invoiced: 5 },
    });

    const createDto = {
      vendorId: vendorId,
      vendorInvoiceNumber: 'INV-002',
      invoiceDate: new Date().toISOString().slice(0, 10),
      dueDate: new Date().toISOString().slice(0, 10),
      items: [
        {
          purchaseOrderItemId: purchaseOrderItemId,
          description: 'Over Invoice Item',
          quantity: 6, // Only 5 pending
          unitPrice: 10,
        },
      ],
    };

    const created = await request(app.getHttpServer())
      .post('/purchase-invoices')
      .set('Authorization', `Bearer ${authToken}`)
      .send(createDto)
      .expect(201);
    expect(Number(created.body.lines[0].quantity)).toBe(6);
    // Leave the order line as the following tests expect it.
    await request(app.getHttpServer())
      .delete(`/purchase-invoices/${created.body.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
  });

  it('/purchase-invoices (POST) - Rejects a huge quantity with 400 instead of 500 (AUT-1543)', async () => {
    const res = await request(app.getHttpServer())
      .post('/purchase-invoices')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        vendorId: vendorId,
        vendorInvoiceNumber: 'INV-HUGE-QTY',
        invoiceDate: new Date().toISOString().slice(0, 10),
        dueDate: new Date().toISOString().slice(0, 10),
        items: [{ description: 'Huge', quantity: 100000000, unitPrice: 1 }],
      })
      .expect(400);
    expect(res.body.code).toBe('PURCHASE_INVOICE_QTY_TOO_LARGE');
  });

  it('/purchase-invoices (POST) - Rejects negative quantity and keeps quantity_invoiced', async () => {
    await prisma.purchaseOrderItem.updateMany({
      where: { id: purchaseOrderItemId },
      data: { quantity_invoiced: 5 },
    });

    const res = await request(app.getHttpServer())
      .post('/purchase-invoices')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        vendorId: vendorId,
        vendorInvoiceNumber: 'INV-NEG',
        invoiceDate: new Date().toISOString().slice(0, 10),
        dueDate: new Date().toISOString().slice(0, 10),
        items: [
          {
            purchaseOrderItemId: purchaseOrderItemId,
            description: 'Negative Item',
            quantity: -2,
            unitPrice: 10,
          },
        ],
      })
      .expect(400);

    expect(res.body.code).toBe('PURCHASE_INVOICE_QUANTITY_NOT_POSITIVE');

    const poItem = await prisma.purchaseOrderItem.findFirst({
      where: { id: purchaseOrderItemId },
    });
    expect(Number(poItem?.quantity_invoiced)).toBe(5);
  });

  it('AUT-2883: allows 19, 7 and 0 % at a German legal entity and names them in the error', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const base = { vendorId, invoiceDate: today, dueDate: today };
    const post = (vendorInvoiceNumber: string, taxRate: number) =>
      request(app.getHttpServer())
        .post('/purchase-invoices')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          ...base,
          vendorInvoiceNumber,
          items: [{ description: 'X', quantity: 1, unitPrice: 100, taxRate }],
        });
    const setCountry = (country: 'AT' | 'DE') =>
      prisma.legalEntity.updateMany({
        where: { tenant_id: tenantId },
        data: { country_iso: country },
      });

    await setCountry('DE');
    try {
      const policy = await request(app.getHttpServer())
        .get('/purchase-invoices/tax-policy')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(policy.body).toEqual({
        country: 'DE',
        allowedRates: [19, 7, 0],
        defaultRate: 19,
      });

      const ok19 = await post('INV-DE-19', 19).expect(201);
      expect(Number(ok19.body.total_amount)).toBe(119);
      await post('INV-DE-7', 7).expect(201);
      await post('INV-DE-0', 0).expect(201);
      const bad = await post('INV-DE-20', 20).expect(400);
      expect(bad.body.code).toBe('PURCHASE_INVOICE_TAX_RATE_NOT_ALLOWED');
      expect(bad.body.rates).toBe('19, 7, 0');
    } finally {
      await setCountry('AT');
    }

    const policyAt = await request(app.getHttpServer())
      .get('/purchase-invoices/tax-policy')
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(policyAt.body.allowedRates).toEqual([20, 13, 10, 0]);
    await post('INV-AT-20', 20).expect(201);
    const badAt = await post('INV-AT-19', 19).expect(400);
    expect(badAt.body.rates).toBe('20, 13, 10, 0');
  });

  it('rejects a VAT rate outside 0/10/13/20 with 400 and stores the tax code (AUT-1536)', async () => {
    const base = {
      vendorId: vendorId,
      invoiceDate: new Date().toISOString().slice(0, 10),
      dueDate: new Date().toISOString().slice(0, 10),
    };
    const bad = await request(app.getHttpServer())
      .post('/purchase-invoices')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        ...base,
        vendorInvoiceNumber: 'INV-TAX-BAD',
        items: [{ description: 'X', quantity: 1, unitPrice: 10, taxRate: 19 }],
      })
      .expect(400);
    expect(bad.body.code).toBe('PURCHASE_INVOICE_TAX_RATE_NOT_ALLOWED');

    const ok = await request(app.getHttpServer())
      .post('/purchase-invoices')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        ...base,
        vendorInvoiceNumber: 'INV-TAX-RC',
        items: [
          {
            description: 'X',
            quantity: 1,
            unitPrice: 10,
            taxRate: 0,
            taxCode: 'REVERSE_CHARGE',
          },
        ],
      })
      .expect(201);
    expect(ok.body.lines[0].tax_code).toBe('REVERSE_CHARGE');
  });

  it('rejects VAT on an intra-community line with 400 and a field, and pays the net at rate 0 (AUT-2570)', async () => {
    const base = {
      vendorId: vendorId,
      invoiceDate: new Date().toISOString().slice(0, 10),
      dueDate: new Date().toISOString().slice(0, 10),
    };
    const line = (taxRate: number) => ({
      description: 'EU',
      quantity: 1,
      unitPrice: 100,
      taxRate,
      taxCode: 'INTRA_COMMUNITY',
    });
    const bad = await request(app.getHttpServer())
      .post('/purchase-invoices')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ ...base, vendorInvoiceNumber: 'INV-IG-20', items: [line(20)] })
      .expect(400);
    expect(bad.body.code).toBe(
      'PURCHASE_INVOICE_TAX_RATE_NOT_ALLOWED_FOR_TAX_CODE',
    );
    expect(bad.body.field_issues).toEqual([
      {
        field: 'items[0].taxRate',
        code: 'PURCHASE_INVOICE_TAX_RATE_NOT_ALLOWED_FOR_TAX_CODE',
      },
    ]);
    expect(
      await prisma.purchaseInvoice.count({
        where: { vendor_invoice_number: 'INV-IG-20' },
      }),
    ).toBe(0);

    const ok = await request(app.getHttpServer())
      .post('/purchase-invoices')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ ...base, vendorInvoiceNumber: 'INV-IG-0', items: [line(0)] })
      .expect(201);
    expect(Number(ok.body.total_amount)).toBe(100);
  });

  it('AUT-3267: refuses a mistyped bill year on create and update with a field issue', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const thisYear = Number(today.slice(0, 4));
    const bill = (invoiceDate: string) => ({
      vendorId,
      vendorInvoiceNumber: 'INV-3267',
      invoiceDate,
      dueDate: invoiceDate,
      items: [{ description: 'Freight', quantity: 1, unitPrice: 10 }],
    });
    const expected = {
      code: 'PURCHASE_INVOICE_DATE_OUT_OF_RANGE',
      field_issues: [
        { field: 'invoiceDate', code: 'PURCHASE_INVOICE_DATE_OUT_OF_RANGE' },
      ],
    };

    const draft = await request(app.getHttpServer())
      .post('/purchase-invoices')
      .set('Authorization', `Bearer ${authToken}`)
      .send(bill(today))
      .expect(201);

    for (const year of [thisYear - 100, thisYear + 180]) {
      const invoiceDate = `${year}-06-01`;
      const created = await request(app.getHttpServer())
        .post('/purchase-invoices')
        .set('Authorization', `Bearer ${authToken}`)
        .send(bill(invoiceDate))
        .expect(400);
      expect(created.body).toMatchObject(expected);

      const updated = await request(app.getHttpServer())
        .patch(`/purchase-invoices/${(draft.body as { id: string }).id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send(bill(invoiceDate))
        .expect(400);
      expect(updated.body).toMatchObject(expected);
    }
  });

  it('Post Invoice', async () => {
    // Reset for isolation
    await prisma.purchaseOrderItem.updateMany({
      where: { id: purchaseOrderItemId },
      data: { quantity_invoiced: 0 },
    });

    // Create another draft first
    const createDto = {
      vendorId: vendorId,
      vendorInvoiceNumber: 'INV-003',
      invoiceDate: new Date().toISOString().slice(0, 10),
      dueDate: new Date().toISOString().slice(0, 10),
      items: [
        {
          purchaseOrderItemId: purchaseOrderItemId,
          description: 'Post Test Item',
          quantity: 5,
          unitPrice: 10,
        },
      ],
    };

    const draft = await request(app.getHttpServer())
      .post('/purchase-invoices')
      .set('Authorization', `Bearer ${authToken}`)
      .send(createDto)
      .expect(201);

    const response = await request(app.getHttpServer())
      .patch(`/purchase-invoices/${draft.body.id}/post`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(response.body.status).toBe('POSTED');
  });

  it('Prevent Posting Empty Invoice', async () => {
    const createDto = {
      vendorId: vendorId,
      vendorInvoiceNumber: 'INV-EMPTY',
      invoiceDate: new Date().toISOString().slice(0, 10),
      dueDate: new Date().toISOString().slice(0, 10),
      items: [],
    };

    const draft = await request(app.getHttpServer())
      .post('/purchase-invoices')
      .set('Authorization', `Bearer ${authToken}`)
      .send(createDto)
      .expect(201);

    await request(app.getHttpServer())
      .patch(`/purchase-invoices/${draft.body.id}/post`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(400);
  });

  it('Pay Invoice', async () => {
    // Reset for isolation
    await prisma.purchaseOrderItem.updateMany({
      where: { id: purchaseOrderItemId },
      data: { quantity_invoiced: 0 },
    });

    // Create and Post an invoice first
    const createDto = {
      vendorId: vendorId,
      vendorInvoiceNumber: 'INV-PAY-TEST',
      invoiceDate: new Date().toISOString().slice(0, 10),
      dueDate: new Date().toISOString().slice(0, 10),
      items: [
        {
          purchaseOrderItemId: purchaseOrderItemId,
          description: 'Pay Test Item',
          quantity: 1,
          unitPrice: 10,
        },
      ],
    };

    const draft = await request(app.getHttpServer())
      .post('/purchase-invoices')
      .set('Authorization', `Bearer ${authToken}`)
      .send(createDto)
      .expect(201);

    const posted = await request(app.getHttpServer())
      .patch(`/purchase-invoices/${draft.body.id}/post`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const response = await request(app.getHttpServer())
      .patch(`/purchase-invoices/${draft.body.id}/pay`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ amount: Number(posted.body.total_amount) })
      .expect(200);

    expect(response.body.status).toBe('PAID');
  });

  it('Delete Draft Invoice and Restore PO Item Quantities', async () => {
    // Reset for isolation
    await prisma.purchaseOrderItem.updateMany({
      where: { id: purchaseOrderItemId },
      data: { quantity_invoiced: 0 },
    });

    // 1. Check current quantity_invoiced
    const poItemBefore = await prisma.purchaseOrderItem.findFirst({
      where: { id: purchaseOrderItemId },
    });
    const qtyBefore = Number(poItemBefore?.quantity_invoiced);

    // 2. Create a Draft invoice (increments quantity_invoiced)
    const createDto = {
      vendorId: vendorId,
      vendorInvoiceNumber: 'INV-DELETE-TEST',
      invoiceDate: new Date().toISOString().slice(0, 10),
      dueDate: new Date().toISOString().slice(0, 10),
      items: [
        {
          purchaseOrderItemId: purchaseOrderItemId,
          description: 'Delete Test Item',
          quantity: 2,
          unitPrice: 10,
        },
      ],
    };

    const draft = await request(app.getHttpServer())
      .post('/purchase-invoices')
      .set('Authorization', `Bearer ${authToken}`)
      .send(createDto)
      .expect(201);

    const poItemAfterCreate = await prisma.purchaseOrderItem.findFirst({
      where: { id: purchaseOrderItemId },
    });
    expect(Number(poItemAfterCreate?.quantity_invoiced)).toBe(qtyBefore + 2);

    // 3. Delete the Draft invoice (decrements quantity_invoiced)
    await request(app.getHttpServer())
      .delete(`/purchase-invoices/${draft.body.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    const poItemAfterDelete = await prisma.purchaseOrderItem.findFirst({
      where: { id: purchaseOrderItemId },
    });
    expect(Number(poItemAfterDelete?.quantity_invoiced)).toBe(qtyBefore);
  });

  it('Prevent Deleting Posted Invoice', async () => {
    // Reset for isolation
    await prisma.purchaseOrderItem.updateMany({
      where: { id: purchaseOrderItemId },
      data: { quantity_invoiced: 0 },
    });

    const createDto = {
      vendorId: vendorId,
      vendorInvoiceNumber: 'INV-DELETE-POSTED-TEST',
      invoiceDate: new Date().toISOString().slice(0, 10),
      dueDate: new Date().toISOString().slice(0, 10),
      items: [
        {
          purchaseOrderItemId: purchaseOrderItemId,
          description: 'Delete Posted Item',
          quantity: 1,
          unitPrice: 10,
        },
      ],
    };

    const draft = await request(app.getHttpServer())
      .post('/purchase-invoices')
      .set('Authorization', `Bearer ${authToken}`)
      .send(createDto)
      .expect(201);

    await request(app.getHttpServer())
      .patch(`/purchase-invoices/${draft.body.id}/post`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    await request(app.getHttpServer())
      .delete(`/purchase-invoices/${draft.body.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(400);
  });

  it('Update Invoice (PATCH :id)', async () => {
    // Reset for isolation
    await prisma.purchaseOrderItem.updateMany({
      where: { id: purchaseOrderItemId },
      data: { quantity_invoiced: 0 },
    });

    // Capture initial state
    const poItemInitial = await prisma.purchaseOrderItem.findFirst({
      where: { id: purchaseOrderItemId },
    });
    const initialQty = Number(poItemInitial?.quantity_invoiced);

    // 1. Create a Draft
    const createDto = {
      vendorId: vendorId,
      vendorInvoiceNumber: 'INV-UPDATE-TEST',
      invoiceDate: new Date().toISOString().slice(0, 10),
      dueDate: new Date().toISOString().slice(0, 10),
      items: [
        {
          purchaseOrderItemId: purchaseOrderItemId,
          description: 'Original Item',
          quantity: 1,
          unitPrice: 10,
        },
      ],
    };

    const draft = await request(app.getHttpServer())
      .post('/purchase-invoices')
      .set('Authorization', `Bearer ${authToken}`)
      .send(createDto)
      .expect(201);

    // 2. Update it
    const updateDto = {
      ...createDto,
      vendorInvoiceNumber: 'INV-UPDATE-TEST-MODIFIED',
      items: [
        {
          purchaseOrderItemId: purchaseOrderItemId,
          description: 'Updated Item',
          quantity: 2, // Increment quantity
          unitPrice: 15,
        },
      ],
    };

    const response = await request(app.getHttpServer())
      .patch(`/purchase-invoices/${draft.body.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send(updateDto)
      .expect(200);

    expect(response.body.vendor_invoice_number).toBe(
      'INV-UPDATE-TEST-MODIFIED',
    );
    expect(response.body.lines).toHaveLength(1);
    expect(response.body.lines[0].description).toBe('Updated Item');
    expect(Number(response.body.lines[0].quantity)).toBe(2);

    // 3. Verify PO item quantity_invoiced was updated correctly (0 -> 1 -> 2)
    const poItemFinal = await prisma.purchaseOrderItem.findFirst({
      where: { id: purchaseOrderItemId },
    });
    expect(Number(poItemFinal?.quantity_invoiced)).toBe(initialQty + 2);
  });

  it('Delete Invoice Line (DELETE :id/lines/:lineId)', async () => {
    // Reset for isolation
    await prisma.purchaseOrderItem.updateMany({
      where: { id: purchaseOrderItemId },
      data: { quantity_invoiced: 0 },
    });

    // 1. Create a Draft with 2 lines
    const createDto = {
      vendorId: vendorId,
      vendorInvoiceNumber: 'INV-LINE-DELETE-TEST',
      invoiceDate: new Date().toISOString().slice(0, 10),
      dueDate: new Date().toISOString().slice(0, 10),
      items: [
        {
          purchaseOrderItemId: purchaseOrderItemId,
          description: 'Line 1',
          quantity: 1,
          unitPrice: 10,
        },
        {
          description: 'Manual Line',
          quantity: 1,
          unitPrice: 5,
        },
      ],
    };

    const draft = await request(app.getHttpServer())
      .post('/purchase-invoices')
      .set('Authorization', `Bearer ${authToken}`)
      .send(createDto)
      .expect(201);

    const lineToDelete = draft.body.lines.find(
      (l: any) => l.purchase_order_item_id === purchaseOrderItemId,
    );
    expect(lineToDelete).toBeDefined();

    // 2. Delete one line
    await request(app.getHttpServer())
      .delete(`/purchase-invoices/${draft.body.id}/lines/${lineToDelete.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    // 3. Verify remaining state
    const updated = await request(app.getHttpServer())
      .get(`/purchase-invoices/${draft.body.id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

    expect(updated.body.lines).toHaveLength(1);
    expect(Number(updated.body.total_amount)).toBe(6); // Manual line plus default 20% tax remains

    // 4. Verify PO item quantity_invoiced was restored
    const poItem = await prisma.purchaseOrderItem.findFirst({
      where: { id: purchaseOrderItemId },
    });
    expect(Number(poItem?.quantity_invoiced)).toBe(0);
  });

  it('rejects a duplicate vendor bill number with 409, allows it for another vendor (AUT-1524)', async () => {
    const otherVendor = await prisma.vendor.create({
      data: {
        tenant_id: tenantId,
        name: 'Other Invoice Vendor',
        email: `invoice-vendor-other-${Date.now()}@example.com`,
        account_number: 'INV124',
      },
    });
    const dto = {
      vendorId,
      vendorInvoiceNumber: 'UIA-ER-03',
      invoiceDate: new Date().toISOString().slice(0, 10),
      dueDate: new Date().toISOString().slice(0, 10),
      items: [],
    };
    await request(app.getHttpServer())
      .post('/purchase-invoices')
      .set('Authorization', `Bearer ${authToken}`)
      .send(dto)
      .expect(201);

    const dup = await request(app.getHttpServer())
      .post('/purchase-invoices')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ ...dto, vendorInvoiceNumber: ' uia-er-03 ' })
      .expect(409);
    expect(dup.body.code).toBe('PURCHASE_INVOICE_DUPLICATE_NUMBER');

    await request(app.getHttpServer())
      .post('/purchase-invoices')
      .set('Authorization', `Bearer ${authToken}`)
      .send({ ...dto, vendorId: otherVendor.id })
      .expect(201);

    const check = await request(app.getHttpServer())
      .get('/purchase-invoices/duplicate-check')
      .query({ vendorId, vendorInvoiceNumber: 'uia-er-03' })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(check.body.duplicate.vendorInvoiceNumber).toBe('UIA-ER-03');
  });

  const entry = (vendorInvoiceNumber: string, unitPrice = 710) => ({
    vendorId,
    vendorInvoiceNumber,
    invoiceDate: new Date().toISOString().slice(0, 10),
    dueDate: new Date().toISOString().slice(0, 10),
    items: [{ description: 'Filter', quantity: 1, unitPrice }],
  });
  const enter = (vendorInvoiceNumber: string, unitPrice?: number) =>
    request(app.getHttpServer())
      .post('/purchase-invoices')
      .set('Authorization', `Bearer ${authToken}`)
      .send(entry(vendorInvoiceNumber, unitPrice));
  const check = (query: Record<string, string>) =>
    request(app.getHttpServer())
      .get('/purchase-invoices/duplicate-check')
      .query({ vendorId, ...query })
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);

  it('creates exactly one bill from 4 parallel requests with the same number (AUT-3253)', async () => {
    const responses = await Promise.all(
      [1, 2, 3, 4].map(() => enter('AUT3253-PARALLEL')),
    );

    expect(responses.map((res) => res.status).sort()).toEqual([
      201, 409, 409, 409,
    ]);
    for (const res of responses.filter((r) => r.status === 409)) {
      expect(res.body.code).toBe('PURCHASE_INVOICE_DUPLICATE_NUMBER');
    }
    expect(
      await prisma.purchaseInvoice.count({
        where: {
          tenant_id: tenantId,
          vendor_invoice_number: 'AUT3253-PARALLEL',
        },
      }),
    ).toBe(1);
  });

  it('hints at a bill that differs only in separators or has the same date and amount, not once it is cancelled (AUT-3253)', async () => {
    // An amount no other test bills today, so only this bill can match.
    const created = await enter('RE-2026/001', 1310).expect(201);
    const id = created.body.id as string;

    const spaced = await check({ vendorInvoiceNumber: 'RE 2026 001' });
    expect(spaced.body.duplicate).toBeNull();
    expect(spaced.body.similar).toMatchObject({
      id,
      vendorInvoiceNumber: 'RE-2026/001',
      totalAmount: 1572,
    });
    const twin = await check({
      vendorInvoiceNumber: 'COMPLETELY-OTHER',
      invoiceDate: entry('x').invoiceDate,
      amount: '1572',
    });
    expect(twin.body.similar).toMatchObject({ id });

    await prisma.purchaseInvoice.update({
      where: { id },
      data: { status: 'CANCELLED' },
    });
    const after = await check({
      vendorInvoiceNumber: 'RE 2026 001',
      invoiceDate: entry('x').invoiceDate,
      amount: '1572',
    });
    expect(after.body).toEqual({ duplicate: null, similar: null });
    await enter('RE-2026/001', 1310).expect(201);
  });

  it('rejects a blank bill number and a blank line description with their own codes on POST and PATCH (AUT-1542)', async () => {
    const dto = {
      vendorId,
      vendorInvoiceNumber: 'AUT-1542-OK',
      invoiceDate: new Date().toISOString().slice(0, 10),
      dueDate: new Date().toISOString().slice(0, 10),
      items: [{ description: 'Filter', quantity: 1, unitPrice: 1 }],
    };
    const created = await request(app.getHttpServer())
      .post('/purchase-invoices')
      .set('Authorization', `Bearer ${authToken}`)
      .send(dto)
      .expect(201);
    const blankLine = { ...dto.items[0], description: '   ' };
    const cases = [
      [
        { ...dto, vendorInvoiceNumber: '   ' },
        'PURCHASE_INVOICE_NUMBER_REQUIRED',
      ],
      [
        { ...dto, items: [blankLine] },
        'PURCHASE_INVOICE_LINE_DESCRIPTION_REQUIRED',
      ],
    ] as const;
    for (const [body, code] of cases) {
      const post = await request(app.getHttpServer())
        .post('/purchase-invoices')
        .set('Authorization', `Bearer ${authToken}`)
        .send(body)
        .expect(400);
      expect(post.body.code).toBe(code);
      const patch = await request(app.getHttpServer())
        .patch(`/purchase-invoices/${created.body.id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .send(body)
        .expect(400);
      expect(patch.body.code).toBe(code);
    }
  });

  it('stores the document total and posts a differing total only after confirmation (AUT-1534)', async () => {
    const dto = {
      vendorId,
      vendorInvoiceNumber: 'AUT1534-DIFF',
      invoiceDate: new Date().toISOString().slice(0, 10),
      dueDate: new Date().toISOString().slice(0, 10),
      documentTotal: 140,
      items: [
        {
          description: 'Freight-free item',
          quantity: 1,
          unitPrice: 111,
          taxRate: 20,
        },
      ],
    };
    const draft = await request(app.getHttpServer())
      .post('/purchase-invoices')
      .set('Authorization', `Bearer ${authToken}`)
      .send(dto)
      .expect(201);
    expect(Number(draft.body.document_total)).toBe(140);
    expect(Number(draft.body.total_amount)).toBeCloseTo(133.2, 2);

    const blocked = await request(app.getHttpServer())
      .patch(`/purchase-invoices/${draft.body.id}/post`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(409);
    expect(blocked.body.code).toBe('PURCHASE_INVOICE_TOTAL_MISMATCH');
    const stillDraft = await prisma.purchaseInvoice.findFirst({
      where: { id: draft.body.id, tenant_id: tenantId },
    });
    expect(stillDraft?.status).toBe('DRAFT');

    const posted = await request(app.getHttpServer())
      .patch(`/purchase-invoices/${draft.body.id}/post`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ acknowledgeTotalDifference: true })
      .expect(200);
    expect(posted.body.status).toBe('POSTED');
  });

  it('posts without confirmation when the document total matches (AUT-1534)', async () => {
    const draft = await request(app.getHttpServer())
      .post('/purchase-invoices')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        vendorId,
        vendorInvoiceNumber: 'AUT1534-MATCH',
        invoiceDate: new Date().toISOString().slice(0, 10),
        dueDate: new Date().toISOString().slice(0, 10),
        documentTotal: 133.2,
        items: [
          { description: 'Item', quantity: 1, unitPrice: 111, taxRate: 20 },
        ],
      })
      .expect(201);

    const posted = await request(app.getHttpServer())
      .patch(`/purchase-invoices/${draft.body.id}/post`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(posted.body.status).toBe('POSTED');
  });

  it('duplicate-check role matrix: TECH gets 403, back office gets 200 (AUT-1524)', async () => {
    const techBearer = await createMemberBearer(
      basePrisma,
      app.get(AuthService),
      testTenantResult,
      'TECH',
    );
    const query = { vendorId, vendorInvoiceNumber: 'UIA-ER-03' };
    await request(app.getHttpServer())
      .get('/purchase-invoices/duplicate-check')
      .query(query)
      .set('Authorization', techBearer)
      .expect(403);
    // AUT-4613: the lock day for the posting date is a back office read too.
    await request(app.getHttpServer())
      .get('/purchase-invoices/posting-lock')
      .set('Authorization', techBearer)
      .expect(403);
    await request(app.getHttpServer())
      .get('/purchase-invoices/duplicate-check')
      .query(query)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
  });

  describe('posting date of a bill from a locked month (AUT-4613)', () => {
    // Last month is locked: the bill is dated in it, the first open day is the 1st of this month.
    const now = new Date();
    const monthDay = (offset: number, day: number) =>
      new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, day))
        .toISOString()
        .slice(0, 10);
    const lockDay = monthDay(0, 0);
    const billDate = monthDay(-1, 28);
    const firstOpenDay = monthDay(0, 1);
    const dueDate = monthDay(0, 11);

    beforeAll(async () => {
      await seedTenantLockDate(
        prisma,
        tenantId,
        new Date(`${lockDay}T00:00:00.000Z`),
      );
    });

    afterAll(async () => {
      await seedTenantLockDate(prisma, tenantId, null);
    });

    const createDraft = (number: string, postingDate?: string) =>
      request(app.getHttpServer())
        .post('/purchase-invoices')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          vendorId,
          vendorInvoiceNumber: number,
          invoiceDate: billDate,
          dueDate,
          postingDate,
          items: [
            { description: 'Teile', quantity: 1, unitPrice: 100, taxRate: 20 },
          ],
        });

    const post = (id: string) =>
      request(app.getHttpServer())
        .patch(`/purchase-invoices/${id}/post`)
        .set('Authorization', `Bearer ${authToken}`);

    async function exportedIds(
      legalEntityId: string,
      from: string,
      to: string,
    ) {
      const res = await request(app.getHttpServer())
        .get('/finance/accounting-export-readiness')
        .query({ legalEntityId, dateFrom: from, dateTo: to, limit: 100 })
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      return (res.body.data as { id: string }[]).map((row) => row.id);
    }

    it('posts on the first open day, keeps bill and due date, and exports in the open month only', async () => {
      const draft = await createDraft('AUT4613-OPEN').expect(201);
      await post(draft.body.id).expect(200);

      const stored = await prisma.purchaseInvoice.findFirstOrThrow({
        where: { id: draft.body.id },
      });
      expect(stored.invoice_date.toISOString().slice(0, 10)).toBe(billDate);
      expect(stored.due_date.toISOString().slice(0, 10)).toBe(dueDate);
      expect(stored.posting_date?.toISOString().slice(0, 10)).toBe(
        firstOpenDay,
      );
      const entity = await prisma.legalEntity.findFirstOrThrow({});
      await expect(
        exportedIds(entity.id, firstOpenDay, monthDay(1, 0)),
      ).resolves.toContain(stored.id);
      await expect(
        exportedIds(entity.id, monthDay(-1, 1), lockDay),
      ).resolves.not.toContain(stored.id);
    });

    it('refuses a locked posting day and one before the bill date', async () => {
      const locked = await createDraft('AUT4613-LOCKED', lockDay).expect(201);
      const refused = await post(locked.body.id).expect(422);
      expect(refused.body.code).toBe('FISCAL_PERIOD_LOCKED');

      const early = await createDraft('AUT4613-EARLY', monthDay(-1, 27));
      expect(early.status).toBe(400);
      expect(early.body.code).toBe(
        'PURCHASE_POSTING_DATE_BEFORE_DOCUMENT_DATE',
      );
    });

    it('tells the back office the lock day', async () => {
      const res = await request(app.getHttpServer())
        .get('/purchase-invoices/posting-lock')
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(res.body).toEqual({
        lockDay,
        lockedUntil: lockDay,
        closingUntil: null,
      });
    });
  });

  describe('amounts: rounded lines, total = sum of lines (AUT-2571)', () => {
    const create = (suffix: string, items: object[]) =>
      request(app.getHttpServer())
        .post('/purchase-invoices')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          vendorId,
          vendorInvoiceNumber: `AUT2571-${suffix}`,
          invoiceDate: new Date().toISOString().slice(0, 10),
          dueDate: new Date().toISOString().slice(0, 10),
          items,
        });
    const line = (quantity: number, unitPrice: number, taxRate = 20) => ({
      description: 'Item',
      quantity,
      unitPrice,
      taxRate,
    });

    it('3 x 0.29 at 20 % gives lines 0.35 and total 1.05; deleting a line keeps total = sum of lines', async () => {
      const res = await create('ROUND', [
        line(1, 0.29),
        line(1, 0.29),
        line(1, 0.29),
      ]).expect(201);
      expect(Number(res.body.total_amount)).toBe(1.05);
      expect(res.body.lines.map((l: any) => Number(l.line_total))).toEqual([
        0.35, 0.35, 0.35,
      ]);

      await request(app.getHttpServer())
        .delete(
          `/purchase-invoices/${res.body.id}/lines/${res.body.lines[0].id}`,
        )
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      const after = await request(app.getHttpServer())
        .get(`/purchase-invoices/${res.body.id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      expect(Number(after.body.total_amount)).toBe(0.7);
    });

    it('33.33 at 10 %, 13 %, 0 % gives total 107.65', async () => {
      const res = await create('MIXED', [
        line(1, 33.33, 10),
        line(1, 33.33, 13),
        line(1, 33.33, 0),
      ]).expect(201);
      expect(Number(res.body.total_amount)).toBe(107.65);
    });

    it('rejects price 1.00005 and quantity 1.0005 with 400 and stores nothing', async () => {
      await create('DEC-P', [line(3, 1.00005)]).expect(400);
      await create('DEC-Q', [line(1.0005, 10)]).expect(400);
      const count = await prisma.purchaseInvoice.count({
        where: {
          vendor_invoice_number: { in: ['AUT2571-DEC-P', 'AUT2571-DEC-Q'] },
        },
      });
      expect(count).toBe(0);
    });

    it('AUT-3264: stores 0.034 per piece and totals 500 pieces at 17.00 net', async () => {
      const res = await create('PER100', [line(500, 0.034, 0)]).expect(201);
      expect(Number(res.body.total_amount)).toBe(17);
      const stored = await prisma.purchaseInvoiceLine.findFirstOrThrow({
        where: { purchase_invoice_id: res.body.id },
      });
      expect(stored.unit_price.toString()).toBe('0.034');
      expect(stored.line_total.toFixed(2)).toBe('17.00');
    });

    it('rejects sum -36 and sum 0 on create, and quantity 0', async () => {
      const negative = await create('NEG', [line(2, 10), line(-5, 10)]).expect(
        400,
      );
      expect(negative.body.code).toBe('PURCHASE_INVOICE_TOTAL_NOT_POSITIVE');
      const zeroSum = await create('ZERO', [
        line(1, 10, 0),
        line(-1, 10, 0),
      ]).expect(400);
      expect(zeroSum.body.code).toBe('PURCHASE_INVOICE_TOTAL_NOT_POSITIVE');
      const zeroQty = await create('QTY0', [line(0, 10)]).expect(400);
      expect(zeroQty.body.code).toBe('PURCHASE_INVOICE_QUANTITY_NOT_POSITIVE');
    });

    it('allows a negative line while the sum stays positive and posts it', async () => {
      const res = await create('DISCOUNT', [
        line(2, 10, 0),
        line(-5, 1, 0),
      ]).expect(201);
      expect(Number(res.body.total_amount)).toBe(15);
      await request(app.getHttpServer())
        .patch(`/purchase-invoices/${res.body.id}/post`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
    });

    it('rejects posting a draft whose sum fell to <= 0 after a line was deleted', async () => {
      const res = await create('POST-NEG', [
        line(2, 10, 0),
        line(-1, 15, 0),
      ]).expect(201);
      const positive = res.body.lines.find((l: any) => Number(l.quantity) > 0);
      await request(app.getHttpServer())
        .delete(`/purchase-invoices/${res.body.id}/lines/${positive.id}`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(200);
      const posted = await request(app.getHttpServer())
        .patch(`/purchase-invoices/${res.body.id}/post`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(400);
      expect(posted.body.code).toBe('PURCHASE_INVOICE_TOTAL_NOT_POSITIVE');
    });
  });

  it('keeps who created and posted a bill and logs its creation (AUT-3270)', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const created = await request(app.getHttpServer())
      .post('/purchase-invoices')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        vendorId,
        vendorInvoiceNumber: `HIST-${Date.now()}`,
        invoiceDate: today,
        dueDate: today,
        documentTotal: 13,
        items: [{ description: 'History line', quantity: 1, unitPrice: 10 }],
      })
      .expect(201);
    const id = created.body.id as string;

    const posted = await request(app.getHttpServer())
      .patch(`/purchase-invoices/${id}/post`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ acknowledgeTotalDifference: true })
      .expect(200);

    expect(posted.body.created_by_user).toMatchObject({
      id: expect.any(String),
    });
    expect(posted.body.posted_by_user.id).toBe(posted.body.created_by_user.id);
    expect(Date.parse(posted.body.posted_at)).not.toBeNaN();

    const logged = await prisma.auditLog.findMany({
      where: {
        tenant_id: tenantId,
        entity_type: 'PurchaseInvoice',
        entity_id: id,
        action: 'CREATE',
      },
    });
    expect(logged).toHaveLength(1);
    expect(logged[0].actor_user_id).not.toBeNull();
  });
});
