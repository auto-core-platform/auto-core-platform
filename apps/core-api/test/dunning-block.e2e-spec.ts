import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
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

type Fixture = Awaited<ReturnType<typeof bankFixture>>;

describe('Dunning block (e2e)', () => {
  // 30 days ahead of the same clock the records are created with.
  const blockUntil = new Date(Date.now() + 30 * 86_400_000)
    .toISOString()
    .slice(0, 10);
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let fixture: Fixture;
  let tenantId: string;
  let admin: string;
  let sales: string;
  let accounting: string;
  let otherAdmin: string;
  let otherPrisma: PrismaService;

  const setDunning = (client: PrismaService, id: string, enabled: boolean) =>
    client.financeSettings.upsert({
      where: { tenant_id: id },
      update: { dunning_enabled: enabled },
      create: {
        tenant_id: id,
        workshop_order_prefix: 'WO-',
        dunning_enabled: enabled,
      },
    });

  beforeAll(async () => {
    app = await Test.createTestingModule({ imports: [AppModule] })
      .compile()
      .then((moduleRef) => {
        const nest = moduleRef.createNestApplication();
        nest.setGlobalPrefix('api');
        nest.useGlobalPipes(createGlobalValidationPipe());
        return nest;
      });
    await app.init();
    base = app.get(PrismaService);
    const tenant = await createTestTenant(base, 'dunning-block');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(base, tenantId);
    fixture = await bankFixture(prisma, tenantId);
    admin = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;
    sales = await createMemberBearer(
      base,
      app.get(AuthService),
      tenant,
      'SALES',
    );
    const other = await createTestTenant(base, 'dunning-block-other');
    otherPrisma = createTenantAwarePrisma(base, other.tenantId);
    otherAdmin = `Bearer ${createTestAuthToken(app.get(AuthService), other)}`;
    accounting = await createMemberBearer(
      base,
      app.get(AuthService),
      tenant,
      'ACCOUNTING',
    );
    await setDunning(prisma, tenantId, true);
    await setDunning(otherPrisma, other.tenantId, true);
  });

  afterAll(async () => teardownTestApp(app, base));

  const customerBlock = (id: string, header = admin) =>
    request(app.getHttpServer())
      .put(`/api/dunning/customers/${id}/block`)
      .set('Authorization', header);
  const customerClear = (id: string, header = admin) =>
    request(app.getHttpServer())
      .delete(`/api/dunning/customers/${id}/block`)
      .set('Authorization', header);
  const invoiceBlock = (id: string, header = admin) =>
    request(app.getHttpServer())
      .put(`/api/dunning/invoices/${id}/block`)
      .set('Authorization', header);
  const invoiceClear = (id: string, header = admin) =>
    request(app.getHttpServer())
      .delete(`/api/dunning/invoices/${id}/block`)
      .set('Authorization', header);

  const audits = (entityType: string, entityId: string) =>
    prisma.auditLog.findMany({
      where: {
        tenant_id: tenantId,
        entity_type: entityType,
        entity_id: entityId,
      },
      orderBy: { occurred_at: 'asc' },
    });

  const customerId = async () =>
    (await prisma.customer.findFirstOrThrow({ where: { tenant_id: tenantId } }))
      .id;

  it('rejects a block without reason with 422 and changes nothing', async () => {
    const invoice = await fixture.invoice('DUN-NO-REASON');
    await invoiceBlock(invoice.id).send({}).expect(422);
    await invoiceBlock(invoice.id).send({ reason: null }).expect(422);
    await customerBlock(await customerId())
      .send({ blockUntil })
      .expect(422);
    expect(
      await prisma.invoiceDunningState.count({
        where: { invoice_id: invoice.id },
      }),
    ).toBe(0);
    expect(
      await prisma.customerDunningBlock.count({
        where: { tenant_id: tenantId },
      }),
    ).toBe(0);
  });

  it('audits setting and clearing an invoice block with before/after', async () => {
    const invoice = await fixture.invoice('DUN-AUDIT-INV');
    const set = await invoiceBlock(invoice.id)
      .send({ reason: 'COMPLAINT', blockUntil })
      .expect(200);
    expect(set.body).toEqual({
      blocked: true,
      reason: 'COMPLAINT',
      blockUntil,
    });
    const state = await prisma.invoiceDunningState.findFirstOrThrow({
      where: { invoice_id: invoice.id },
    });
    await invoiceClear(invoice.id).expect(200);
    const rows = await audits('InvoiceDunningState', state.id);
    expect(rows.map((r) => r.action)).toEqual(['CREATE', 'UPDATE']);
    expect(rows.every((r) => r.source === 'finance.dunning.block.update')).toBe(
      true,
    );
    expect(rows[0]).toMatchObject({
      before: { invoiceId: invoice.id, blocked: false, reason: null },
      after: { blocked: true, reason: 'COMPLAINT', blockUntil },
    });
    expect(rows[1]).toMatchObject({
      before: { blocked: true, reason: 'COMPLAINT' },
      after: { blocked: false, reason: null, blockUntil: null },
    });
  });

  it('deletes a customer that has a dunning block, also with the flag off', async () => {
    const mk = () =>
      prisma.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: 'Block',
          last_name: 'Delete',
        },
      });
    const del = (id: string) =>
      request(app.getHttpServer())
        .delete(`/api/customers/${id}`)
        .set('Authorization', admin);
    const blocks = (id: string) =>
      prisma.customerDunningBlock.count({ where: { customer_id: id } });

    const first = await mk();
    await customerBlock(first.id).send({ reason: 'OTHER' }).expect(200);
    await del(first.id).expect(200);
    expect(await blocks(first.id)).toBe(0);
    expect(await prisma.customer.count({ where: { id: first.id } })).toBe(0);

    const second = await mk();
    await customerBlock(second.id).send({ reason: 'OTHER' }).expect(200);
    await setDunning(prisma, tenantId, false);
    try {
      await del(second.id).expect(200);
    } finally {
      await setDunning(prisma, tenantId, true);
    }
    expect(await blocks(second.id)).toBe(0);
    expect(await prisma.customer.count({ where: { id: second.id } })).toBe(0);
  });

  it('keeps a blocked customer with invoices undeletable', async () => {
    const invoice = await fixture.invoice('DUN-DEL-INV');
    const id = invoice.customer_id;
    await customerBlock(id).send({ reason: 'OTHER' }).expect(200);
    try {
      const res = await request(app.getHttpServer())
        .delete(`/api/customers/${id}`)
        .set('Authorization', admin)
        .expect(400);
      expect(res.body).toMatchObject({
        code: 'CUSTOMER_HAS_ACTIVE_REFERENCES',
      });
      expect(String(res.body.message)).toMatch(
        /Block the customer .*or use GDPR erasure/,
      );
      expect(String(res.body.message)).not.toMatch(/archive|deactivate/i);
      expect(await prisma.customer.count({ where: { id } })).toBe(1);
      expect(
        await prisma.customerDunningBlock.count({ where: { customer_id: id } }),
      ).toBe(1);
    } finally {
      await customerClear(id).expect(200);
    }
  });

  it('audits setting and clearing a customer block with before/after', async () => {
    const id = await customerId();
    await customerBlock(id)
      .send({ reason: 'INSTALMENT_AGREEMENT' })
      .expect(200);
    await customerBlock(id).send({ reason: 'OTHER' }).expect(200);
    const row = await prisma.customerDunningBlock.findFirstOrThrow({
      where: { customer_id: id },
    });
    const cleared = await customerClear(id).expect(200);
    expect(cleared.body).toEqual({
      blocked: false,
      reason: null,
      blockUntil: null,
    });
    const rows = await audits('CustomerDunningBlock', row.id);
    expect(rows.map((r) => r.action)).toEqual(['CREATE', 'UPDATE', 'DELETE']);
    expect(rows[1]).toMatchObject({
      before: { customerId: id, reason: 'INSTALMENT_AGREEMENT' },
      after: { blocked: true, reason: 'OTHER' },
    });
    expect(rows[2]).toMatchObject({
      before: { blocked: true, reason: 'OTHER' },
      after: { blocked: false, reason: null },
    });
  });

  it('keeps bank undo working and the invoice row untouched after a block change', async () => {
    await fixture.enable(true);
    await setDunning(prisma, tenantId, true);
    const invoice = await fixture.invoice('DUN-BANK-UNDO');
    const transfer = await fixture.transfer('DUN-BANK-UNDO');
    const bank = `/api/bank-reconciliation/transactions/${transfer.id}`;
    await request(app.getHttpServer())
      .post(`${bank}/confirm`)
      .set('Authorization', admin)
      .send({ invoiceId: invoice.id, transactionVersion: 1 })
      .expect(200);
    const before = await prisma.invoice.findFirstOrThrow({
      where: { id: invoice.id },
    });

    await invoiceBlock(invoice.id).send({ reason: 'COMPLAINT' }).expect(200);
    await invoiceClear(invoice.id).expect(200);
    await invoiceBlock(invoice.id).send({ reason: 'OTHER' }).expect(200);

    const after = await prisma.invoice.findFirstOrThrow({
      where: { id: invoice.id },
    });
    expect(after.updatedAt.getTime()).toBe(before.updatedAt.getTime());
    await request(app.getHttpServer())
      .post(`${bank}/undo`)
      .set('Authorization', admin)
      .send({ expectedVersion: 2 })
      .expect(200);
    expect(
      (await prisma.invoice.findFirstOrThrow({ where: { id: invoice.id } }))
        .status,
    ).toBe('ISSUED');
  });

  it('answers 404 on every dunning endpoint while the flag is off and 200 once on', async () => {
    const invoice = await fixture.invoice('DUN-FLAG');
    const id = await customerId();
    await setDunning(prisma, tenantId, false);
    try {
      await invoiceBlock(invoice.id).send({ reason: 'OTHER' }).expect(404);
      await invoiceClear(invoice.id).expect(404);
      await customerBlock(id).send({ reason: 'OTHER' }).expect(404);
      await customerClear(id).expect(404);
    } finally {
      await setDunning(prisma, tenantId, true);
    }
    await invoiceBlock(invoice.id).send({ reason: 'OTHER' }).expect(200);
    await customerClear(id).expect(200);
  });

  it('answers 404 for a tenant without a finance settings row', async () => {
    const tenant = await createTestTenant(base, 'dunning-no-settings');
    const header = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;
    await request(app.getHttpServer())
      .put('/api/dunning/customers/any/block')
      .set('Authorization', header)
      .send({ reason: 'OTHER' })
      .expect(404);
  });

  it('lets an admin enable the flag via finance settings, audited, and defaults it to off', async () => {
    const tenant = await createTestTenant(base, 'dunning-flag-default');
    const header = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;
    const initial = await request(app.getHttpServer())
      .get('/api/finance/settings')
      .set('Authorization', header)
      .expect(200);
    expect(initial.body.dunning_enabled).toBe(false);
    await request(app.getHttpServer())
      .patch('/api/finance/settings')
      .set('Authorization', header)
      .send({ dunning_enabled: true })
      .expect(200);
    const log = await createTenantAwarePrisma(
      base,
      tenant.tenantId,
    ).auditLog.findFirst({
      where: { tenant_id: tenant.tenantId, entity_type: 'FinanceSettings' },
      orderBy: { occurred_at: 'desc' },
    });
    expect(log?.after).toMatchObject({ dunning_enabled: true });
  });

  it('forbids non-admin roles from changing the flag', async () => {
    await request(app.getHttpServer())
      .patch('/api/finance/settings')
      .set('Authorization', sales)
      .send({ dunning_enabled: false })
      .expect(403);
  });

  it('lets accounting set, read and clear blocks; SALES gets 403 on the reads', async () => {
    const invoice = await fixture.invoice('DUN-ACCOUNTING');
    const id = await customerId();
    const read = (path: string, auth: string) =>
      request(app.getHttpServer())
        .get(`/api/dunning/${path}/block`)
        .set('Authorization', auth);
    await invoiceBlock(invoice.id, accounting)
      .send({ reason: 'COMPLAINT' })
      .expect(200);
    await customerBlock(id, accounting).send({ reason: 'OTHER' }).expect(200);
    for (const path of [`invoices/${invoice.id}`, `customers/${id}`]) {
      const state = await read(path, accounting).expect(200);
      expect(state.body.blocked).toBe(true);
      await read(path, sales).expect(403);
    }
    await invoiceClear(invoice.id, accounting).expect(200);
    await customerClear(id, accounting).expect(200);
  });

  // AUT-2747: role matrix over all four block routes (SALES 403, ADMIN 200).
  it.each(['customer', 'invoice'] as const)(
    'answers SALES 403 and ADMIN 200 on %s block set and clear',
    async (kind) => {
      const id =
        kind === 'customer'
          ? await customerId()
          : (await fixture.invoice(`DUN-ROLE-${kind}`)).id;
      const set = kind === 'customer' ? customerBlock : invoiceBlock;
      const clear = kind === 'customer' ? customerClear : invoiceClear;
      await set(id, sales).send({ reason: 'OTHER' }).expect(403);
      await clear(id, sales).expect(403);
      await set(id).send({ reason: 'OTHER' }).expect(200);
      await clear(id).expect(200);
    },
  );

  it('answers 404 for an invoice and customer of another tenant', async () => {
    const invoice = await fixture.invoice('DUN-TENANT');
    const id = await customerId();
    await invoiceBlock(invoice.id, otherAdmin)
      .send({ reason: 'OTHER' })
      .expect(404);
    await invoiceClear(invoice.id, otherAdmin).expect(404);
    await customerBlock(id, otherAdmin).send({ reason: 'OTHER' }).expect(404);
    await customerClear(id, otherAdmin).expect(404);
    expect(
      await prisma.invoiceDunningState.count({
        where: { invoice_id: invoice.id },
      }),
    ).toBe(0);
    expect(
      await prisma.customerDunningBlock.count({
        where: { customer_id: id },
      }),
    ).toBe(0);
  });

  it('adds no column to the Invoice table in any dunning migration', () => {
    const dir = join(process.cwd(), 'prisma', 'migrations');
    const sql = readdirSync(dir)
      .filter((name) => name.includes('dunning'))
      .map((name) => readFileSync(join(dir, name, 'migration.sql'), 'utf8'))
      .join('\n');
    expect(sql).toContain('invoice_dunning_states');
    expect(sql).not.toMatch(/ALTER TABLE\s+"(invoices|Invoice)"/i);
  });
});
