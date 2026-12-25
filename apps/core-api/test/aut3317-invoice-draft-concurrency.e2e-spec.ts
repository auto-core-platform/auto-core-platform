import request from 'supertest';
import {
  createSalesInvoiceSuite,
  disposeSalesInvoiceSuite,
  type SalesInvoiceSuite,
} from './helpers/sales-invoice-suite.js';
import { waitForBlockedLock } from './helpers/pg-lock-wait.js';

/**
 * AUT-3317: saving and issuing a sales invoice draft at the same time runs in one order, never a mix.
 * A second connection holds the invoice row, so the requests queue behind it in a known order.
 */
describe('Sales invoice draft save vs. issue (AUT-3317, e2e)', () => {
  let suite: SalesInvoiceSuite;

  beforeAll(async () => {
    suite = await createSalesInvoiceSuite();
  });

  afterAll(async () => {
    await suite.prisma.creditNoteItem.deleteMany();
    await suite.prisma.creditNote.deleteMany();
    await disposeSalesInvoiceSuite(suite);
  });

  const call = (method: 'post' | 'put' | 'patch' | 'get', url: string) =>
    request(suite.app.getHttpServer())
      [method](`/api${url}`)
      .set('Authorization', `Bearer ${suite.authToken}`);

  async function createDraft(): Promise<string> {
    const order = await call('post', '/sales-orders')
      .send({
        customer_id: suite.customerId,
        items: [
          {
            catalog_item_id: suite.catalogItemId,
            description: 'Original line',
            quantity: 1,
            unit_price: 100,
            tax_rate: 20,
          },
        ],
      })
      .expect(201);
    await suite.prisma.salesOrder.updateMany({
      where: { id: order.body.id },
      data: { status: 'CONFIRMED' },
    });
    const draft = await call(
      'post',
      `/sales-orders/${order.body.id}/create-invoice`,
    ).expect(201);
    return draft.body.id as string;
  }

  const save = (id: string) =>
    call('patch', `/sales/invoices/${id}`)
      .send({
        customerId: suite.customerId,
        items: [777, 1].map((unitPrice) => ({
          description: `Replaced line ${unitPrice}`,
          quantity: 1,
          unitPrice,
          taxRate: 20,
        })),
      })
      .then((res) => res);

  // AUT-4437: the saved draft removes the ordered line, so issuing it confirms that the line is dropped.
  const issue = (id: string) =>
    call('put', `/sales/invoices/${id}/finalize`)
      .send({ dropUnbilledQuantity: true })
      .then((res) => res);

  /** Holds the invoice row while the requests are sent one after the other, then releases it. */
  async function queued(
    id: string,
    first: () => ReturnType<typeof save>,
    second: () => ReturnType<typeof save>,
  ) {
    const pending: Array<ReturnType<typeof save>> = [];
    await suite.basePrisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM invoices WHERE id = ${id} FOR UPDATE`;
        for (const send of [first, second]) {
          pending.push(send());
          await waitForBlockedLock(suite.basePrisma, pending.length);
        }
      },
      { timeout: 20_000 },
    );
    return Promise.all(pending);
  }

  /** Header totals, stored lines and snapshot of an issued invoice describe the same document. */
  async function expectConsistent(id: string, netTotal: number) {
    const invoice = await suite.prisma.invoice.findFirstOrThrow({
      where: { id },
      include: { items: true },
    });
    const snapshot = invoice.snapshot as unknown as {
      total_net: string;
      total_gross: string;
      items: Array<{ id: string }>;
    };
    const lineNet = invoice.items.reduce(
      (sum, item) => sum + Number(item.quantity) * Number(item.unit_price),
      0,
    );
    expect(invoice.status).toBe('FINALIZED');
    expect(lineNet).toBe(netTotal);
    expect(Number(invoice.total_net)).toBe(netTotal);
    expect(Number(snapshot.total_net)).toBe(netTotal);
    expect(Number(snapshot.total_gross)).toBe(Number(invoice.total_gross));
    expect(snapshot.items.map((item) => item.id).sort()).toEqual(
      invoice.items.map((item) => item.id).sort(),
    );
  }

  /** The full credit note that failed with 422 on a mixed invoice; dated like the invoice it corrects. */
  async function fullCredit(id: string) {
    const { date } = await suite.prisma.invoice.findFirstOrThrow({
      where: { id },
      select: { date: true },
    });
    await call('post', `/invoices/${id}/credit-notes`)
      .send({
        date: date.toISOString().slice(0, 10),
        reason: 'AUT-3317',
        mode: 'FULL',
      })
      .expect(201);
  }

  it('WHEN the save is first THEN the issued invoice holds the saved lines in lines, totals and snapshot', async () => {
    const id = await createDraft();

    const [saved, issued] = await queued(
      id,
      () => save(id),
      () => issue(id),
    );

    expect([saved.status, issued.status]).toEqual([200, 200]);
    await expectConsistent(id, 778);
    await fullCredit(id);
  });

  it('WHEN the issue is first THEN the save is refused with 409 INVOICE_NOT_DRAFT and nothing changes', async () => {
    const id = await createDraft();

    const [issued, saved] = await queued(
      id,
      () => issue(id),
      () => save(id),
    );

    expect([issued.status, saved.status]).toEqual([200, 409]);
    expect(saved.body.code).toBe('INVOICE_NOT_DRAFT');
    await expectConsistent(id, 100);
    await fullCredit(id);
  });

  it('WHEN save and issue arrive in parallel six times THEN no invoice mixes the two', async () => {
    for (let attempt = 0; attempt < 6; attempt += 1) {
      const id = await createDraft();

      const [saved, issued] = await Promise.all([save(id), issue(id)]);

      expect(issued.status).toBe(200);
      expect([200, 409]).toContain(saved.status);
      await expectConsistent(id, saved.status === 200 ? 778 : 100);
    }
  });
});
