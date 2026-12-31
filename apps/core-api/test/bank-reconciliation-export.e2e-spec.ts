import type { INestApplication } from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { bankFixture } from './support/bank-reconciliation-fixture.js';
import {
  createMemberBearer,
  createSiteMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

describe('Bank reconciliation export and follow-up (e2e, AUT-1331)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let fixture: Awaited<ReturnType<typeof bankFixture>>;
  let admin: string;
  let sales: string;
  let tech: string;
  let accounting: string;
  let otherTenantAdmin: string;
  const api = '/api/bank-reconciliation';

  beforeAll(async () => {
    app = (await Test.createTestingModule({ imports: [AppModule] }).compile())
      .createNestApplication()
      .setGlobalPrefix('api')
      .useGlobalPipes(createGlobalValidationPipe());
    await app.init();
    base = app.get(PrismaService);
    const tenant = await createTestTenant(base, 'bank-export');
    const other = await createTestTenant(base, 'bank-export-other');
    prisma = createTenantAwarePrisma(base, tenant.tenantId);
    fixture = await bankFixture(prisma, tenant.tenantId);
    admin = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;
    otherTenantAdmin = `Bearer ${createTestAuthToken(app.get(AuthService), other)}`;
    sales = await createMemberBearer(
      base,
      app.get(AuthService),
      tenant,
      'SALES',
    );
    tech = await createMemberBearer(base, app.get(AuthService), tenant, 'TECH');
    accounting = await createSiteMemberBearer(
      base,
      app.get(AuthService),
      tenant,
      'ACCOUNTING',
      fixture.site.id,
    );
    await fixture.enable(true);
  });

  afterAll(async () => teardownTestApp(app, base));

  const created: string[] = [];
  const entity = () => fixture.ownership.legal_entity_id;
  const post = (path: string, body: object, header = admin) =>
    request(app.getHttpServer())
      .post(`${api}${path}`)
      .set('Authorization', header)
      .send(body);
  const confirm = (id: string, invoiceId: string, transactionVersion = 1) =>
    post(`/transactions/${id}/confirm`, { invoiceId, transactionVersion });
  const undo = (id: string, expectedVersion: number, allocationId?: string) =>
    post(`/transactions/${id}/undo`, { expectedVersion, allocationId });
  const exportBatch = (header = admin) =>
    post('/exports', { legal_entity_id: entity() }, header);
  /** Creates a batch for the default legal entity and remembers it for the history test. */
  const exportOk = async () => {
    const response = await exportBatch().expect(200);
    created.push(response.body.id);
    return response;
  };
  const history = (legalEntityId: string, query = '', header = admin) =>
    request(app.getHttpServer())
      .get(`${api}/exports?legal_entity_id=${legalEntityId}${query}`)
      .set('Authorization', header);
  /** A settled bank allocation written directly, so it can sit at any site or legal entity. */
  const seedAllocation = async (
    legalEntityId: string,
    siteId: string,
    ref: string,
  ) => {
    const { tenant_id } = fixture.ownership;
    const invoice = await prisma.invoice.create({
      data: {
        tenant_id,
        legal_entity_id: legalEntityId,
        site_id: siteId,
        customer_id: (
          await prisma.customer.findFirstOrThrow({ where: { tenant_id } })
        ).id,
        invoice_number: ref,
        status: 'PAID',
        date: new Date(),
        due_date: new Date(),
        total_gross: 50,
        total_net: 40,
        total_tax: 10,
      },
    });
    const statement = await prisma.bankStatementImport.create({
      data: {
        tenant_id,
        legal_entity_id: legalEntityId,
        receiving_iban: fixture.receivingIban,
        file_name: 'seed.xml',
        file_sha256: ref,
      },
    });
    const transfer = await prisma.bankTransaction.create({
      data: {
        tenant_id,
        legal_entity_id: legalEntityId,
        import_id: statement.id,
        receiving_iban: fixture.receivingIban,
        booking_date: new Date(),
        amount: 50,
        currency: 'EUR',
        is_credit: true,
        bank_ref: ref,
        status: 'MATCHED',
      },
    });
    await prisma.payment.create({
      data: {
        tenant_id,
        legal_entity_id: legalEntityId,
        site_id: siteId,
        invoice_id: invoice.id,
        bank_transaction_id: transfer.id,
        status: 'SETTLED',
        method: 'BANK_TRANSFER',
        currency: 'EUR',
        amount: 50,
        idempotency_key: `seed:${ref}`,
        request_hash: ref,
        bank_confirm_version: 2,
      },
    });
  };
  const download = (id: string, header = admin) =>
    request(app.getHttpServer())
      .get(`${api}/exports/${id}/download`)
      .set('Authorization', header)
      .buffer(true)
      .parse((res, done) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => done(null, Buffer.concat(chunks)));
      });
  const rows = (csv: Buffer) =>
    csv
      .toString('utf8')
      .replace(String.fromCharCode(0xfeff), '')
      .trim()
      .split('\r\n')
      .slice(1)
      .map((line) => line.split(';'));

  /** A transfer recorded by hand on the invoice (AUT-2640), no statement line. */
  const recordTransfer = async (invoiceId: string, amount: string) => {
    await request(app.getHttpServer())
      .post(`/api/invoices/${invoiceId}/transfer-payments`)
      .set('Authorization', admin)
      .send({
        idempotencyKey: randomUUID(),
        bookingDate: viennaToday(),
        amount,
        reference: 'Kunde überwiesen',
      })
      .expect((res) => expect(res.status).toBeLessThan(300));
    return prisma.payment.findFirstOrThrow({
      where: { ...fixture.ownership, invoice_id: invoiceId },
    });
  };
  const reverseTransfer = (invoiceId: string, paymentId: string) =>
    request(app.getHttpServer())
      .post(`/api/invoices/${invoiceId}/transfer-payments/${paymentId}/reverse`)
      .set('Authorization', admin)
      .send({ reason: 'Falsche Rechnung' })
      .expect((res) => expect(res.status).toBeLessThan(300));
  const linkPayment = (id: string, paymentId: string) =>
    post(`/transactions/${id}/link-payment`, {
      expectedVersion: 1,
      paymentId,
    });
  const exportRows = async () => {
    const batch = await exportOk();
    const file = await download(batch.body.id).expect(200);
    return { batch: batch.body, lines: rows(file.body as Buffer) };
  };

  it('exports a new allocation once and serves the identical file again', async () => {
    const invoice = await fixture.invoice('RE-EXP-1', 80);
    const transfer = await fixture.transfer('RE-EXP-1', 120);
    const confirmed = await confirm(transfer.id, invoice.id).expect(200);
    const allocationId = confirmed.body.allocations[0].id;

    const created = await exportOk();
    expect(created.body).toMatchObject({
      allocation_count: 1,
      reversal_count: 0,
    });
    const file = await download(created.body.id).expect(200);
    expect(file.headers['content-type']).toContain('text/csv');
    const [line] = rows(file.body as Buffer);
    expect(line.slice(0, 5)).toEqual([
      'Zuordnung',
      'RE-EXP-1',
      'Max Muster',
      '80,00',
      'EUR',
    ]);
    expect(line[5]).toBe('RE-EXP-1');
    expect(line[6]).toBe(transfer.bank_ref);
    expect(line[7]).toBe('40,00');
    expect(line[8]).toMatch(/^\d{2}\.\d{2}\.\d{4} \d{2}:\d{2}$/);
    const [year, month, day] = transfer.booking_date
      .toISOString()
      .slice(0, 10)
      .split('-');
    expect(line[9]).toBe(`${day}.${month}.${year}`);
    expect(line.slice(10, 14)).toEqual([created.body.id, allocationId, '', '']);
    expect(created.body.file_name).toMatch(
      /^Bankabgleich_.+_\d{4}-\d{2}_\d{4}\.csv$/,
    );

    const again = await download(created.body.id).expect(200);
    expect((again.body as Buffer).equals(file.body as Buffer)).toBe(true);

    const nothing = await exportBatch().expect(409);
    expect(nothing.body.code).toBe('BANK_EXPORT_NOTHING_NEW');
  });

  it('exports only the reversal of an exported allocation in the next batch', async () => {
    const invoice = await fixture.invoice('RE-EXP-2');
    const transfer = await fixture.transfer('RE-EXP-2');
    const confirmed = await confirm(transfer.id, invoice.id).expect(200);
    const allocationId = confirmed.body.allocations[0].id;
    const first = await exportOk();
    await undo(transfer.id, 2, allocationId).expect(200);

    const second = await exportOk();
    expect(second.body).toMatchObject({
      allocation_count: 0,
      reversal_count: 1,
      sequence: first.body.sequence + 1,
    });
    const file = await download(second.body.id).expect(200);
    const lines = rows(file.body as Buffer);
    expect(lines).toHaveLength(1);
    expect(lines[0][0]).toBe('Storno');
    expect(lines[0][3]).toBe('-120,00');
    expect(lines[0].slice(11, 14)).toEqual([
      `${allocationId}:R`,
      allocationId,
      first.body.id,
    ]);
    await exportBatch().expect(409);
  });

  it('omits an allocation that was undone before its first export', async () => {
    const invoice = await fixture.invoice('RE-EXP-3');
    const transfer = await fixture.transfer('RE-EXP-3');
    const confirmed = await confirm(transfer.id, invoice.id).expect(200);
    await undo(transfer.id, 2, confirmed.body.allocations[0].id).expect(200);
    const kept = await fixture.invoice('RE-EXP-4');
    const other = await fixture.transfer('RE-EXP-4');
    await confirm(other.id, kept.id).expect(200);

    const batch = await exportOk();
    const file = await download(batch.body.id).expect(200);
    const lines = rows(file.body as Buffer);
    expect(lines).toHaveLength(1);
    expect(lines[0][1]).toBe('RE-EXP-4');
  });

  it('exports a manual transfer once as "Manuell" and its reversal with a minus, so the files add up (AUT-2930)', async () => {
    const invoice = await fixture.invoice('RE-MAN-1', 400);
    const payment = await recordTransfer(invoice.id, '400.00');

    const first = await exportRows();
    expect(first.batch).toMatchObject({
      allocation_count: 1,
      reversal_count: 0,
    });
    const [line] = first.lines;
    expect(line.slice(0, 8)).toEqual([
      'Manuell',
      'RE-MAN-1',
      'Max Muster',
      '400,00',
      'EUR',
      'Kunde überwiesen',
      '',
      '',
    ]);
    expect(line[9]).toBe(viennaToday().split('-').reverse().join('.'));
    expect(line[11]).toBe(payment.id);
    await exportBatch().expect(409);

    await reverseTransfer(invoice.id, payment.id);
    const second = await exportRows();
    expect(second.batch).toMatchObject({
      allocation_count: 0,
      reversal_count: 1,
    });
    expect(second.lines.map((row) => [row[0], row[3], row[12]])).toEqual([
      ['Storno', '-400,00', payment.id],
    ]);
    expect(second.lines[0][13]).toBe(first.batch.id);
    const sum = [...first.lines, ...second.lines].reduce(
      (total, row) => total + Number(row[3].replace(',', '.')),
      0,
    );
    expect(sum).toBe(0);
    await exportBatch().expect(409);
  });

  it('omits a manual transfer that was reversed before its first export (AUT-2930)', async () => {
    const invoice = await fixture.invoice('RE-MAN-2', 50);
    const payment = await recordTransfer(invoice.id, '50.00');
    await reverseTransfer(invoice.id, payment.id);
    await exportBatch().expect(409);
  });

  it('keeps a transfer exported as "Manuell" once through link and unlink (AUT-2930)', async () => {
    const invoice = await fixture.invoice('RE-MAN-3');
    const payment = await recordTransfer(invoice.id, '120.00');
    await exportRows();
    const transfer = await fixture.transfer('RE-MAN-3');

    const linked = await linkPayment(transfer.id, payment.id).expect(200);
    await exportBatch().expect(409);
    await undo(transfer.id, linked.body.version).expect(200);
    await exportBatch().expect(409);
  });

  it('keeps an exported statement link: a linked manual transfer exported as "Zuordnung" stays (AUT-2930)', async () => {
    const invoice = await fixture.invoice('RE-MAN-4');
    const payment = await recordTransfer(invoice.id, '120.00');
    const transfer = await fixture.transfer('RE-MAN-4');
    const linked = await linkPayment(transfer.id, payment.id).expect(200);
    const exported = await exportRows();
    expect(exported.lines.map((row) => [row[0], row[6]])).toEqual([
      ['Zuordnung', transfer.bank_ref],
    ]);
    const refused = await undo(transfer.id, linked.body.version).expect(409);
    expect(refused.body.code).toBe('BANK_UNLINK_EXPORTED');
  });

  it('includes allocations of every site of the legal entity, whoever exports', async () => {
    const { tenant_id, legal_entity_id } = fixture.ownership;
    const otherSite = await prisma.site.create({
      data: { tenant_id, legal_entity_id, name: 'Second site', code: 'SITE2' },
    });
    await seedAllocation(legal_entity_id, otherSite.id, 'RE-EXP-SITE2');
    const batch = await exportOk();
    const file = await download(batch.body.id).expect(200);
    expect(rows(file.body as Buffer).map((line) => line[6])).toEqual([
      'RE-EXP-SITE2',
    ]);
  });

  it('keeps legal entities apart in export, history and download', async () => {
    const { tenant_id } = fixture.ownership;
    const entityB = await prisma.legalEntity.create({
      data: { tenant_id, name: 'Synthetic Entity B', country_iso: 'AT' },
    });
    const siteB = await prisma.site.create({
      data: {
        tenant_id,
        legal_entity_id: entityB.id,
        name: 'Site B',
        code: 'SITEB',
      },
    });
    await post('/exports', { legal_entity_id: entityB.id }).expect(404);
    const member = await prisma.tenantMember.findFirstOrThrow({
      where: { tenant_id, role: 'ADMIN', is_active: true },
    });
    await prisma.siteMembership.create({
      data: { tenant_id, user_id: member.user_id, site_id: siteB.id },
    });
    await seedAllocation(entityB.id, siteB.id, 'RE-EXP-ENTITY-B');
    await prisma.payment.create({
      data: {
        tenant_id,
        legal_entity_id: entityB.id,
        site_id: siteB.id,
        invoice_id: (
          await prisma.invoice.findFirstOrThrow({
            where: { tenant_id, invoice_number: 'RE-EXP-ENTITY-B' },
          })
        ).id,
        status: 'SETTLED',
        method: 'BANK_TRANSFER',
        currency: 'EUR',
        amount: 10,
        transfer_date: new Date(),
        idempotency_key: 'seed:manual-entity-b',
        request_hash: 'manual-entity-b',
      },
    });
    const invoice = await fixture.invoice('RE-EXP-ENTITY-A');
    const transfer = await fixture.transfer('RE-EXP-ENTITY-A');
    await confirm(transfer.id, invoice.id).expect(200);

    const a = await exportOk();
    const fileA = await download(a.body.id).expect(200);
    expect(rows(fileA.body as Buffer).map((line) => line[1])).toEqual([
      'RE-EXP-ENTITY-A',
    ]);

    const b = await post('/exports', { legal_entity_id: entityB.id }).expect(
      200,
    );
    expect(b.body).toMatchObject({ sequence: 1, allocation_count: 2 });
    const fileB = await download(b.body.id).expect(200);
    expect(rows(fileB.body as Buffer).map((line) => line[0])).toEqual([
      'Zuordnung',
      'Manuell',
    ]);

    const listB = await history(entityB.id).expect(200);
    expect(listB.body.data.map((row: { id: string }) => row.id)).toEqual([
      b.body.id,
    ]);
    const listA = await history(entity()).expect(200);
    expect(listA.body.data.map((row: { id: string }) => row.id)).not.toContain(
      b.body.id,
    );
  });

  it('lists the export history with a cursor and keeps tenants and roles apart', async () => {
    const newestFirst = [...created].reverse();
    const first = await history(entity(), '&limit=2').expect(200);
    expect(first.body.data.map((row: { id: string }) => row.id)).toEqual(
      newestFirst.slice(0, 2),
    );
    expect(first.body.meta.nextCursor).not.toBeNull();
    const rest: string[] = [];
    let cursor: string | null = first.body.meta.nextCursor;
    while (cursor) {
      const page = await history(entity(), `&limit=2&cursor=${cursor}`).expect(
        200,
      );
      rest.push(...page.body.data.map((row: { id: string }) => row.id));
      cursor = page.body.meta.nextCursor;
    }
    expect(rest).toEqual(newestFirst.slice(2));

    await history(entity(), '', sales).expect(403);
    // The other tenant has bank reconciliation switched off, so its routes do not exist.
    await history(entity(), '', otherTenantAdmin).expect(404);

    const id = newestFirst[0];
    await download(id, otherTenantAdmin).expect(404);
    await download(id, sales).expect(403);
    await exportBatch(sales).expect(403);
    await exportBatch(otherTenantAdmin).expect(404);
  });

  it('lets accounting export, list and download, and keeps sales and tech out (AUT-2909)', async () => {
    // Its own allocation: without one there is nothing new to export (409).
    const invoice = await fixture.invoice('RE-ACC-1');
    const transfer = await fixture.transfer('RE-ACC-1');
    await confirm(transfer.id, invoice.id).expect(200);

    const batch = await exportBatch(accounting).expect(200);
    created.push(batch.body.id);
    const listed = await history(entity(), '', accounting).expect(200);
    expect(listed.body.data.map((row: { id: string }) => row.id)).toContain(
      batch.body.id,
    );
    await download(batch.body.id, accounting).expect(200);
    for (const denied of [sales, tech]) {
      await exportBatch(denied).expect(403);
      await history(entity(), '', denied).expect(403);
      await download(batch.body.id, denied).expect(403);
    }
  });

  describe('follow-up', () => {
    const followUp = () =>
      request(app.getHttpServer())
        .get(`${api}/transactions?followUp=true&limit=100`)
        .set('Authorization', admin)
        .expect(200);

    it('lists a transfer with a remainder and clears it with a required note and audit entry', async () => {
      const invoice = await fixture.invoice('RE-FU-1', 80);
      const transfer = await fixture.transfer('RE-FU-1', 127.4);
      await confirm(transfer.id, invoice.id).expect(200);
      const before = await followUp();
      expect(before.body.data.map((row: { id: string }) => row.id)).toContain(
        transfer.id,
      );

      await post(`/transactions/${transfer.id}/accounting-handled`, {
        note: '   ',
      }).expect(400);
      await post(`/transactions/${transfer.id}/accounting-handled`, {
        note: 'Rest als Anzahlung verbucht',
      }).expect(200);

      const after = await followUp();
      expect(
        after.body.data.map((row: { id: string }) => row.id),
      ).not.toContain(transfer.id);
      const audit = await prisma.auditLog.findFirstOrThrow({
        where: {
          tenant_id: fixture.ownership.tenant_id,
          entity_type: 'BankTransaction',
          entity_id: transfer.id,
          after: {
            path: ['event'],
            equals: 'bank_reconciliation.follow_up_handled',
          },
        },
      });
      expect(audit.after).toMatchObject({
        note: 'Rest als Anzahlung verbucht',
      });
      const again = await post(
        `/transactions/${transfer.id}/accounting-handled`,
        {
          note: 'nochmal',
        },
      ).expect(409);
      expect(again.body.code).toBe('BANK_FOLLOW_UP_NOT_OPEN');
    });

    it('lets accounting clear a follow-up', async () => {
      const invoice = await fixture.invoice('RE-FU-3', 80);
      const transfer = await fixture.transfer('RE-FU-3', 120);
      await confirm(transfer.id, invoice.id).expect(200);
      await post(
        `/transactions/${transfer.id}/accounting-handled`,
        { note: 'Buchhaltung erledigt' },
        accounting,
      ).expect(200);
    });

    it('rejects sales, tech and other tenants', async () => {
      const invoice = await fixture.invoice('RE-FU-2', 80);
      const transfer = await fixture.transfer('RE-FU-2', 120);
      await confirm(transfer.id, invoice.id).expect(200);
      const path = `/transactions/${transfer.id}/accounting-handled`;
      await post(path, { note: 'x' }, sales).expect(403);
      await post(path, { note: 'x' }, tech).expect(403);
      await post(path, { note: 'x' }, otherTenantAdmin).expect(404);
    });
  });
});
