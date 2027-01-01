import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  cleanupTestTenantGraph,
  createSiteMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const BILLS = '/api/purchase-invoices';
const DAY = 86_400_000;

describe('Supplier bill marked "do not pay" (AUT-4911 e2e)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let strangerTenantId: string;
  let owner: string;
  let stranger: string;
  let sales: string;
  let accounting: string;
  let tech: string;
  let vendorId: string;
  let siteId: string;
  let counter = 0;

  const isoDay = (offset = 0) =>
    new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);
  const dateOf = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

  beforeAll(async () => {
    app = await createE2eApp();
    base = app.get(PrismaService);
    const auth = app.get(AuthService);
    const tenant = await createTestTenant(base, 'aut4911a');
    const other = await createTestTenant(base, 'aut4911b');
    tenantId = tenant.tenantId;
    strangerTenantId = other.tenantId;
    prisma = createTenantAwarePrisma(base, tenantId);
    owner = `Bearer ${createTestAuthToken(auth, tenant)}`;
    stranger = `Bearer ${createTestAuthToken(auth, other)}`;
    siteId = await resolveTestMainSiteId(base, tenantId);
    const member = (role: 'SALES' | 'ACCOUNTING' | 'TECH') =>
      createSiteMemberBearer(base, auth, tenant, role, siteId);
    sales = await member('SALES');
    accounting = await member('ACCOUNTING');
    tech = await member('TECH');
    vendorId = (
      await prisma.vendor.create({
        data: {
          tenant_id: tenantId,
          name: 'Teile GmbH',
          email: `hold-${Date.now()}@example.com`,
          account_number: '70042',
        },
      })
    ).id;
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(base, tenantId);
    await cleanupTestTenantGraph(base, strangerTenantId);
    await teardownTestApp(app);
  });

  async function bill(total = 1000, extra: Record<string, unknown> = {}) {
    counter += 1;
    const row = await prisma.purchaseInvoice.create({
      data: {
        tenant_id: tenantId,
        vendor_id: vendorId,
        invoice_number: `ER-HOLD-${counter}`,
        vendor_invoice_number: `HOLD-${counter}`,
        status: 'POSTED',
        invoice_date: dateOf(isoDay()),
        due_date: dateOf(isoDay()),
        total_amount: total,
        ...extra,
      },
    });
    return row.id;
  }

  const api = () => request(app.getHttpServer());
  const hold = (id: string, token: string, body: object = {}) =>
    api()
      .put(`${BILLS}/${id}/hold`)
      .set('Authorization', token)
      .send({ reason: 'WRONG_PRICE', ...body });
  const release = (id: string, token: string, body: object = {}) =>
    api()
      .post(`${BILLS}/${id}/hold/release`)
      .set('Authorization', token)
      .send(body);
  const pay = (id: string, body: object) =>
    api()
      .patch(`${BILLS}/${id}/pay`)
      .set('Authorization', accounting)
      .send(body);
  const detail = async (id: string) =>
    (
      await api()
        .get(`${BILLS}/${id}`)
        .set('Authorization', accounting)
        .expect(200)
    ).body;
  const list = async (query: object = {}) =>
    (
      await api()
        .get(BILLS)
        .query({ status: 'POSTED', pageSize: 100, ...query })
        .set('Authorization', accounting)
        .expect(200)
    ).body.data as { id: string; hold: { reason: string } | null }[];
  const summary = async () =>
    (
      await api()
        .get(`${BILLS}/summary`)
        .set('Authorization', accounting)
        .expect(200)
    ).body;
  const expiredTasks = async (token: string, id: string) =>
    (
      await api().get('/api/tasks/mine').set('Authorization', token).expect(200)
    ).body.bill_holds.filter((row: { id: string }) => row.id === id);
  const expiredHold = (id: string) =>
    prisma.purchaseInvoiceHold.create({
      data: {
        tenant_id: tenantId,
        purchase_invoice_id: id,
        reason: 'GOODS_DAMAGED',
        hold_until: dateOf(isoDay(-2)),
      },
    });

  it('lets a parts employee mark a posted bill; accounting sees the reason in the list and removes the mark', async () => {
    const id = await bill();
    await hold(id, sales, { note: 'Preis laut Angebot 80 €' }).expect(204);

    const row = (await list({ hold: 'active' })).find((r) => r.id === id);
    expect(row?.hold).toMatchObject({
      reason: 'WRONG_PRICE',
      held_amount: '1000.00',
      payable_amount: '0.00',
    });

    await release(id, sales).expect(403);
    const changed = await hold(id, sales, {
      reason: 'OTHER',
      note: 'x',
    }).expect(403);
    expect(changed.body.code).toBe('PURCHASE_HOLD_CHANGE_NOT_ALLOWED');

    await release(id, accounting, { note: 'Preis geklärt' }).expect(204);
    expect((await list({ hold: 'active' })).map((r) => r.id)).not.toContain(id);
    const { hold: active, holds } = await detail(id);
    expect(active).toBeNull();
    expect(holds).toEqual([
      expect.objectContaining({
        reason: 'WRONG_PRICE',
        note: 'Preis laut Angebot 80 €',
        release_note: 'Preis geklärt',
        created_by_user: expect.objectContaining({ id: expect.any(String) }),
        released_by_user: expect.objectContaining({ id: expect.any(String) }),
      }),
    ]);
  });

  it('refuses a mechanic and hides the bill from another tenant', async () => {
    const id = await bill();
    await hold(id, tech).expect(403);
    await release(id, tech).expect(403);
    await hold(id, stranger).expect(404);
    await release(id, stranger).expect(404);
    expect((await detail(id)).hold).toBeNull();
  });

  it('holds 200 of 1,000, leaves 800 payable and keeps open amount, sums and export as they are', async () => {
    const id = await bill(1000);
    const legalEntityId = (await prisma.legalEntity.findFirstOrThrow({})).id;
    const exported = async () =>
      (
        await api()
          .get('/api/finance/accounting-export-readiness')
          .query({
            legalEntityId,
            dateFrom: isoDay(),
            dateTo: isoDay(),
            limit: 100,
          })
          .set('Authorization', owner)
          .expect(200)
      ).body.data.find((row: { id: string }) => row.id === id);
    const before = {
      bill: await detail(id),
      sums: await summary(),
      export: await exported(),
    };
    expect(before.export).toBeDefined();

    await hold(id, sales, { amount: 200 }).expect(204);

    const after = { bill: await detail(id), sums: await summary() };
    expect(after.bill.hold).toMatchObject({
      held_amount: '200.00',
      payable_amount: '800.00',
    });
    expect(after.bill).toMatchObject({
      status: before.bill.status,
      open_amount: '1000.00',
      due_date: before.bill.due_date,
    });
    expect(after.sums.open).toEqual(before.sums.open);
    expect(Number(after.sums.held.amount)).toBe(
      Number(before.sums.held.amount) + 200,
    );
    expect(await exported()).toEqual(before.export);

    // The payable rest needs no confirmation, the held part does.
    await pay(id, { amount: 800 }).expect(200);
    const refused = await pay(id, { amount: 200 }).expect(400);
    expect(refused.body.code).toBe('PURCHASE_PAYMENT_BILL_HELD');
  });

  it('records a payment on a held bill after a confirmation with a note', async () => {
    const id = await bill(100);
    await hold(id, sales).expect(204);

    for (const body of [
      { amount: 100 },
      { amount: 100, note: 'Schon überwiesen' },
      { amount: 100, confirmHold: true },
    ]) {
      const refused = await pay(id, body).expect(400);
      expect(refused.body.code).toBe('PURCHASE_PAYMENT_BILL_HELD');
    }

    const paid = await pay(id, {
      amount: 100,
      confirmHold: true,
      note: 'Schon überwiesen',
    }).expect(200);
    expect(paid.body.status).toBe('PAID');
    expect((await detail(id)).payments).toEqual([
      expect.objectContaining({ despite_hold: true, note: 'Schon überwiesen' }),
    ]);
  });

  it('marks a draft, but neither a paid nor a reversed or cancelled bill', async () => {
    const draft = await bill(50, { status: 'DRAFT', invoice_number: null });
    await hold(draft, sales).expect(204);
    expect((await detail(draft)).hold).toMatchObject({ reason: 'WRONG_PRICE' });

    const paid = await bill(50, { status: 'PAID' });
    const cancelled = await bill(50, { status: 'CANCELLED' });
    const reversed = await bill(50);
    const counterEntry = await bill(-50, { reverses_invoice_id: reversed });
    for (const id of [paid, cancelled, reversed, counterEntry]) {
      const refused = await hold(id, accounting).expect(409);
      expect(refused.body.code).toBe('PURCHASE_HOLD_NOT_HOLDABLE');
    }
  });

  it('checks reason, note, amount and end date', async () => {
    const id = await bill(100);
    await hold(id, sales, { reason: 'NONSENSE' }).expect(400);
    for (const [body, code] of [
      [{ reason: 'OTHER' }, 'PURCHASE_HOLD_NOTE_REQUIRED'],
      [{ amount: 100.01 }, 'PURCHASE_HOLD_AMOUNT_INVALID'],
      [{ amount: 0 }, 'PURCHASE_HOLD_AMOUNT_INVALID'],
      [{ until: isoDay(-2) }, 'PURCHASE_HOLD_UNTIL_PAST'],
    ] as const) {
      const refused = await hold(id, sales, body).expect(400);
      expect(refused.body.code).toBe(code);
    }
    const unmarked = await release(id, accounting).expect(409);
    expect(unmarked.body.code).toBe('PURCHASE_HOLD_NOT_HELD');
  });

  it('ends after the last day: the bill is payable again and is one task of accounting until someone decides', async () => {
    const id = await bill(300);
    await expiredHold(id);

    expect(await detail(id)).toMatchObject({ hold: null, hold_expired: true });
    expect((await list({ hold: 'active' })).map((r) => r.id)).not.toContain(id);
    expect(await expiredTasks(accounting, id)).toEqual([
      expect.objectContaining({
        vendor_name: 'Teile GmbH',
        open_amount: '300.00',
        held_until: isoDay(-2),
      }),
    ]);
    expect(await expiredTasks(sales, id)).toEqual([]);

    // Anyone who may mark a bill may hold it again; the task is then done.
    await hold(id, sales, { until: isoDay(3) }).expect(204);
    expect(await expiredTasks(accounting, id)).toEqual([]);
  });

  it('holds a collective bill over two orders as one bill', async () => {
    const id = await bill(200);
    const part = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `HOLD-${Date.now()}`,
        name: 'Filter',
        cost_price: 50,
        retail_price: 80,
      },
    });
    for (const number of ['PO-HOLD-1', 'PO-HOLD-2']) {
      const order = await prisma.purchaseOrder.create({
        data: {
          tenant_id: tenantId,
          vendor_id: vendorId,
          site_id: siteId,
          order_number: number,
          status: 'COMPLETED',
          items: {
            create: {
              tenant_id: tenantId,
              catalog_item_id: part.id,
              quantity: 1,
              quantity_received: 1,
              quantity_invoiced: 1,
              unit_cost: 50,
            },
          },
        },
        include: { items: true },
      });
      await prisma.purchaseInvoiceLine.create({
        data: {
          tenant_id: tenantId,
          purchase_invoice_id: id,
          purchase_order_item_id: order.items[0].id,
          description: 'Filter',
          quantity: 1,
          unit_price: 50,
          tax_rate: 20,
          line_total: 60,
        },
      });
    }

    await hold(id, sales, { reason: 'WRONG_QUANTITY' }).expect(204);

    const held = await detail(id);
    expect(held.lines).toHaveLength(2);
    expect(held.hold).toMatchObject({
      held_amount: '200.00',
      payable_amount: '0.00',
    });
    expect(
      (await list({ hold: 'active' })).filter((row) => row.id === id),
    ).toHaveLength(1);
  });

  it('drops the task when the bill is paid, without asking for a note', async () => {
    const id = await bill(300);
    await expiredHold(id);
    await pay(id, { amount: 300 }).expect(200);
    expect(await expiredTasks(accounting, id)).toEqual([]);
  });

  it('offers to remove the mark once the supplier credit for the bill arrived', async () => {
    const id = await bill(300);
    await hold(id, sales, { reason: 'CREDIT_NOTE_EXPECTED' }).expect(204);
    expect((await detail(id)).hold_credit_received).toBe(false);

    await prisma.vendorCreditNote.create({
      data: {
        tenant_id: tenantId,
        vendor_id: vendorId,
        purchase_invoice_id: id,
        legal_entity_id: (await prisma.legalEntity.findFirstOrThrow({})).id,
        credit_number: 'GS-HOLD-1',
        credit_number_normalized: 'gs-hold-1',
        credit_date: dateOf(isoDay()),
        total_amount: 50,
        remaining_amount: 50,
        tax_rate: 20,
        document_storage_bucket: 'b',
        document_storage_key: 'k',
        document_sha256: 's',
        document_filename: 'gs.pdf',
        document_content_type: 'application/pdf',
        document_size_bytes: 1,
      },
    });
    expect((await detail(id)).hold_credit_received).toBe(true);
  });
});
