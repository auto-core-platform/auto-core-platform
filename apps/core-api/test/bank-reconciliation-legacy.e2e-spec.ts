import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import type { PrismaService } from '../src/prisma/prisma.service.js';
import { startBankApp } from './support/bank-recorded-transfer-app.js';
import type { bankFixture } from './support/bank-reconciliation-fixture.js';
import { seedLegacyOpenItemImport } from './support/legacy-import-seed.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Bank reconciliation: open item of the previous system (AUT-2978, e2e)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let fixture: Awaited<ReturnType<typeof bankFixture>>;
  let admin: string;
  let sales: string;
  const api = '/api/bank-reconciliation';

  beforeAll(async () => {
    ({ app, base, prisma, fixture, admin, sales } =
      await startBankApp('bank-legacy'));
  });

  afterAll(async () => teardownTestApp(app, base));

  const openItem = async (
    docNo: string,
    overrides: {
      legalEntityId?: string;
      remaining?: string;
      applied?: boolean;
    } = {},
  ) => {
    const { tenant_id } = fixture.ownership;
    const legalEntityId =
      overrides.legalEntityId ?? fixture.ownership.legal_entity_id;
    const source = { tenant_id, source_system: 'legacy-dms' };
    const { run, job } = await seedLegacyOpenItemImport(prisma, source, {
      legal_entity_id: legalEntityId,
      cutover_date: fixture.date,
      status: overrides.applied === false ? 'DRY_RUN_DONE' : 'APPLIED',
    });
    const customer = await prisma.customer.create({
      data: { tenant_id, first_name: 'Franz', last_name: 'Huber' },
    });
    const remaining = overrides.remaining ?? '450.00';
    return prisma.legacyDocument.create({
      data: {
        ...source,
        legal_entity_id: legalEntityId,
        external_id: randomUUID(),
        doc_type: 'OPEN_ITEM',
        origin: 'PRIOR_SYSTEM',
        doc_no: docNo,
        doc_date: fixture.date,
        customer_id: customer.id,
        currency: 'EUR',
        net_total: '450.00',
        vat_total: '0.00',
        gross_total: '450.00',
        remaining_amount: remaining,
        payload_json: {},
        payload_sha256: 'b'.repeat(64),
        retain_until: new Date(
          Date.UTC(fixture.date.getUTCFullYear() + 8, 11, 31),
        ),
        import_job_id: job.id,
        migration_run_id: run.id,
      },
    });
  };

  const send = (method: 'get' | 'post', path: string, header: string) =>
    request(app.getHttpServer())
      [method](`${api}${path}`)
      .set('Authorization', header);
  const get = (path: string, header = admin) => send('get', path, header);
  const post = (path: string, body: object, header = admin) =>
    send('post', path, header).send(body);
  const suggestions = (id: string, header = admin) =>
    get(`/transactions/${id}/suggestions`, header);
  const file = (
    id: string,
    legacyDocumentId: string,
    expectedVersion = 1,
    header = admin,
  ) =>
    post(
      `/transactions/${id}/file-legacy`,
      { expectedVersion, legacyDocumentId },
      header,
    );
  const exportCsv = async () => {
    const batch = await post('/exports', {
      legal_entity_id: fixture.ownership.legal_entity_id,
    }).expect(200);
    const download = await get(`/exports/${batch.body.id}/download`).expect(
      200,
    );
    return { batch: batch.body, csv: download.text };
  };
  const snapshot = (id: string) =>
    prisma.legacyDocument.findFirstOrThrow({
      where: { tenant_id: fixture.ownership.tenant_id, id },
    });
  const paymentCount = () =>
    prisma.payment.count({
      where: { tenant_id: fixture.ownership.tenant_id },
    });

  it('names the open item with customer and remaining amount, only in the same entity and current snapshot', async () => {
    const item = await openItem('RE-A-1001');
    const otherEntity = await prisma.legalEntity.create({
      data: {
        tenant_id: fixture.ownership.tenant_id,
        name: 'Andere GmbH',
        country_iso: 'AT',
      },
    });
    await openItem('RE-A-1002', { legalEntityId: otherEntity.id });
    await openItem('RE-A-1003', { remaining: '0.00' });
    await openItem('RE-A-1004', { applied: false });
    const transfer = await fixture.transfer('re-a-1001, Huber', 450);

    const offered = await suggestions(transfer.id).expect(200);
    expect(offered.body.legacyOpenItems).toEqual([
      {
        id: item.id,
        docNo: 'RE-A-1001',
        customerName: 'Franz Huber',
        remainingAmount: '450.00',
      },
    ]);
    for (const reference of ['RE-A-1002', 'RE-A-1003', 'RE-A-1004', 'Miete']) {
      const other = await fixture.transfer(reference, 450);
      const result = await suggestions(other.id).expect(200);
      expect(result.body.legacyOpenItems).toEqual([]);
    }
  });

  it('files with reason and number in one call, books nothing, exports it and can be undone', async () => {
    const item = await openItem('RE-A-2001');
    const before = await snapshot(item.id);
    const payments = await paymentCount();
    const transfer = await fixture.transfer('RE-A-2001', 450);

    const filed = await file(transfer.id, item.id).expect(200);
    expect(filed.body).toMatchObject({ status: 'IGNORED', allocations: [] });

    const list = await get('/transactions?status=IGNORED').expect(200);
    expect(
      list.body.data.find((row: { id: string }) => row.id === transfer.id),
    ).toMatchObject({
      ignored_reason: 'Altposten Vorsystem',
      ignored_legacy_doc_no: 'RE-A-2001',
    });

    const first = await exportCsv();
    expect(first.batch).toMatchObject({
      allocation_count: 1,
      reversal_count: 0,
    });
    expect(first.csv).toContain(
      'Altposten Vorsystem;RE-A-2001;Franz Huber;450,00;EUR;RE-A-2001;',
    );

    await post(`/transactions/${transfer.id}/undo`, {
      expectedVersion: filed.body.version,
    }).expect(200);
    const second = await exportCsv();
    expect(second.batch).toMatchObject({
      allocation_count: 0,
      reversal_count: 1,
    });
    expect(second.csv).toContain('Storno;RE-A-2001;Franz Huber;-450,00;');

    expect(await paymentCount()).toBe(payments);
    expect(await snapshot(item.id)).toEqual(before);
  });

  it('never exports a filing that was undone before the export', async () => {
    const item = await openItem('RE-A-3001');
    const transfer = await fixture.transfer('RE-A-3001', 450);
    const filed = await file(transfer.id, item.id).expect(200);
    await post(`/transactions/${transfer.id}/undo`, {
      expectedVersion: filed.body.version,
    }).expect(200);

    const refused = await post('/exports', {
      legal_entity_id: fixture.ownership.legal_entity_id,
    }).expect(409);
    expect(refused.body.code).toBe('BANK_EXPORT_NOTHING_NEW');
  });

  it('refuses an item the reference does not name, a stale version and a second filing', async () => {
    const item = await openItem('RE-A-4001');
    const unrelated = await openItem('RE-A-4002');
    const transfer = await fixture.transfer('RE-A-4001', 450);

    await file(transfer.id, unrelated.id).expect(409);
    await file(transfer.id, item.id, 7).expect(409);
    await file(transfer.id, item.id).expect(200);
    await file(transfer.id, item.id, 2).expect(409);
    expect(
      await prisma.bankLegacyFiling.count({
        where: {
          tenant_id: fixture.ownership.tenant_id,
          bank_transaction_id: transfer.id,
        },
      }),
    ).toBe(1);
  });

  /** Art and "Rest der Überweisung" of the lines the file carries for one transfer. */
  const remaindersOf = (csv: string, bankRef: string) =>
    csv
      .split('\r\n')
      .map((row) => row.split(';'))
      .filter((cells) => cells[6] === bankRef)
      .map((cells) => [cells[0], cells[7]]);
  const fileExportUndo = async (number: string) => {
    const item = await openItem(number);
    const transfer = await fixture.transfer(number, 450);
    const filed = await file(transfer.id, item.id).expect(200);
    await exportCsv();
    const undone = await post(`/transactions/${transfer.id}/undo`, {
      expectedVersion: filed.body.version,
    }).expect(200);
    return { item, transfer, version: undone.body.version as number };
  };
  const confirm = async (transactionId: string, version: number) => {
    const invoice = await fixture.invoice(
      `INV-${version}-${transactionId}`,
      450,
    );
    return post(`/transactions/${transactionId}/confirm`, {
      invoiceId: invoice.id,
      transactionVersion: version,
    }).expect(200);
  };

  it('exports no remainder for an undone filing whose credit is then booked to an invoice', async () => {
    const { transfer, version } = await fileExportUndo('RE-A-6001');
    await confirm(transfer.id, version);

    const { csv } = await exportCsv();
    expect(remaindersOf(csv, transfer.bank_ref)).toEqual([
      ['Zuordnung', '0,00'],
      ['Storno', '0,00'],
    ]);
  });

  it('exports no remainder for an undone filing that is filed again', async () => {
    const { item, transfer, version } = await fileExportUndo('RE-A-7001');
    await file(transfer.id, item.id, version).expect(200);

    const { csv } = await exportCsv();
    expect(remaindersOf(csv, transfer.bank_ref)).toEqual([
      ['Altposten Vorsystem', '0,00'],
      ['Storno', '0,00'],
    ]);
  });

  it('exports no remainder for an undone allocation whose credit is then filed', async () => {
    const item = await openItem('RE-A-8001');
    const transfer = await fixture.transfer('RE-A-8001', 450);
    const confirmed = await confirm(transfer.id, 1);
    await exportCsv();
    const undone = await post(`/transactions/${transfer.id}/undo`, {
      expectedVersion: confirmed.body.version,
      allocationId: confirmed.body.allocations[0].id,
    }).expect(200);
    await file(transfer.id, item.id, undone.body.version).expect(200);

    const { csv } = await exportCsv();
    expect(remaindersOf(csv, transfer.bank_ref)).toEqual([
      ['Storno', '0,00'],
      ['Altposten Vorsystem', '0,00'],
    ]);
  });

  it('answers 403 to a role without access to the open items', async () => {
    const item = await openItem('RE-A-5001');
    const transfer = await fixture.transfer('RE-A-5001', 450);
    await suggestions(transfer.id, sales).expect(403);
    await file(transfer.id, item.id, 1, sales).expect(403);
  });
});
