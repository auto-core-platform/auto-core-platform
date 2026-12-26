import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { startBankApp } from './support/bank-recorded-transfer-app.js';
import type { bankFixture } from './support/bank-reconciliation-fixture.js';
import { seedLegacyOpenItemImport } from './support/legacy-import-seed.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Accounting export: bank credits that are not exported (e2e, AUT-4673)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let fixture: Awaited<ReturnType<typeof bankFixture>>;
  let admin: string;
  let invoiceId: string;
  const bank = '/api/bank-reconciliation';
  const list = '/api/finance/accounting-export-not-exported';

  beforeAll(async () => {
    ({ app, base, prisma, fixture, admin } =
      await startBankApp('aut4673-credits'));
    const { tenant_id } = fixture.ownership;
    const users = await base.user.findMany({
      where: { memberships: { some: { tenant_id } } },
      select: { id: true },
    });
    await prisma.siteMembership.createMany({
      data: users.map((user) => ({
        tenant_id,
        user_id: user.id,
        site_id: fixture.site.id,
        is_active: true,
      })),
      skipDuplicates: true,
    });
    await seedCredits();
  });

  afterAll(async () => teardownTestApp(app, base));

  const post = (path: string, body: object) =>
    request(app.getHttpServer())
      .post(`${bank}${path}`)
      .set('Authorization', admin)
      .send(body)
      .expect(200);

  /** The month of the fixture's booking day. */
  const month = () => fixture.date.toISOString().slice(0, 7);
  const period = () => {
    const [year, number] = month().split('-').map(Number);
    const last = new Date(Date.UTC(year, number, 0)).getUTCDate();
    return {
      legalEntityId: fixture.ownership.legal_entity_id,
      dateFrom: `${month()}-01`,
      dateTo: `${month()}-${last}`,
    };
  };
  const get = (path: string, query: object) =>
    request(app.getHttpServer())
      .get(`${list}${path}`)
      .set('Authorization', admin)
      .query(query)
      .expect(200);
  const items = async (kind: string) =>
    (
      await get('/items', {
        legalEntityId: fixture.ownership.legal_entity_id,
        month: month(),
        kind,
      })
    ).body as unknown[];
  const controlSums = async () =>
    (await get('/control-sums', period())).body as unknown[];

  async function legacyOpenItem(docNo: string) {
    const { tenant_id, legal_entity_id } = fixture.ownership;
    const source = { tenant_id, source_system: 'legacy-dms' };
    const { run, job } = await seedLegacyOpenItemImport(prisma, source, {
      legal_entity_id,
      cutover_date: fixture.date,
      status: 'APPLIED',
    });
    const customer = await prisma.customer.create({
      data: { tenant_id, first_name: 'Franz', last_name: 'Huber' },
    });
    return prisma.legacyDocument.create({
      data: {
        ...source,
        legal_entity_id,
        external_id: docNo,
        doc_type: 'OPEN_ITEM',
        origin: 'PRIOR_SYSTEM',
        doc_no: docNo,
        doc_date: fixture.date,
        customer_id: customer.id,
        currency: 'EUR',
        net_total: '450.00',
        vat_total: '0.00',
        gross_total: '450.00',
        remaining_amount: '450.00',
        payload_json: {},
        payload_sha256: 'b'.repeat(64),
        retain_until: new Date(
          Date.UTC(fixture.date.getUTCFullYear() + 8, 11, 31),
        ),
        import_job_id: job.id,
        migration_run_id: run.id,
      },
    });
  }

  /** One credit of each kind: 80 booked with 40 left over, 450 for an old item, 30 ignored. */
  async function seedCredits() {
    const invoice = await fixture.invoice('RE-4673-1', 80);
    invoiceId = invoice.id;
    const paid = await fixture.transfer('RE-4673-1', 120);
    await post(`/transactions/${paid.id}/confirm`, {
      invoiceId,
      transactionVersion: 1,
    });
    const old = await legacyOpenItem('RE-A-4673');
    const legacy = await fixture.transfer('RE-A-4673', 450);
    await post(`/transactions/${legacy.id}/file-legacy`, {
      expectedVersion: 1,
      legacyDocumentId: old.id,
    });
    const ignored = await fixture.transfer('Privat', 30);
    await post(`/transactions/${ignored.id}/ignore`, {
      expectedVersion: 1,
      reason: 'Private Einlage',
    });
  }

  const sum = () => ({
    month: month(),
    iban: fixture.receivingIban,
    received: '600.00',
    notExported: '520.00',
  });

  it('shows no control total for a month without money received', async () => {
    const year = fixture.date.getUTCFullYear() - 1;
    const empty = {
      ...period(),
      dateFrom: `${year}-01-01`,
      dateTo: `${year}-01-31`,
    };

    expect((await get('/control-sums', empty)).body).toEqual([]);
  });

  it('lists the payment of an old open item with customer, old number, date and amount', async () => {
    expect(await items('LEGACY_OPEN_ITEM_PAYMENT')).toEqual([
      expect.objectContaining({
        date: fixture.date.toISOString().slice(0, 10),
        reference: 'RE-A-4673',
        party: 'Franz Huber',
        amount: '450.00',
      }),
    ]);
  });

  it('lists the ignored credit with its reason and the overpayment rest', async () => {
    expect(await items('IGNORED_CREDIT')).toEqual([
      expect.objectContaining({
        reference: 'Privat',
        amount: '30.00',
        reason: 'Private Einlage',
      }),
    ]);
    expect(await items('OVERPAYMENT_REST')).toEqual([
      expect.objectContaining({ reference: 'RE-4673-1', amount: '40.00' }),
    ]);
  });

  it('shows the difference until the allocation is exported, then the control total fits', async () => {
    expect(await controlSums()).toEqual([
      { ...sum(), exported: '0.00', difference: '80.00' },
    ]);
    await prisma.payment.updateMany({
      where: { ...fixture.ownership, invoice_id: invoiceId },
      data: { export_booked_at: new Date() },
    });
    expect(await controlSums()).toEqual([
      { ...sum(), exported: '80.00', difference: '0.00' },
    ]);
  });
});
