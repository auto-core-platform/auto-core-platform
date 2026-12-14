import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import { AppModule } from '../src/app.module.js';
import { AuthService } from '../src/auth/auth.service.js';
import { createGlobalValidationPipe } from '../src/common/index.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { bankFixture } from './support/bank-reconciliation-fixture.js';
import {
  createMemberBearer,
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
    await fixture.enable(true);
  });

  afterAll(async () => teardownTestApp(app, base));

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

  it('exports a new allocation once and serves the identical file again', async () => {
    const invoice = await fixture.invoice('RE-EXP-1', 80);
    const transfer = await fixture.transfer('RE-EXP-1', 120);
    const confirmed = await confirm(transfer.id, invoice.id).expect(200);
    const allocationId = confirmed.body.allocations[0].id;

    const created = await exportBatch().expect(200);
    expect(created.body).toMatchObject({
      allocation_count: 1,
      reversal_count: 0,
    });
    const file = await download(created.body.id).expect(200);
    expect(file.headers['content-type']).toContain('text/csv');
    const [line] = rows(file.body as Buffer);
    expect(line.slice(0, 3)).toEqual([
      created.body.id,
      'ALLOCATION',
      allocationId,
    ]);
    expect(line.slice(5, 10)).toEqual([
      transfer.bank_ref,
      'RE-EXP-1',
      '80.00',
      'EUR',
      '40.00',
    ]);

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
    const first = await exportBatch().expect(200);
    await undo(transfer.id, 2, allocationId).expect(200);

    const second = await exportBatch().expect(200);
    expect(second.body).toMatchObject({
      allocation_count: 0,
      reversal_count: 1,
      sequence: first.body.sequence + 1,
    });
    const file = await download(second.body.id).expect(200);
    const lines = rows(file.body as Buffer);
    expect(lines).toHaveLength(1);
    expect(lines[0].slice(1, 5)).toEqual([
      'REVERSAL',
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

    const batch = await exportBatch().expect(200);
    const file = await download(batch.body.id).expect(200);
    const lines = rows(file.body as Buffer);
    expect(lines).toHaveLength(1);
    expect(lines[0][6]).toBe('RE-EXP-4');
  });

  it('lists the export history and keeps tenants and roles apart', async () => {
    const history = await request(app.getHttpServer())
      .get(`${api}/exports?legal_entity_id=${entity()}`)
      .set('Authorization', admin)
      .expect(200);
    expect(
      history.body.data.map((b: { sequence: number }) => b.sequence),
    ).toEqual([4, 3, 2, 1]);

    const id = history.body.data[0].id;
    await download(id, otherTenantAdmin).expect(404);
    await download(id, sales).expect(403);
    await exportBatch(sales).expect(403);
    await exportBatch(otherTenantAdmin).expect(404);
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

    it('rejects non-admin members and other tenants', async () => {
      const invoice = await fixture.invoice('RE-FU-2', 80);
      const transfer = await fixture.transfer('RE-FU-2', 120);
      await confirm(transfer.id, invoice.id).expect(200);
      const path = `/transactions/${transfer.id}/accounting-handled`;
      await post(path, { note: 'x' }, sales).expect(403);
      await post(path, { note: 'x' }, otherTenantAdmin).expect(404);
    });
  });
});
