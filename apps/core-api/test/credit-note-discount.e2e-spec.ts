import { TenantMemberRole } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import {
  setupAccountingInvoiceSuite,
  type AccountingInvoiceSuite,
} from './helpers/accounting-invoice-suite.js';
import { createRoleBearer } from './helpers/role-session.js';
import { resolveTestMainSiteId } from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(120000);

/** AUT-2950: one gross discount on the whole invoice, spread over 20/13/10 % lines. */
describe('Credit note total discount (e2e, AUT-2950)', () => {
  let suite: AccountingInvoiceSuite;
  let salesToken: string;

  beforeAll(async () => {
    suite = await setupAccountingInvoiceSuite('aut2950');
    const profile =
      await suite.tenantPrisma.legalEntityAccountingProfile.findFirstOrThrow({
        where: { tenant_id: suite.tenant.tenantId },
      });
    const rules = profile.mapping_rules as Array<object>;
    await suite.tenantPrisma.legalEntityAccountingProfile.updateMany({
      where: { tenant_id: suite.tenant.tenantId },
      data: {
        mapping_rules: [20, 13, 10].flatMap((rate) =>
          rules.map((rule) => ({
            ...rule,
            taxRate: rate.toFixed(2),
            revenueAccount: String(8400 + rate),
          })),
        ),
      },
    });
    salesToken = await createRoleBearer(
      suite.app,
      suite.prisma,
      suite.tenant,
      await resolveTestMainSiteId(suite.prisma, suite.tenant.tenantId),
      TenantMemberRole.SALES,
    );
  });

  afterAll(async () => {
    await teardownTestApp(suite.app);
  });

  const server = () => request(suite.app.getHttpServer());
  const bearer = (token: string) => ({ Authorization: `Bearer ${token}` });
  const owner = () => bearer(suite.authToken);

  async function createInvoice() {
    const order = await server()
      .post('/api/sales-orders')
      .set(owner())
      .send({
        customer_id: suite.customerId,
        items: (
          [
            [600, 20],
            [400, 13],
            [123.45, 10],
          ] as const
        ).map(([unit_price, tax_rate]) => ({
          description: `Part ${tax_rate}`,
          quantity: 1,
          unit_price,
          tax_rate,
        })),
      })
      .expect(201);
    await suite.tenantPrisma.salesOrder.updateMany({
      where: { id: order.body.id },
      data: { status: 'CONFIRMED' },
    });
    const draft = await server()
      .post(`/api/sales-orders/${order.body.id}/create-invoice`)
      .set(owner())
      .expect(201);
    const invoice = await server()
      .put(`/api/sales/invoices/${draft.body.id}/finalize`)
      .set(owner())
      .expect(200);
    return invoice.body as {
      id: string;
      date: string;
      items: Array<{ id: string; tax_rate: string }>;
    };
  }

  const distribute = (invoiceId: string, token: string, body: object) =>
    server()
      .post(`/api/invoices/${invoiceId}/credit-notes/distribution`)
      .set(bearer(token))
      .send(body);

  async function bookCreditNote(
    invoice: { id: string; date: string },
    lines: object[],
  ) {
    const draft = await server()
      .post(`/api/invoices/${invoice.id}/credit-notes`)
      .set(owner())
      .send({
        date: invoice.date.slice(0, 10),
        reason: 'Kulanz am Tresen',
        mode: 'PARTIAL',
        lines,
      })
      .expect(201);
    await server()
      .post(`/api/credit-notes/${draft.body.id}/finalize`)
      .set(owner())
      .send({
        expectedVersion: draft.body.version,
        idempotencyKey: randomUUID(),
      })
      .expect(201);
    return suite.tenantPrisma.creditNote.findFirstOrThrow({
      where: { id: draft.body.id, tenant_id: suite.tenant.tenantId },
    });
  }

  it('WHEN ACCOUNTING spreads 100.00 gross THEN the booked credit note is exactly 100.00', async () => {
    const invoice = await createInvoice();

    const proposal = await distribute(invoice.id, suite.accountingToken, {
      unit: 'GROSS',
      value: '100.00',
    }).expect(200);

    expect(proposal.body.totalGross).toBe('100.00');
    expect(proposal.body.lines).toHaveLength(3);
    const note = await bookCreditNote(invoice, proposal.body.lines);
    expect(note.total_gross.toFixed(2)).toBe('100.00');
    expect(note.total_net.add(note.total_tax).toFixed(2)).toBe('100.00');
    // The finalized snapshot is what the PDF prints.
    expect(
      Number((note.snapshot as { total_gross: string }).total_gross),
    ).toBe(100);
  });

  it('WHEN one line is returned and 20.00 gross is added THEN one credit note holds both', async () => {
    const invoice = await createInvoice();
    const returned = invoice.items.find(
      (item) => Number(item.tax_rate) === 10,
    )!;
    const quantityLines = [{ originalItemId: returned.id, quantity: '1' }];

    const proposal = await distribute(invoice.id, suite.authToken, {
      unit: 'GROSS',
      value: '20.00',
      quantityLines,
    }).expect(200);

    expect(proposal.body.discountGross).toBe('20.00');
    const note = await bookCreditNote(invoice, [
      ...quantityLines,
      ...proposal.body.lines,
    ]);
    // 123.45 net at 10 % = 135.80, plus the 20.00 discount.
    expect(note.total_gross.toFixed(2)).toBe('155.80');
  });

  it('WHEN SALES asks for a distribution THEN it is refused with 403', async () => {
    const invoice = await createInvoice();

    await distribute(invoice.id, salesToken, {
      unit: 'PERCENT',
      value: '10',
    }).expect(403);
  });

  it('WHEN another tenant asks for this invoice THEN it is not found', async () => {
    const invoice = await createInvoice();
    const other = await setupAccountingInvoiceSuite('aut2950-other');
    try {
      // AUT-3380: the sales order card reads these two for the order's invoice.
      for (const url of [
        `/api/sales/invoices/${invoice.id}`,
        `/api/invoices/${invoice.id}/credit-notes`,
      ]) {
        await request(other.app.getHttpServer())
          .get(url)
          .set(bearer(other.authToken))
          .expect(404);
      }
      await request(other.app.getHttpServer())
        .post(`/api/invoices/${invoice.id}/credit-notes/distribution`)
        .set(bearer(other.authToken))
        .send({ unit: 'PERCENT', value: '10' })
        .expect(404);
    } finally {
      await teardownTestApp(other.app);
    }
  });
});
