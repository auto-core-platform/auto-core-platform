import { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PdfStorage } from '../src/common/pdf/pdf-storage.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import { seedTenantLockDate } from './fiscal-lock-test-utils.js';

/** AUT-2779: supplier credit notes: record, payables, offset and reversal, export, roles, tenants. */
describe('Vendor credit notes (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let owner: string;
  let accounting: string;
  let tech: string;
  let stranger: string;
  let counter = 0;
  const objects = new Map<string, Buffer>();

  const today = () => new Date().toISOString().slice(0, 10);
  const PDF = Buffer.from('%PDF-1.4 credit note');
  const http = () => request(app.getHttpServer());

  async function vendor(name: string) {
    counter += 1;
    const row = await prisma.vendor.create({
      data: {
        tenant_id: tenantId,
        name,
        email: `credit-${Date.now()}-${counter}@example.com`,
        account_number: `7${String(counter).padStart(4, '0')}`,
      },
    });
    return row.id;
  }

  async function postedBill(vendorId: string, total: number) {
    counter += 1;
    return prisma.purchaseInvoice.create({
      data: {
        tenant_id: tenantId,
        vendor_id: vendorId,
        vendor_invoice_number: `BILL-${Date.now()}-${counter}`,
        status: 'POSTED',
        invoice_date: new Date(),
        due_date: new Date(),
        total_amount: total,
      },
    });
  }

  function record(
    vendorId: string,
    fields: Record<string, string>,
    bearer = owner,
    file: Buffer | null = PDF,
  ) {
    const call = http()
      .post('/api/vendor-credit-notes')
      .set('Authorization', bearer);
    const all = {
      vendorId,
      creditDate: today(),
      amount: '60',
      taxRate: '20',
      ...fields,
    };
    for (const [key, value] of Object.entries(all)) call.field(key, value);
    return file ? call.attach('file', file, 'gutschrift.pdf') : call;
  }

  const offset = (
    id: string,
    purchaseInvoiceId: string,
    amount: number,
    bearer = owner,
  ) =>
    http()
      .post(`/api/vendor-credit-notes/${id}/offsets`)
      .set('Authorization', bearer)
      .send({ purchaseInvoiceId, amount });

  const payables = async (vendorId: string) =>
    (
      await http()
        .get(`/api/vendors/${vendorId}/payables`)
        .set('Authorization', owner)
        .expect(200)
    ).body as { open_amount: string; credit_amount: string };

  const billDetail = async (id: string) =>
    (
      await http()
        .get(`/api/purchase-invoices/${id}`)
        .set('Authorization', owner)
        .expect(200)
    ).body as {
      status: string;
      open_amount: string;
      payments: {
        id: string;
        vendor_credit_note: { credit_number: string } | null;
      }[];
    };

  /** Members start without a site; put them on the owner's site like a real colleague. */
  async function joinSite(firebaseUid: string, siteId: string) {
    const user = await basePrisma.user.update({
      where: { firebaseUid },
      data: { active_site_id: siteId },
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenantId,
        user_id: user.id,
        site_id: siteId,
        is_active: true,
      },
    });
  }

  beforeAll(async () => {
    process.env.INVOICE_PDF_BUCKET ||= 'test-invoice-pdf';
    app = await createE2eApp((builder) =>
      builder.overrideProvider(PdfStorage).useValue({
        publishImmutableObject: ({
          key,
          body,
        }: {
          key: string;
          body: Buffer;
        }) => {
          objects.set(key, body);
          return Promise.resolve();
        },
        getPdfStream: ({ key }: { key: string }) =>
          Promise.resolve({
            stream: Readable.from([objects.get(key)!]),
            contentLength: objects.get(key)!.length,
          }),
      }),
    );
    basePrisma = app.get(PrismaService);
    const auth = app.get(AuthService);
    const tenant = await createTestTenant(basePrisma, 'aut2779a');
    const other = await createTestTenant(basePrisma, 'aut2779b');
    tenantId = tenant.tenantId;
    otherTenantId = other.tenantId;
    prisma = createTenantAwarePrisma(basePrisma, tenantId);
    owner = `Bearer ${createTestAuthToken(auth, tenant)}`;
    stranger = `Bearer ${createTestAuthToken(auth, other)}`;
    accounting = await createMemberBearer(
      basePrisma,
      auth,
      tenant,
      'ACCOUNTING',
    );
    tech = await createMemberBearer(basePrisma, auth, tenant, 'TECH');
    const site = await prisma.site.findFirstOrThrow({});
    await joinSite(`e2e-accounting-${tenantId}`, site.id);
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, tenantId);
    await cleanupTestTenantGraph(basePrisma, otherTenantId);
    await teardownTestApp(app);
  });

  it('records a credit note with its document and shows it as negative payable', async () => {
    const vendorId = await vendor('Guthaben Teile');
    const res = await record(vendorId, { creditNumber: 'GS-1' }, accounting);

    expect(res.body).toMatchObject({
      total_amount: '60.00',
      remaining_amount: '60.00',
      tax_rate: '20.00',
      document_filename: 'gutschrift.pdf',
    });
    expect(await payables(vendorId)).toMatchObject({
      open_amount: '-60.00',
      credit_amount: '60.00',
    });
    const file = await http()
      .get(`/api/vendor-credit-notes/${res.body.id}/document`)
      .set('Authorization', owner)
      .expect(200);
    expect(file.headers['content-type']).toContain('application/pdf');
  });

  it('rejects a duplicate number, a bad rate, a missing document and a bill of another supplier', async () => {
    const vendorId = await vendor('Regeln AG');
    const foreignBill = await postedBill(await vendor('Andere AG'), 100);
    await record(vendorId, { creditNumber: 'GS 7' }).expect(201);

    const duplicate = await record(vendorId, { creditNumber: 'gs7' }).expect(
      409,
    );
    expect(duplicate.body.code).toBe('VENDOR_CREDIT_NOTE_DUPLICATE_NUMBER');
    const rate = await record(vendorId, {
      creditNumber: 'GS-8',
      taxRate: '19',
    }).expect(400);
    expect(rate.body.code).toBe('VENDOR_CREDIT_NOTE_TAX_RATE_NOT_ALLOWED');
    const noFile = await record(
      vendorId,
      { creditNumber: 'GS-9' },
      owner,
      null,
    ).expect(400);
    expect(noFile.body.code).toBe('PURCHASE_DOCUMENT_REQUIRED');
    const bill = await record(vendorId, {
      creditNumber: 'GS-10',
      purchaseInvoiceId: foreignBill.id,
    }).expect(400);
    expect(bill.body.code).toBe('VENDOR_CREDIT_NOTE_BILL_INVALID');
    const zero = await record(vendorId, {
      creditNumber: 'GS-11',
      amount: '0',
    }).expect(400);
    expect(zero.body.code).toBe('VENDOR_CREDIT_NOTE_AMOUNT_INVALID');
  });

  it('offsets an open bill, lowers the payable and reverses by cancelling the offset', async () => {
    const vendorId = await vendor('Verrechnung KG');
    const bill = await postedBill(vendorId, 100);
    const note = (
      await record(vendorId, {
        creditNumber: 'GS-20',
        purchaseInvoiceId: bill.id,
      }).expect(201)
    ).body as { id: string };
    expect((await payables(vendorId)).open_amount).toBe('40.00');

    const done = await offset(note.id, bill.id, 60, accounting).expect(201);
    expect(done.body.remaining_amount).toBe('0.00');
    const afterOffset = await billDetail(bill.id);
    expect(afterOffset.open_amount).toBe('40.00');
    expect(afterOffset.payments[0].vendor_credit_note?.credit_number).toBe(
      'GS-20',
    );
    expect((await payables(vendorId)).open_amount).toBe('40.00');

    const over = await offset(note.id, bill.id, 1).expect(400);
    expect(over.body.code).toBe('VENDOR_CREDIT_NOTE_EXCEEDS_REMAINING');
    const cancelBill = await http()
      .patch(`/api/purchase-invoices/${bill.id}/cancel`)
      .set('Authorization', owner)
      .send({ reason: 'Fehler' })
      .expect(400);
    expect(cancelBill.body.code).toBe('PURCHASE_INVOICE_HAS_PAYMENTS');

    await http()
      .patch(
        `/api/purchase-invoices/${bill.id}/payments/${afterOffset.payments[0].id}/cancel`,
      )
      .set('Authorization', accounting)
      .send({ reason: 'Falsche Rechnung' })
      .expect(200);
    expect((await billDetail(bill.id)).open_amount).toBe('100.00');
    const open = await http()
      .get('/api/vendor-credit-notes')
      .query({ vendorId, openOnly: 'true' })
      .set('Authorization', owner)
      .expect(200);
    expect(open.body.data[0].remaining_amount).toBe('60.00');
  });

  it('closes a bill that the credit settles and refuses amounts above the open amount', async () => {
    const vendorId = await vendor('Voll GmbH');
    const bill = await postedBill(vendorId, 50);
    const note = (await record(vendorId, { creditNumber: 'GS-30' }).expect(201))
      .body as { id: string };

    const over = await offset(note.id, bill.id, 60).expect(400);
    expect(over.body.code).toBe('PURCHASE_PAYMENT_EXCEEDS_OPEN_AMOUNT');
    await offset(note.id, bill.id, 50).expect(201);
    expect((await billDetail(bill.id)).status).toBe('PAID');

    const otherBill = await postedBill(await vendor('Fremd GmbH'), 50);
    const mismatch = await offset(note.id, otherBill.id, 10).expect(400);
    expect(mismatch.body.code).toBe('VENDOR_CREDIT_NOTE_VENDOR_MISMATCH');
  });

  it('pages the list, filters open notes in the database and totals all of them', async () => {
    const vendorId = await vendor('Seiten AG');
    const bill = await postedBill(vendorId, 60);
    const ids: string[] = [];
    for (const creditNumber of ['GS-P1', 'GS-P2', 'GS-P3']) {
      const res = await record(vendorId, { creditNumber }).expect(201);
      ids.push((res.body as { id: string }).id);
    }
    await offset(ids[0], bill.id, 60).expect(201);
    const list = async (query: Record<string, string>) =>
      (
        await http()
          .get('/api/vendor-credit-notes')
          .query({ vendorId, ...query })
          .set('Authorization', owner)
          .expect(200)
      ).body as {
        data: { id: string }[];
        meta: { totalCount: number; hasMore: boolean; pageSize: number };
        open_total: string;
      };

    const first = await list({ openOnly: 'true', pageSize: '1' });
    const second = await list({ openOnly: 'true', pageSize: '1', page: '2' });
    const all = await list({ pageSize: '1000' });

    expect(first.meta).toMatchObject({ totalCount: 2, hasMore: true });
    expect(second.meta.hasMore).toBe(false);
    expect([first.data[0].id, second.data[0].id].sort()).toEqual(
      [ids[1], ids[2]].sort(),
    );
    expect(first.open_total).toBe('120.00');
    expect(all.meta).toMatchObject({ totalCount: 3, pageSize: 100 });
  });

  it('lists the credit note as its own document in the accounting export', async () => {
    const vendorId = await vendor('Export Teile');
    const note = (await record(vendorId, { creditNumber: 'GS-40' }).expect(201))
      .body as { id: string };
    const stored = await prisma.vendorCreditNote.findFirstOrThrow({
      where: { id: note.id },
    });

    const res = await http()
      .get('/api/finance/accounting-export-readiness')
      .query({
        legalEntityId: stored.legal_entity_id,
        dateFrom: today(),
        dateTo: today(),
        limit: 100,
      })
      .set('Authorization', owner)
      .expect(200);

    const row = (
      res.body.data as { id: string; kind: string; grossTotal: string }[]
    ).find((entry) => entry.id === note.id);
    expect(row).toMatchObject({ kind: 'VENDOR_CREDIT_NOTE' });
  });

  it('takes the cost type over from the bill, lets the user change it and stops at the export (AUT-4885)', async () => {
    const vendorId = await vendor('Kostenart Teile');
    const bill = await postedBill(vendorId, 180);
    const line = { tenant_id: tenantId, quantity: 1, tax_rate: 20 };
    await prisma.purchaseInvoiceLine.createMany({
      data: [
        { ...line, description: 'Filter', unit_price: 100, line_total: 120 },
        { ...line, description: 'Fracht', unit_price: 50, line_total: 60 },
      ].map((row, index) => ({
        ...row,
        purchase_invoice_id: bill.id,
        cost_type: index === 0 ? ('PARTS' as const) : ('FREIGHT' as const),
      })),
    });
    const propose = (bearer: string) =>
      http()
        .get('/api/vendor-credit-notes/cost-type-proposal')
        .query({
          purchaseInvoiceId: bill.id,
          taxCode: 'DOMESTIC',
          taxRate: '20',
        })
        .set('Authorization', bearer);
    await propose(tech).expect(403);
    await propose(stranger).expect(404);
    const proposal = await propose(accounting).expect(200);
    expect(proposal.body).toEqual({ cost_type: 'PARTS', several: true });

    const linked = { purchaseInvoiceId: bill.id };
    const note = (
      await record(vendorId, { ...linked, creditNumber: 'GS-K1' }).expect(201)
    ).body as { id: string; cost_type: string };
    expect(note.cost_type).toBe('PARTS');
    const none = await record(vendorId, {
      ...linked,
      creditNumber: 'GS-K2',
      costType: '',
    }).expect(201);
    expect(none.body.cost_type).toBeNull();

    const change = (bearer: string, costType: string | null) =>
      http()
        .patch(`/api/vendor-credit-notes/${note.id}/cost-type`)
        .set('Authorization', bearer)
        .send({ costType });
    await change(tech, 'FREIGHT').expect(403);
    await change(stranger, 'FREIGHT').expect(404);
    await change(owner, 'NOPE').expect(400);
    const changed = await change(accounting, 'FREIGHT').expect(200);
    expect(changed.body.cost_type).toBe('FREIGHT');

    const stored = await prisma.vendorCreditNote.findFirstOrThrow({
      where: { id: note.id },
    });
    const run = await prisma.accountingExport.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: stored.legal_entity_id!,
        date_from: new Date(today()),
        date_to: new Date(today()),
        profile_snapshot: {},
        document_manifest: [
          {
            kind: 'VENDOR_CREDIT_NOTE',
            id: note.id,
            number: 'GS-K1',
            date: today(),
          },
        ],
        site_ids: [],
        file_bytes: Buffer.from('x'),
        file_sha256: 'x',
        byte_length: 1,
        row_count: 1,
        document_count: 1,
        idempotency_key: randomUUID(),
        request_hash: 'x',
      },
    });
    const refused = await change(owner, null).expect(409);
    expect(refused.body.code).toBe('VENDOR_CREDIT_NOTE_EXPORTED');
    await prisma.accountingExport.deleteMany({ where: { id: run.id } });
  });

  it('books a credit note of a locked month on the first open day (AUT-4613)', async () => {
    const now = new Date();
    const monthDay = (offset: number, day: number) =>
      new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + offset, day))
        .toISOString()
        .slice(0, 10);
    const lockDay = monthDay(0, 0);
    const creditDate = monthDay(-1, 28);
    const vendorId = await vendor('Sperre Teile');
    await seedTenantLockDate(
      prisma,
      tenantId,
      new Date(`${lockDay}T00:00:00.000Z`),
    );
    try {
      const refused = await record(vendorId, {
        creditNumber: 'GS-4613-A',
        creditDate,
        postingDate: lockDay,
      }).expect(422);
      expect(refused.body.code).toBe('FISCAL_PERIOD_LOCKED');

      const note = await record(vendorId, {
        creditNumber: 'GS-4613-B',
        creditDate,
      }).expect(201);
      expect(String(note.body.posting_date).slice(0, 10)).toBe(monthDay(0, 1));
      expect(String(note.body.credit_date).slice(0, 10)).toBe(creditDate);
    } finally {
      await seedTenantLockDate(prisma, tenantId, null);
    }
  });

  it('forbids technicians and hides credit notes from other tenants', async () => {
    const vendorId = await vendor('Rollen AG');
    const bill = await postedBill(vendorId, 100);
    const note = (await record(vendorId, { creditNumber: 'GS-50' }).expect(201))
      .body as { id: string };

    await record(vendorId, { creditNumber: 'GS-51' }, tech).expect(403);
    await http()
      .get('/api/vendor-credit-notes')
      .set('Authorization', tech)
      .expect(403);
    await http()
      .get(`/api/vendor-credit-notes/${note.id}/document`)
      .set('Authorization', tech)
      .expect(403);
    await offset(note.id, bill.id, 10, tech).expect(403);

    const list = await http()
      .get('/api/vendor-credit-notes')
      .set('Authorization', stranger)
      .expect(200);
    expect(list.body).toMatchObject({ data: [], open_total: '0.00' });
    await http()
      .get(`/api/vendor-credit-notes/${note.id}/document`)
      .set('Authorization', stranger)
      .expect(404);
    await offset(note.id, bill.id, 10, stranger).expect(404);
    await record(vendorId, { creditNumber: 'GS-52' }, stranger).expect(404);
  });

  // Last: the second company stays in the tenant.
  it('keeps the credit of one company away from the bill of another', async () => {
    const vendorId = await vendor('Zwei Firmen AG');
    const note = (await record(vendorId, { creditNumber: 'GS-60' }).expect(201))
      .body as { id: string };
    const second = await prisma.legalEntity.create({
      data: { tenant_id: tenantId, name: 'Zweite GmbH', country_iso: 'AT' },
    });
    const bill = await postedBill(vendorId, 100);
    await prisma.purchaseInvoice.updateMany({
      where: { id: bill.id, tenant_id: tenantId },
      data: { legal_entity_id: second.id },
    });

    // Without a site of the second company its bill is unknown; with one the companies still do not mix.
    await offset(note.id, bill.id, 10).expect(404);
    const site = await prisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: second.id,
        name: 'Zweite Filiale',
        code: 'ZWEITE',
      },
    });
    const admin = await prisma.tenantMember.findFirstOrThrow({
      where: { tenant_id: tenantId, role: 'ADMIN', is_active: true },
    });
    await prisma.siteMembership.create({
      data: { tenant_id: tenantId, user_id: admin.user_id, site_id: site.id },
    });
    const res = await offset(note.id, bill.id, 10).expect(400);
    expect(res.body.code).toBe('VENDOR_CREDIT_NOTE_LEGAL_ENTITY_MISMATCH');
    const offered = await http()
      .get('/api/vendor-credit-notes')
      .query({ forBillId: bill.id, openOnly: 'true' })
      .set('Authorization', owner)
      .expect(200);
    expect(offered.body).toMatchObject({ data: [], open_total: '0.00' });
  });
});
