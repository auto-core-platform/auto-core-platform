/**
 * AUT-4302: purchase bills made from received supplier e-invoices. GCS and the validator service are
 * fakes; files are read by the real isolated process.
 */
import { afterAll, beforeAll, describe, expect, it } from '@jest/globals';
import type { INestApplication } from '@nestjs/common';
import { Prisma, type Vendor } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import type {
  SupplierEInvoiceComparisonLineDto,
  SupplierEInvoiceReceiptDto,
  SupplierEInvoiceUploadResultDto,
} from '../src/e-invoice/inbound/supplier-e-invoice.dto.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  cleanUpReceivingCompany,
  createReceivingCompany,
  createSupplierEInvoiceApp,
} from './support/supplier-e-invoice-e2e.js';
import {
  ciiInvoice,
  pdfWithAttachments,
  SAMPLE_ISSUE_DATE,
  type SampleInvoice,
  ublInvoice,
} from './support/supplier-e-invoice-samples.js';
import {
  createSiteMemberBearer,
  createTenantAwarePrisma,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const ROUTE = '/api/supplier-e-invoices';
const BILLS = '/api/purchase-invoices';

type OrderedPart = { quantity: number; unitCost: number; note?: string };
type BillLine = {
  id: string;
  description: string;
  quantity: string;
  unit_price: string;
  tax_rate: string;
  tax_code: string;
  purchase_order_item_id: string | null;
  e_invoice_line_no: number | null;
  assignment_open: boolean;
};

describe('Purchase bills from supplier e-invoices (AUT-4302)', () => {
  let e2e: Awaited<ReturnType<typeof createSupplierEInvoiceApp>>;
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let own: Awaited<ReturnType<typeof createReceivingCompany>>;
  let bearer: string;
  /** Works only on another company of the same tenant. */
  let otherCompanyBearer: string;
  let otherCompanyId: string;
  let sequence = 0;

  beforeAll(async () => {
    e2e = await createSupplierEInvoiceApp();
    ({ app } = e2e);
    basePrisma = app.get(PrismaService);
    const auth = app.get(AuthService);
    own = await createReceivingCompany(basePrisma, 'aut4302');
    const { tenantId } = own.tenant;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    bearer = await createSiteMemberBearer(
      basePrisma,
      auth,
      own.tenant,
      'OWNER',
      own.siteId,
    );
    const other = await prisma.legalEntity.create({
      data: { tenant_id: tenantId, name: 'Zweite Firma', country_iso: 'AT' },
    });
    otherCompanyId = other.id;
    const otherSite = await prisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: other.id,
        code: 'ZWEI',
        name: 'Zweiter Standort',
      },
    });
    otherCompanyBearer = await createSiteMemberBearer(
      basePrisma,
      auth,
      own.tenant,
      'ACCOUNTING',
      otherSite.id,
    );
  }, 120_000);

  afterAll(async () => {
    if (own) await cleanUpReceivingCompany(basePrisma, own.tenant.tenantId);
    e2e?.restoreEnv();
    await teardownTestApp(app, basePrisma);
  });

  const send = (
    method: 'get' | 'post' | 'patch' | 'delete',
    path: string,
    authorization = bearer,
  ) =>
    request(app.getHttpServer())
      [method](path)
      .set('Authorization', authorization);

  async function upload(
    file: Buffer,
    legalEntityId = own.legalEntityId,
    authorization = bearer,
  ): Promise<SupplierEInvoiceUploadResultDto> {
    const response = await send('post', ROUTE, authorization)
      .field('legalEntityId', legalEntityId)
      .attach('files', file, 'rechnung.dat')
      .expect(201);
    return response.body.results[0];
  }

  async function receive(file: Buffer): Promise<SupplierEInvoiceReceiptDto> {
    const { receipt, errorCode } = await upload(file);
    if (!receipt) throw new Error(`Not received: ${errorCode}`);
    return receipt;
  }

  const createDraft = (id: string, vendorId: string, confirm?: string[]) =>
    send('post', `${ROUTE}/${id}/draft`).send({ vendorId, confirm });

  const readBill = async (id: string) =>
    (await send('get', `${BILLS}/${id}`).expect(200)).body;

  const listedIds = async () => {
    const response = await send('get', `${ROUTE}?limit=100`).expect(200);
    return (response.body.items as { id: string }[]).map(({ id }) => id);
  };

  const nextVatId = () => `ATU${String((sequence += 1)).padStart(8, '0')}`;

  const createVendor = (vatId: string | null, data: Partial<Vendor> = {}) =>
    prisma.vendor.create({
      data: {
        tenant_id: own.tenant.tenantId,
        name: `Teile ${vatId ?? 'ohne UID'}`,
        email: 'teile@example.com',
        address_country: 'AT',
        vat_id: vatId,
        iban: data.iban ?? null,
      },
    });

  /** A sent order whose parts have arrived, each on its own delivery note. */
  async function orderParts(vendorId: string, parts: OrderedPart[]) {
    const items = await Promise.all(
      parts.map(() => {
        sequence += 1;
        return prisma.catalogItem.create({
          data: {
            tenant_id: own.tenant.tenantId,
            sku: `TEIL-${1000 + sequence}`,
            name: `Teil ${sequence}`,
            unit: 'pcs',
            cost_price: 10,
            retail_price: 20,
          },
        });
      }),
    );
    const order = await send('post', '/api/purchase-orders')
      .send({
        vendorId,
        items: parts.map(({ quantity, unitCost }, index) => ({
          catalogItemId: items[index].id,
          quantity,
          unitCost,
        })),
      })
      .expect(201);
    const orderId = order.body.id as string;
    await send('post', `/api/purchase-orders/${orderId}/mark-as-sent`).expect(
      200,
    );
    const rows = order.body.items as { id: string; catalog_item_id: string }[];
    const ordered = items.map((item) => ({
      catalogItemId: item.id,
      sku: item.sku,
      itemId: rows.find((row) => row.catalog_item_id === item.id)!.id,
    }));
    for (const [index, { quantity, note }] of parts.entries()) {
      await send('post', `/api/purchase-orders/${orderId}/receive`)
        .send({
          deliveryNoteNumber: note,
          items: [{ itemId: ordered[index].itemId, quantity }],
        })
        .expect(201);
    }
    return { orderNumber: order.body.order_number as string, ordered };
  }

  /** A sent order line at any site, also one the caller may not use. */
  async function orderAt(
    siteId: string | null,
    vendorId: string,
    catalogItemId: string,
  ) {
    sequence += 1;
    const order = await prisma.purchaseOrder.create({
      data: {
        tenant_id: own.tenant.tenantId,
        vendor_id: vendorId,
        site_id: siteId,
        order_number: `PO-SITE-${sequence}`,
        status: 'SENT',
        items: {
          create: {
            tenant_id: own.tenant.tenantId,
            catalog_item_id: catalogItemId,
            quantity: 1,
            unit_cost: 10,
          },
        },
      },
      select: { items: { select: { id: true } } },
    });
    return order.items[0].id;
  }

  async function enterBillByHand(
    vendorId: string,
    vendorInvoiceNumber: string,
  ) {
    const response = await send('post', BILLS)
      .send({
        vendorId,
        vendorInvoiceNumber,
        invoiceDate: SAMPLE_ISSUE_DATE,
        dueDate: SAMPLE_ISSUE_DATE,
        items: [
          {
            description: 'Von Hand',
            quantity: 1,
            unitPrice: 100,
            taxRate: 20,
          },
        ],
      })
      .expect(201);
    return response.body.id as string;
  }

  const bookings = async () => ({
    payments: await prisma.purchaseInvoicePayment.count(),
    stock: await prisma.inventoryTransaction.count(),
    revaluations: await prisma.inventoryRevaluation.count(),
  });

  it.each<[string, (sample: SampleInvoice) => Buffer]>([
    [
      'hybrid',
      (sample) =>
        pdfWithAttachments([
          { name: 'factur-x.xml', content: ciiInvoice(sample) },
        ]),
    ],
    ['CII', ciiInvoice],
    ['UBL', ublInvoice],
  ])(
    'EI17: a %s invoice that comes twice gives one receipt and one matched draft',
    async (kind, build) => {
      const vatId = nextVatId();
      const vendor = await createVendor(vatId);
      const { orderNumber, ordered } = await orderParts(vendor.id, [
        { quantity: 2, unitCost: 40, note: `LS-${kind}` },
      ]);
      const before = await bookings();
      const file = build({
        number: `EI17-${kind}`,
        sellerVatId: vatId,
        lines: [
          {
            net: '80.00',
            quantity: '2',
            sellerPartNo: ordered[0].sku,
            orderRef: orderNumber,
          },
        ],
      });

      const first = await upload(file);
      const second = await upload(file);

      expect([first.outcome, second.outcome]).toEqual([
        'RECEIVED',
        'DUPLICATE',
      ]);
      expect(second.receipt?.id).toBe(first.receipt?.id);
      expect(second.receipt).toMatchObject({
        status: 'VALID',
        validations: [{ outcome: 'ACCEPT' }],
      });
      expect(
        await prisma.supplierEInvoiceReceipt.count({
          where: { sha256: first.receipt?.sha256 },
        }),
      ).toBe(1);
      await send('get', `${ROUTE}/${first.receipt?.id}/original`).expect(200);
      const billId = first.receipt?.purchaseInvoiceId;
      expect(billId).toEqual(expect.any(String));
      expect(second.receipt?.purchaseInvoiceId).toBe(billId);
      expect(
        await prisma.purchaseInvoice.count({ where: { vendor_id: vendor.id } }),
      ).toBe(1);
      const bill = await readBill(billId!);
      expect(bill).toMatchObject({
        status: 'DRAFT',
        vendor_invoice_number: `EI17-${kind}`,
        supplier_e_invoice_receipt_id: first.receipt?.id,
        e_invoice: { file_total: '96.00', difference_kind: 'NONE' },
        lines: [
          {
            purchase_order_item_id: ordered[0].itemId,
            e_invoice_line_no: 1,
            assignment_open: false,
          },
        ],
      });
      expect(await listedIds()).not.toContain(first.receipt?.id);
      expect(await bookings()).toEqual(before);
    },
  );

  it('keeps the same file apart for each company', async () => {
    const file = ciiInvoice({ number: 'TWO-1', sellerVatId: nextVatId() });
    const first = await receive(file);

    const other = await upload(file, otherCompanyId, otherCompanyBearer);

    expect(other).toMatchObject({
      outcome: 'RECEIVED',
      receipt: { legalEntityId: otherCompanyId, sha256: first.sha256 },
    });
    expect(other.receipt?.id).not.toBe(first.id);
  });

  it('matches the number of the supplier and offers only orders of the sites of the caller', async () => {
    const vatId = nextVatId();
    const vendor = await createVendor(vatId);
    const { ordered } = await orderParts(vendor.id, [
      { quantity: 1, unitCost: 10 },
      { quantity: 1, unitCost: 10 },
    ]);
    const [single, double] = ordered;
    const vendorArticle = {
      tenant_id: own.tenant.tenantId,
      vendor_id: vendor.id,
      catalog_item_id: single.catalogItemId,
    };
    await prisma.vendorArticle.deleteMany({ where: vendorArticle });
    await prisma.vendorArticle.create({
      data: { ...vendorArticle, vendor_article_no: 'LIEF-4711' },
    });
    const foreignSite = await prisma.site.create({
      data: {
        tenant_id: own.tenant.tenantId,
        legal_entity_id: own.legalEntityId,
        code: 'FREMD',
        name: 'Standort ohne Zugriff',
      },
    });
    const second = await orderAt(own.siteId, vendor.id, double.catalogItemId);
    const hidden = [
      await orderAt(foreignSite.id, vendor.id, single.catalogItemId),
      await orderAt(foreignSite.id, vendor.id, double.catalogItemId),
      await orderAt(null, vendor.id, single.catalogItemId),
      await orderAt(null, vendor.id, double.catalogItemId),
    ];

    const receipt = await receive(
      ciiInvoice({
        number: 'SITES-1',
        sellerVatId: vatId,
        lines: [
          { net: '10.00', sellerPartNo: 'LIEF-4711' },
          { net: '10.00', sellerPartNo: double.sku },
        ],
      }),
    );

    const billId = receipt.purchaseInvoiceId!;
    const bill = await readBill(billId);
    expect(
      (bill.lines as BillLine[]).map((line) => line.purchase_order_item_id),
    ).toEqual([single.itemId, null]);
    const comparison = await send(
      'get',
      `${ROUTE}/${receipt.id}/comparison`,
    ).expect(200);
    expect(comparison.body.lines[1]).toMatchObject({
      reason: 'SEVERAL',
      candidateItemIds: [double.itemId, second].sort(),
    });

    // The bill form offers no line that the save would refuse.
    const offered = await send(
      'get',
      `/api/vendors/${vendor.id}/unbilled-receipts?invoiceId=${billId}`,
    ).expect(200);
    const offeredIds = (offered.body as { purchaseOrderItemId: string }[]).map(
      (row) => row.purchaseOrderItemId,
    );
    expect(offeredIds).toEqual(
      expect.arrayContaining([single.itemId, double.itemId, second]),
    );
    expect(offeredIds.filter((id) => hidden.includes(id))).toEqual([]);
  });

  it('makes one draft from a collective invoice and waits for its open line', async () => {
    const vatId = nextVatId();
    const vendor = await createVendor(vatId);
    const one = await orderParts(vendor.id, [
      { quantity: 2, unitCost: 10, note: 'LS-70001' },
      { quantity: 1, unitCost: 30, note: 'LS-70002' },
    ]);
    const two = await orderParts(vendor.id, [
      { quantity: 3, unitCost: 20, note: 'LS-70003' },
    ]);
    const receipt = await receive(
      ublInvoice({
        number: 'SAMMEL-1',
        sellerVatId: vatId,
        lines: [
          {
            net: '20.00',
            quantity: '2',
            sellerPartNo: one.ordered[0].sku,
            deliveryNoteRef: 'LS-70001',
          },
          {
            net: '30.00',
            sellerPartNo: one.ordered[1].sku,
            deliveryNoteRef: 'LS-70002',
          },
          {
            net: '60.00',
            quantity: '3',
            sellerPartNo: two.ordered[0].sku,
            note: 'Lieferschein LS-70003',
          },
          {
            net: '10.00',
            name: 'Pfand',
            sellerPartNo: 'PFAND-1',
            taxRate: '10',
          },
        ],
      }),
    );
    const billId = receipt.purchaseInvoiceId!;
    const bill = await readBill(billId);
    const lines = bill.lines as BillLine[];
    expect(lines.map((line) => line.purchase_order_item_id)).toEqual([
      one.ordered[0].itemId,
      one.ordered[1].itemId,
      two.ordered[0].itemId,
      null,
    ]);

    const refused = await send('patch', `${BILLS}/${billId}/post`)
      .send({})
      .expect(409);
    expect(refused.body.code).toBe('PURCHASE_INVOICE_LINE_ASSIGNMENT_OPEN');

    const comparison = await send(
      'get',
      `${ROUTE}/${receipt.id}/comparison`,
    ).expect(200);
    const compared = comparison.body
      .lines as SupplierEInvoiceComparisonLineDto[];
    expect(compared).toHaveLength(4);
    // The draft itself does not count as billed.
    expect(compared[0]).toMatchObject({
      lineNo: 1,
      reason: null,
      candidateItemIds: [],
      fileQuantity: '2',
      deliveredQuantity: '2',
      orderedUnitPrice: '10',
      tax: null,
    });
    expect(compared[3]).toMatchObject({
      reason: 'PART_NOT_FOUND',
      deliveredQuantity: null,
      orderedUnitPrice: null,
      tax: {
        fileCode: 'DOMESTIC',
        fileRate: '10',
        expectedCode: 'DOMESTIC',
        expectedRate: '20',
      },
    });

    // "Without an order" settles the line.
    await send('patch', `${BILLS}/${billId}`)
      .send({
        vendorId: vendor.id,
        vendorInvoiceNumber: 'SAMMEL-1',
        invoiceDate: SAMPLE_ISSUE_DATE,
        dueDate: SAMPLE_ISSUE_DATE,
        items: lines.map((line) => ({
          description: line.description,
          quantity: Number(line.quantity),
          unitPrice: Number(line.unit_price),
          taxRate: Number(line.tax_rate),
          taxCode: line.tax_code,
          eInvoiceLineNo: line.e_invoice_line_no,
          assignmentOpen: false,
          ...(line.purchase_order_item_id
            ? { purchaseOrderItemId: line.purchase_order_item_id }
            : {}),
        })),
      })
      .expect(200);
    await send('patch', `${BILLS}/${billId}/post`).send({}).expect(200);
  });

  it.each(['DRAFT', 'POSTED'])(
    'attaches the file to a %s bill entered by hand and changes only the link',
    async (status) => {
      const vatId = nextVatId();
      const vendor = await createVendor(vatId);
      const stranger = await createVendor(nextVatId());
      const number = `HAND-${status}`;
      const billId = await enterBillByHand(vendor.id, number);
      const strangerBillId = await enterBillByHand(stranger.id, number);
      if (status === 'POSTED') {
        await send('patch', `${BILLS}/${billId}/post`).send({}).expect(200);
      }
      const read = () =>
        prisma.purchaseInvoice.findFirstOrThrow({
          where: { id: billId },
          select: {
            status: true,
            total_amount: true,
            document_total: true,
            invoice_number: true,
            lines: true,
            payments: true,
          },
        });
      const before = await read();

      const receipt = await receive(ciiInvoice({ number, sellerVatId: vatId }));
      expect(receipt).toMatchObject({
        status: 'VALID',
        purchaseInvoiceId: null,
        existingBill: { id: billId, vendorId: vendor.id, attachable: true },
        attachConfirmations: [],
      });

      const attach = (purchaseInvoiceId: string, vendorId: string) =>
        send('post', `${ROUTE}/${receipt.id}/attach`).send({
          purchaseInvoiceId,
          vendorId,
        });
      const refused = await attach(strangerBillId, stranger.id).expect(409);
      expect(refused.body.code).toBe('SUPPLIER_E_INVOICE_BILL_MISMATCH');

      await attach(billId, vendor.id).expect(200, {
        purchaseInvoiceId: billId,
      });
      expect(await read()).toEqual(before);
      expect(await readBill(billId)).toMatchObject({
        supplier_e_invoice_receipt_id: receipt.id,
      });
      const again = await attach(billId, vendor.id).expect(409);
      expect(again.body.code).toBe('SUPPLIER_E_INVOICE_ALREADY_USED');
    },
  );

  it('attaches the file of an unproven supplier only after a confirmation', async () => {
    const vendor = await createVendor(null);
    const billId = await enterBillByHand(vendor.id, 'UNPROVEN-1');
    const receipt = await receive(
      ciiInvoice({ number: 'UNPROVEN-1', sellerVatId: nextVatId() }),
    );
    const detail = await send(
      'get',
      `${ROUTE}/${receipt.id}?vendorId=${vendor.id}`,
    ).expect(200);
    expect(detail.body).toMatchObject({
      existingBill: { id: billId, attachable: true },
      attachConfirmations: ['SELLER_UNPROVEN'],
    });

    const attach = (confirm?: string[]) =>
      send('post', `${ROUTE}/${receipt.id}/attach`).send({
        purchaseInvoiceId: billId,
        vendorId: vendor.id,
        confirm,
      });
    const refused = await attach().expect(409);
    expect(refused.body).toMatchObject({
      code: 'SUPPLIER_E_INVOICE_CONFIRMATION_REQUIRED',
      params: { confirmations: 'SELLER_UNPROVEN' },
    });
    expect(await readBill(billId)).toMatchObject({
      supplier_e_invoice_receipt_id: null,
    });
    await attach(['SELLER_UNPROVEN']).expect(200);
  });

  it.each<[string, SampleInvoice, string]>([
    ['a credit note', { typeCode: '381' }, 'CREDIT_NOTE'],
    ['a foreign currency', { currency: 'CHF' }, 'FOREIGN_CURRENCY'],
  ])('stores and lists %s without a bill', async (_name, sample, code) => {
    const vatId = nextVatId();
    const vendor = await createVendor(vatId);
    const receipt = await receive(
      ublInvoice({ ...sample, number: code, sellerVatId: vatId }),
    );
    expect(receipt).toMatchObject({
      status: 'NEEDS_REVIEW',
      purchaseInvoiceId: null,
      findings: [{ code, severity: 'error' }],
    });
    expect(await listedIds()).toContain(receipt.id);
    const refused = await createDraft(receipt.id, vendor.id).expect(409);
    expect(refused.body.code).toBe('SUPPLIER_E_INVOICE_NOT_DRAFTABLE');
    expect(
      await prisma.purchaseInvoice.count({ where: { vendor_id: vendor.id } }),
    ).toBe(0);
  });

  it('keeps the received file when its draft is deleted', async () => {
    const vatId = nextVatId();
    await createVendor(vatId);
    const receipt = await receive(
      ciiInvoice({ number: 'DELETE-1', sellerVatId: vatId }),
    );
    await send('delete', `${BILLS}/${receipt.purchaseInvoiceId}`).expect(200);

    const kept = await send('get', `${ROUTE}/${receipt.id}`).expect(200);
    expect(kept.body).toMatchObject({
      sha256: receipt.sha256,
      purchaseInvoiceId: null,
    });
    expect(await listedIds()).toContain(receipt.id);
    await send('get', `${ROUTE}/${receipt.id}/original`).expect(200);
  });

  it('makes one bill from two parallel requests; a returned draft frees the file', async () => {
    const vatId = nextVatId();
    const first = await createVendor(vatId);
    const second = await createVendor(vatId);
    const receipt = await receive(
      ciiInvoice({ number: 'PARALLEL-1', sellerVatId: vatId }),
    );
    // Two vendors with this VAT ID: a person must choose.
    expect(receipt).toMatchObject({
      vendorSuggestion: 'SEVERAL',
      suggestedVendorId: null,
      purchaseInvoiceId: null,
    });

    const answers = await Promise.all([
      createDraft(receipt.id, first.id),
      createDraft(receipt.id, first.id),
    ]);
    expect(answers.map(({ status }) => status).sort()).toEqual([201, 409]);
    const billId = answers.find(({ status }) => status === 201)?.body
      .purchaseInvoiceId as string;

    await send('post', `${BILLS}/${billId}/return-to-vendor`)
      .send({ reason: 'Falscher Lieferant' })
      .expect(201);
    await createDraft(receipt.id, second.id).expect(201);
  });

  it('finds a bill at another record of the same vendor', async () => {
    const vatId = nextVatId();
    const first = await createVendor(vatId);
    const second = await createVendor(vatId);
    const billId = await enterBillByHand(first.id, 'TWIN-1');
    const receipt = await receive(
      ciiInvoice({ number: 'TWIN-1', sellerVatId: vatId }),
    );
    const refused = await createDraft(receipt.id, second.id).expect(409);
    expect(refused.body).toMatchObject({
      code: 'SUPPLIER_E_INVOICE_BILL_EXISTS',
      params: { purchaseInvoiceId: billId },
    });
  });

  it('makes no second bill for the earlier file when the later one has a bill', async () => {
    const vatId = nextVatId();
    const sample = { number: 'CONFLICT-1', sellerVatId: vatId };
    const file = ciiInvoice(sample);
    const earlier = await receive(file);
    const later = await receive(ciiInvoice({ ...sample, note: 'Neue Datei' }));
    const withoutVatId = await createVendor(null);
    const { body } = await createDraft(later.id, withoutVatId.id, [
      'REFERENCE_CONFLICT',
    ]).expect(201);

    // Now the VAT ID names one vendor, so a repeated upload could draft by itself.
    const vendor = await createVendor(vatId);
    const again = await upload(file);

    expect(again).toMatchObject({
      outcome: 'DUPLICATE',
      receipt: {
        id: earlier.id,
        purchaseInvoiceId: null,
        existingBill: { id: body.purchaseInvoiceId },
      },
    });
    const refused = await createDraft(earlier.id, vendor.id).expect(409);
    expect(refused.body.code).toBe('SUPPLIER_E_INVOICE_BILL_EXISTS');
  });

  it('asks before it drafts an invoice with a prepayment and records the answer', async () => {
    const vatId = nextVatId();
    const vendor = await createVendor(vatId);
    const receipt = await receive(
      ciiInvoice({
        number: 'PREPAID-1',
        sellerVatId: vatId,
        prepaid: '19.00',
      }),
    );
    expect(receipt).toMatchObject({
      status: 'VALID',
      purchaseInvoiceId: null,
      prepaidAmount: '19.00',
      payableAmount: '100.00',
      draftConfirmations: ['PREPAID_AMOUNT'],
    });
    const refused = await createDraft(receipt.id, vendor.id).expect(409);
    expect(refused.body).toMatchObject({
      code: 'SUPPLIER_E_INVOICE_CONFIRMATION_REQUIRED',
      params: { confirmations: 'PREPAID_AMOUNT' },
    });
    const { body } = await createDraft(receipt.id, vendor.id, [
      'PREPAID_AMOUNT',
    ]).expect(201);

    const audit = await prisma.auditLog.findFirstOrThrow({
      where: {
        entity_type: 'SupplierEInvoiceReceipt',
        entity_id: receipt.id,
      },
    });
    expect(audit.after).toMatchObject({
      event: 'DRAFT_CREATED',
      purchase_invoice_id: body.purchaseInvoiceId,
      confirmations: ['PREPAID_AMOUNT'],
    });
  });

  it('shows the bank warning on the bill, but the file only to its company', async () => {
    const vatId = nextVatId();
    const vendor = await createVendor(vatId, {
      iban: 'AT611904300234573201',
    });
    const receipt = await receive(
      ublInvoice({
        number: 'BANK-1',
        sellerVatId: vatId,
        iban: 'DE89370400440532013000',
      }),
    );
    expect(receipt.bankMismatch?.unknownIbans).toHaveLength(1);
    await send('get', `${ROUTE}/${receipt.id}`, otherCompanyBearer).expect(404);
    const bill = await send(
      'get',
      `${BILLS}/${receipt.purchaseInvoiceId}`,
      otherCompanyBearer,
    ).expect(200);
    expect(bill.body.e_invoice.bank_mismatch.unknown_ibans).toHaveLength(1);
    expect(JSON.stringify(bill.body.e_invoice)).not.toContain('0440532013');

    const untouched = await prisma.vendor.findFirstOrThrow({
      where: { id: vendor.id },
    });
    expect(untouched).toEqual(vendor);
  });

  it('reads the lines of an older valid receipt with a repeated check', async () => {
    const vatId = nextVatId();
    const { id } = await receive(
      ciiInvoice({ number: 'OLD-1', sellerVatId: vatId }),
    );
    const validate = () => send('post', `${ROUTE}/${id}/validate`);
    expect((await validate().expect(409)).body.code).toBe(
      'SUPPLIER_E_INVOICE_ALREADY_CHECKED',
    );
    // Received before AUT-4302: no lines. The vendor was created later.
    await prisma.supplierEInvoiceReceipt.updateMany({
      where: { id },
      data: { content: Prisma.DbNull },
    });
    await createVendor(vatId);

    const checked = await validate().expect(200);
    expect(checked.body).toMatchObject({
      status: 'VALID',
      hasContent: true,
      purchaseInvoiceId: expect.any(String),
    });
  });
});
