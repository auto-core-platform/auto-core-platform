import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import { AuthService } from '../src/auth/auth.service.js';
import request from 'supertest';
import { decodeDatevCsv } from '../src/finance/accounting-export/datev-csv.util.js';
import { DATEV_DATA_COLUMN_INDEX } from '../src/finance/accounting-export/datev-format.constants.js';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import {
  closeFinancePeriod,
  openAccountingExportFinancePeriod,
  seedDeAccountingExportProfile,
} from './accounting-export-test-utils.js';
import { startBankApp } from './support/bank-recorded-transfer-app.js';
import type { bankFixture } from './support/bank-reconciliation-fixture.js';
import { createMemberBearer } from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const DEBTOR = '10000';
const EXPORTS = '/api/finance/accounting-exports';

type Booking = {
  account: string;
  contra: string;
  side: string;
  amount: string;
  reference: string;
};

/** A day `monthsBack` months before the current one; day 0 ends the month before. */
const pastDay = (monthsBack: number, day: number) => {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - monthsBack, day),
  )
    .toISOString()
    .slice(0, 10);
};
const PERIOD = { dateFrom: pastDay(1, 1), dateTo: pastDay(0, 0) };

const unquote = (value: string) => value.replace(/^"|"$/g, '');

/** The customer account balance of the files: debits (S) less credits (H). */
const balanceOf = (bookings: Booking[]) =>
  bookings
    .filter((row) => row.account === DEBTOR)
    .reduce(
      (sum, row) =>
        sum + (row.side === 'S' ? 1 : -1) * Number(row.amount) * 100,
      0,
    ) / 100;

const references = (bookings: Booking[]) =>
  bookings.map((row) => `${row.reference} ${row.side}`).sort();

describe('Accounting export: delivered once and taken back (AUT-4672, e2e)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let fixture: Awaited<ReturnType<typeof bankFixture>>;
  let admin: string;
  let sales: string;
  let tenant: Awaited<ReturnType<typeof startBankApp>>['tenant'];
  let tenantId: string;
  let entityId: string;

  beforeAll(async () => {
    ({ app, base, prisma, fixture, tenant, admin, sales } =
      await startBankApp('aut4672'));
    tenantId = fixture.ownership.tenant_id;
    entityId = fixture.ownership.legal_entity_id;
  });

  afterAll(async () => teardownTestApp(app, base));

  beforeEach(async () => {
    await prisma.accountingExport.deleteMany({});
    await prisma.payment.deleteMany({});
    await prisma.invoiceItem.deleteMany({});
    await prisma.invoice.deleteMany({});
    await openAccountingExportFinancePeriod(prisma, tenantId);
    await seedDeAccountingExportProfile(base, tenantId, entityId, {
      isEnabled: true,
      serializerParams: {
        customerPaymentSource: 'ACP',
        customerPaymentAccount: '1200',
        customerOffsetAccount: '1360',
        purchaseExpenseAccount: '3400',
      },
    });
  });

  /** An issued invoice of the exported month with a frozen version-2 snapshot (119.00 gross). */
  async function invoice(number: string) {
    const day = pastDay(1, 5);
    const itemId = randomUUID();
    const allocation = {
      profileCode: 'ACP-DATEV-DE-EUR-1',
      profileVersion: 1,
      sourceCategoryKey: 'manual_line',
      sourceCategoryLabel: 'Manual invoice lines',
      revenueAccount: '8400',
      debtorAccount: DEBTOR,
      taxMode: 'STANDARD',
      taxRate: '19.00',
      taxTreatment: 'automatic',
      buKey: null,
      countryIso: 'DE',
      currency: 'EUR',
    };
    const address = {
      address_street: 'Str 1',
      address_city: 'Berlin',
      address_zip: '10115',
    };
    const created = await fixture.invoice(number, 119);
    await prisma.invoice.update({
      where: { id: created.id },
      data: {
        date: new Date(`${day}T12:00:00.000Z`),
        total_net: 100,
        total_tax: 19,
        items: {
          create: {
            id: itemId,
            tenant_id: tenantId,
            description: 'Brake Disc',
            quantity: 1,
            unit_price: 100,
            tax_rate: 19,
            accounting_snapshot: allocation,
          },
        },
        snapshot: {
          schema_version: 2,
          document_kind: 'INVOICE',
          template_version: 'invoice-pdf-v1',
          country_profile_version: 'legal-invoicing-v1',
          site_id: fixture.site.id,
          legal_entity_id: entityId,
          currency: 'EUR',
          seller: {
            ...address,
            name: 'Garage GmbH',
            country_iso: 'DE',
            address_line2: null,
            tax_number: '12/345/67890',
            vat_id: null,
            iban: null,
            bic: null,
            bank_name: null,
            email: null,
            phone: null,
            registration_number: null,
            registration_court: null,
            representatives: null,
          },
          customer: {
            ...address,
            type: 'PRIVATE',
            company_name: null,
            first_name: 'Max',
            last_name: 'Muster',
            email: null,
            phone: null,
            vat_id: null,
            address_country: 'DE',
          },
          vehicle: null,
          date: day,
          due_date: day,
          supply_date_from: day,
          supply_date_to: day,
          payment_terms: { days: 14, text: '14 days' },
          items: [
            {
              id: itemId,
              description: 'Brake Disc',
              quantity: '1.000',
              unit_price: '100.00',
              tax_rate: '19.00',
              line_discount_type: null,
              line_discount_value: null,
              net: '100.00',
              tax: '19.00',
              gross: '119.00',
              revenue_group_name: 'Manual invoice lines',
              accounting_allocation: allocation,
            },
          ],
          tax_breakdown: [
            { rate: '19.00', net: '100.00', tax: '19.00', gross: '119.00' },
          ],
          total_net: '100.00',
          total_tax: '19.00',
          total_gross: '119.00',
          notes: null,
          tax_mode: 'STANDARD',
          snapshot_created_at: `${day}T10:00:00.000Z`,
        },
      },
    });
    return created;
  }

  const post = (path: string, body: object, token = admin) =>
    request(app.getHttpServer())
      .post(path)
      .set('Authorization', token)
      .send(body);

  const pay = async (invoiceId: string) => {
    await openAccountingExportFinancePeriod(prisma, tenantId);
    await post(`/api/invoices/${invoiceId}/transfer-payments`, {
      idempotencyKey: randomUUID(),
      bookingDate: pastDay(1, 10),
      amount: '119.00',
      reference: 'Transfer',
      confirmWarnings: true,
    }).expect(201);
  };

  async function preview() {
    await closeFinancePeriod(base, tenantId, pastDay(0, 0));
    const response = await post(`${EXPORTS}/preview`, {
      legalEntityId: entityId,
      ...PERIOD,
    }).expect(200);
    expect(response.body.blockers).toEqual([]);
    return response;
  }

  async function generateBody() {
    const previewed = await preview();
    return {
      legalEntityId: entityId,
      ...PERIOD,
      previewHash: previewed.body.previewHash as string,
      profileVersion: previewed.body.profileVersion as number,
      idempotencyKey: randomUUID(),
      acknowledgeOverlap: true,
    };
  }

  async function download(id: string): Promise<Buffer> {
    const file = await request(app.getHttpServer())
      .get(`${EXPORTS}/${id}/download`)
      .set('Authorization', admin)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    return file.body as Buffer;
  }

  const bookingsOf = (file: Buffer): Booking[] =>
    decodeDatevCsv(file)
      .trimEnd()
      .split('\r\n')
      .slice(2)
      .map((line) => {
        const fields = line.split(';');
        const at = (index: number) => unquote(fields[index]);
        return {
          account: at(DATEV_DATA_COLUMN_INDEX.KONTO),
          contra: at(DATEV_DATA_COLUMN_INDEX.GEGENKONTO),
          side: at(DATEV_DATA_COLUMN_INDEX.SOLL_HABEN),
          amount: at(DATEV_DATA_COLUMN_INDEX.UMSATZ).replace(',', '.'),
          reference: at(DATEV_DATA_COLUMN_INDEX.BELEGFELD_1),
        };
      });

  async function exportNow() {
    const generated = await post(EXPORTS, await generateBody()).expect(201);
    const id = generated.body.id as string;
    return { id, bookings: bookingsOf(await download(id)) };
  }

  const withdraw = (id: string, token = admin) =>
    post(`${EXPORTS}/${id}/withdraw`, { reason: 'NOT_IMPORTED' }, token);

  /** RE-1 (paid) and RE-2 exported, the month reopened and RE-3 added. */
  async function ticketExample() {
    const first = await invoice('RE-1');
    await invoice('RE-2');
    await pay(first.id);
    const file1 = await exportNow();
    await openAccountingExportFinancePeriod(prisma, tenantId);
    await invoice('RE-3');
    return file1;
  }

  it('writes only what was never delivered; both files together give the ACP balance', async () => {
    const file1 = await ticketExample();

    const file2 = await exportNow();

    expect(references(file1.bookings)).toEqual(['RE-1 H', 'RE-1 S', 'RE-2 S']);
    expect(references(file2.bookings)).toEqual(['RE-3 S']);
    // Three invoices of 119.00, one of them paid.
    expect(balanceOf([...file1.bookings, ...file2.bookings])).toBe(238);
    expect((await preview()).body.rowCount).toBe(0);
  });

  it('delivers the content of a taken back run again and keeps its file', async () => {
    const file1 = await ticketExample();
    const before = await download(file1.id);

    const taken = await withdraw(file1.id).expect(200);
    const next = await exportNow();

    expect(taken.body).toMatchObject({
      id: file1.id,
      withdrawnReason: 'NOT_IMPORTED',
      withdrawnAt: expect.any(String),
    });
    expect(references(next.bookings)).toEqual([
      'RE-1 H',
      'RE-1 S',
      'RE-2 S',
      'RE-3 S',
    ]);
    expect((await download(file1.id)).equals(before)).toBe(true);
    const again = await withdraw(file1.id).expect(409);
    expect(again.body.code).toBe('EXPORT_ALREADY_WITHDRAWN');
  });

  it('books only the counter booking of an invoice cancelled after its export', async () => {
    const cancelled = await invoice('RE-1');
    await invoice('RE-2');
    const file1 = await exportNow();
    await prisma.invoice.update({
      where: { id: cancelled.id },
      data: { status: 'CANCELLED' },
    });
    await openAccountingExportFinancePeriod(prisma, tenantId);

    const file2 = await exportNow();

    expect(references(file2.bookings)).toEqual(['RE-1 H']);
    expect(balanceOf([...file1.bookings, ...file2.bookings])).toBe(119);
    expect((await preview()).body.rowCount).toBe(0);

    // The later run corrects a document of the earlier one, so it goes first.
    const blocked = await withdraw(file1.id).expect(409);
    expect(blocked.body.code).toBe('EXPORT_WITHDRAW_LATER_RUN_FIRST');
    await withdraw(file2.id).expect(200);
    await withdraw(file1.id).expect(200);
    // Neither file counts, and the cancelled invoice was never delivered.
    expect(references((await exportNow()).bookings)).toEqual(['RE-2 S']);
  });

  it('books a supplier bill back on the accounts of its file after both accounts changed (AUT-4888)', async () => {
    const vendor = await prisma.vendor.create({
      data: {
        tenant_id: tenantId,
        name: `Parts ${randomUUID()}`,
        account_number: '70000',
      },
    });
    const day = new Date(`${pastDay(1, 7)}T00:00:00.000Z`);
    const bill = await prisma.purchaseInvoice.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: entityId,
        vendor_id: vendor.id,
        vendor_invoice_number: 'ER-4672',
        invoice_number: `ER-${randomUUID()}`,
        status: 'POSTED',
        invoice_date: day,
        due_date: day,
        total_amount: 119,
        lines: {
          create: {
            tenant_id: tenantId,
            description: 'Rent',
            quantity: 1,
            unit_price: 100,
            tax_rate: 19,
            line_total: 119,
          },
        },
      },
    });
    const file1 = await exportNow();
    await openAccountingExportFinancePeriod(prisma, tenantId);
    await request(app.getHttpServer())
      .patch(`/api/purchase-invoices/${bill.id}/cancel`)
      .set('Authorization', admin)
      .send({ reason: 'Entered twice' })
      .expect(200);
    await prisma.vendor.update({
      where: { id: vendor.id },
      data: { account_number: '70011' },
    });
    await prisma.legalEntityAccountingProfile.updateMany({
      where: { tenant_id: tenantId, legal_entity_id: entityId },
      data: { serializer_params: { purchaseExpenseAccount: '3200' } },
    });

    const file2 = await exportNow();

    expect(file1.bookings).toEqual([
      expect.objectContaining({
        account: '70000',
        contra: '3400',
        side: 'H',
      }),
    ]);
    expect(file2.bookings).toEqual([{ ...file1.bookings[0], side: 'S' }]);
  });

  it('never puts the same booking into two exports made at the same time', async () => {
    await invoice('RE-1');
    const first = await generateBody();
    const second = { ...first, idempotencyKey: randomUUID() };

    const results = await Promise.all([
      post(EXPORTS, first),
      post(EXPORTS, second),
    ]);

    expect(results.map((result) => result.status).sort()).toEqual([201, 409]);
    expect(results.find((result) => result.status === 409)?.body.code).toBe(
      'EXPORT_PREVIEW_STALE',
    );
    expect(await prisma.accountingExport.count()).toBe(1);
  });

  it('lets accounting take a run back and refuses every other role', async () => {
    await invoice('RE-1');
    const run = await exportNow();
    const auth = app.get(AuthService);
    await withdraw(run.id, sales).expect(403);
    const technician = await createMemberBearer(base, auth, tenant, 'TECH');
    await withdraw(run.id, technician).expect(403);
    const accounting = await createMemberBearer(
      base,
      auth,
      tenant,
      'ACCOUNTING',
    );
    const member = await base.user.findFirstOrThrow({
      where: { email: `accounting-${tenantId}@example.com` },
      select: { id: true },
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenantId,
        user_id: member.id,
        site_id: fixture.site.id,
      },
    });
    await withdraw(run.id, accounting).expect(200);
  });

  // Keep this test last: its stock movement cannot be deleted and would be in the exports of later tests.
  it('delivers a stocktake difference of an exported month with its next export (AUT-4893)', async () => {
    await seedDeAccountingExportProfile(base, tenantId, entityId, {
      isEnabled: true,
      serializerParams: {
        stockAdjustmentAccount: '5800',
        stockAdjustmentStockAccount: '3300',
      },
    });
    const item = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: 'COUNT-4893',
        name: 'Filter',
        retail_price: 20,
        unit: 'pcs',
      },
    });
    const bin = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        code: 'BIN-4893',
        name: 'Bin',
        type: 'bin',
        site_id: fixture.site.id,
      },
    });
    await post(`/api/inventory/${item.id}/receive`, {
      locationId: bin.id,
      quantity: 10,
      unitCost: 4,
    }).expect(204);
    await invoice('RE-1');
    const file1 = await exportNow();
    await openAccountingExportFinancePeriod(prisma, tenantId);

    const counts = '/api/inventory-counts';
    const created = await post(counts, {
      scope: 'ITEM_LIST',
      itemIds: [item.id],
      effectiveDate: PERIOD.dateTo,
    }).expect(201);
    const count = `${counts}/${created.body.id}`;
    const opened = await post(`${count}/open`, {}).expect(200);
    await post(`${count}/lines/${opened.body.lines[0].id}/entries`, {
      quantity: 8,
    }).expect(201);
    await post(`${count}/complete`, {}).expect(200);
    await post(`${count}/post`, { postingDay: 'COUNT_DATE' }).expect(200);
    const file2 = await exportNow();

    expect(references(file1.bookings)).toEqual(['RE-1 S']);
    expect(file2.bookings).toEqual([
      expect.objectContaining({
        account: '3300',
        contra: '5800',
        side: 'H',
        amount: '8.00',
      }),
    ]);
  });
});
