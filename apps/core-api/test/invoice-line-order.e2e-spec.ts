import { INestApplication } from '@nestjs/common';
import type { PrismaClient } from '@prisma/client';
import request from 'supertest';
import { installTypst } from '../src/pdf-typst/typst-pdf.spec.support.js';
import { TypstRenderer } from '../src/pdf-typst/typst-renderer.js';
import { InvoicePdfRenderer } from '../src/invoices/invoice-pdf.renderer.js';
import { toRenderableInvoiceSnapshot } from '../src/invoices/invoice-snapshot-render.adapter.js';
import { McpInvoiceReadService } from '../src/mcp/mcp-invoice-read.service.js';
import { lettersAndDigits, readPdfText } from './pdf-text-test-utils.js';
import { backfillInvoiceItemPositions } from '../src/invoices/invoice-item-position-backfill.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createWorkshopInvoicingSuite,
  createWorkshopVehicle,
  disposeWorkshopInvoicingSuite,
} from './helpers/workshop-invoicing-suite.js';

/** Order of the lines on the workshop order: task by task, line by line. */
const EXPECTED = [
  'Bremsen prüfen',
  'Bremsbeläge',
  'Bremsscheiben',
  'Ölwechsel',
  'Motoröl',
];

describe('Invoice line order (e2e, AUT-2540)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let authToken: string;
  let customerId: string;
  let idCounter = 0;

  beforeAll(async () => {
    installTypst();
    ({ app, basePrisma, prisma, tenantId, authToken, customerId } =
      await createWorkshopInvoicingSuite());
  });

  afterAll(async () => {
    await disposeWorkshopInvoicingSuite({ app, basePrisma, prisma, tenantId });
  });

  const api = () => request(app.getHttpServer());
  const auth = (req: request.Test) =>
    req.set('Authorization', `Bearer ${authToken}`);

  /** One line per save, so every line gets its own capture time. */
  async function addLines(
    orderId: string,
    title: string,
    descriptions: string[],
  ) {
    const task = await auth(api().post(`/api/workshop/orders/${orderId}/tasks`))
      .send({ title })
      .expect(201);
    const taskId = task.body.id as string;
    const saved: Array<{ id: string; description: string }> = [];
    for (const [version, description] of descriptions.entries()) {
      const res = await auth(
        api().patch(
          `/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`,
        ),
      )
        .send({
          expectedLineItemsVersion: version,
          items: [
            ...saved.map((line, index) => ({
              id: line.id,
              type: 'LABOR',
              itemNo: `LAB-${index}`,
              description: line.description,
              qty: 1,
              unitPrice: 10,
            })),
            {
              type: 'LABOR',
              itemNo: `LAB-${saved.length}`,
              description,
              qty: 1,
              unitPrice: 10,
            },
          ],
        })
        .expect(200);
      saved.splice(
        0,
        saved.length,
        ...(res.body.tasks.find((t: { id: string }) => t.id === taskId)
          .lineItems as Array<{ id: string; description: string }>),
      );
    }
    await auth(api().patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`))
      .send({ status: 'DONE' })
      .expect(200);
  }

  async function createDraft() {
    const vehicleId = await createWorkshopVehicle(prisma, customerId);
    const order = await auth(api().post('/api/workshop/orders'))
      .send({ customerId, vehicleId, odometer: 1000, fuelLevel: 50 })
      .expect(201);
    const orderId = order.body.id as string;
    await addLines(orderId, 'Bremsen', EXPECTED.slice(0, 3));
    await addLines(orderId, 'Ölservice', EXPECTED.slice(3));
    const draft = await auth(api().post('/api/invoices/drafts'))
      .send({ workshopOrderId: orderId })
      .expect(201);
    return draft.body.id as string;
  }

  const names = (items: Array<{ description: string }>) =>
    items.map((item) => item.description);

  const detail = async (invoiceId: string) =>
    (await auth(api().get(`/api/sales/invoices/${invoiceId}`)).expect(200))
      .body as { items: Array<{ id: string; description: string }> };

  /**
   * Makes the invoice look like legacy data: every position 0 and ids that sort opposite to the
   * order of the lines (a snapshot refers to the ids, so issued invoices keep theirs).
   */
  async function makeLegacy(invoiceId: string, rewriteIds = true) {
    idCounter += 1;
    const rows = await prisma.invoiceItem.findMany({
      where: { invoice_id: invoiceId },
    });
    const ordered = EXPECTED.map(
      (description) => rows.find((row) => row.description === description)!,
    );
    for (const [index, row] of ordered.entries()) {
      const id = `ffffffff-${String(idCounter).padStart(4, '0')}-4000-8000-00000000000${EXPECTED.length - index}`;
      await basePrisma.$executeRaw`UPDATE "invoice_items" SET "id" = ${rewriteIds ? id : row.id}, "position" = 0 WHERE "id" = ${row.id}`;
    }
  }

  /** Positions of the descriptions in a text; strictly increasing means the order is the expected one. */
  const orderIn = (text: string) => {
    const flat = lettersAndDigits(text);
    return EXPECTED.map((description) =>
      flat.indexOf(lettersAndDigits(description)),
    );
  };
  const isAscending = (values: number[]) =>
    values.every((value, index) => value >= 0 && (index === 0 || value > values[index - 1]));

  async function renderPdfText(snapshot: unknown): Promise<string> {
    const renderer = new InvoicePdfRenderer(new TypstRenderer());
    const renderable = toRenderableInvoiceSnapshot(
      snapshot,
      'RE-TEST',
      'invoice-id',
    );
    if (!renderable) throw new Error('Expected a renderable invoice snapshot.');
    return (await readPdfText(await renderer.render(tenantId, renderable))).text;
  }

  async function mcpLineDescriptions(invoiceId: string): Promise<string[]> {
    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
      select: { site_id: true },
    });
    const service = new McpInvoiceReadService(
      prisma,
      { getSiteId: async () => invoice.site_id } as never,
      { getTenantId: async () => tenantId } as never,
    );
    const result = await service.getInvoice({ invoice_id: invoiceId });
    return result.lines.map((line) => line.description);
  }

  it('scenario 1: draft, detail and issued snapshot keep the order of the workshop order', async () => {
    const invoiceId = await createDraft();

    const stored = await prisma.invoiceItem.findMany({
      where: { invoice_id: invoiceId },
      orderBy: { position: 'asc' },
    });
    expect(stored.map((row) => row.position)).toEqual([0, 1, 2, 3, 4]);
    expect(names(stored)).toEqual(EXPECTED);
    expect(names((await detail(invoiceId)).items)).toEqual(EXPECTED);

    await auth(api().patch(`/api/invoices/${invoiceId}/issue`)).expect(200);

    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
    });
    const snapshot = invoice.snapshot as {
      items: Array<{ description: string; position: number }>;
    };
    expect(names(snapshot.items)).toEqual(EXPECTED);
    expect(snapshot.items.map((item) => item.position)).toEqual([
      0, 1, 2, 3, 4,
    ]);
    expect(names((await detail(invoiceId)).items)).toEqual(EXPECTED);
    expect(isAscending(orderIn(await renderPdfText(snapshot)))).toBe(true);
    expect(await mcpLineDescriptions(invoiceId)).toEqual(EXPECTED);
    // AUT-2538: the list carries no line items; the order is read in the detail view.
    const list = await auth(api().get('/api/sales/invoices')).expect(200);
    const listed = (list.body as Array<{ id: string }>).find(
      (row) => row.id === invoiceId,
    );
    expect(listed).not.toHaveProperty('items');
  });

  it('scenario 2 and anti-criterion: position-0 lines read identically every time, not by id', async () => {
    const invoiceId = await createDraft();
    await makeLegacy(invoiceId);

    const first = names((await detail(invoiceId)).items);
    const second = names((await detail(invoiceId)).items);

    expect(first).toEqual(EXPECTED);
    expect(second).toEqual(first);
    const ids = (await detail(invoiceId)).items.map((item) => item.id);
    expect([...ids].sort()).toEqual([...ids].reverse());
  });

  it('scenario 3: a rejected line discount names the position in the visible order', async () => {
    const invoiceId = await createDraft();
    await makeLegacy(invoiceId);
    const third = (await detail(invoiceId)).items[2];
    expect(third.description).toBe('Bremsscheiben');

    const res = await auth(api().patch(`/api/invoices/${invoiceId}/discounts`))
      .send({
        lineItems: [
          { id: third.id, discountType: 'PERCENTAGE', discountValue: 150 },
        ],
      })
      .expect(422);

    expect(res.body.code).toBe('INVOICE_DISCOUNT_INVALID');
    expect(res.body.message).toContain('Line item 3');
  });

  it.each([
    { target: 50, rounding: undefined },
    // No discount gives 50.07 at 20 %: the rounding row carries the cent.
    { target: 50.07, rounding: expect.stringMatching(/^-?0\.01$/) },
  ])(
    'final price $target: the issued invoice states exactly this gross and the discount (AUT-4064)',
    async ({ target, rounding }) => {
      const invoiceId = await createDraft();

      await auth(api().patch(`/api/invoices/${invoiceId}/discounts`))
        .send({ targetGross: 60.01 })
        .expect(422);
      await auth(api().patch(`/api/invoices/${invoiceId}/discounts`))
        .send({ targetGross: target })
        .expect(200);
      await auth(api().patch(`/api/invoices/${invoiceId}/issue`)).expect(200);

      const issued = await prisma.invoice.findFirstOrThrow({
        where: { id: invoiceId },
        select: { snapshot: true, total_gross: true },
      });
      const snapshot = issued.snapshot as {
        total_gross: string;
        rounding_amount?: string;
      };
      expect(snapshot.total_gross).toBe(target.toFixed(2));
      expect(snapshot.rounding_amount).toEqual(rounding);
      expect(issued.total_gross.toFixed(2)).toBe(target.toFixed(2));
      expect(lettersAndDigits(await renderPdfText(snapshot))).toContain(
        lettersAndDigits('Rabatt'),
      );
    },
  );

  it('legacy issued invoice: detail and MCP follow the frozen snapshot order before and after the backfill', async () => {
    const invoiceId = await createDraft();
    await auth(api().patch(`/api/invoices/${invoiceId}/issue`)).expect(200);
    await makeLegacy(invoiceId, false);
    // The snapshot was frozen in another order than the workshop order (the old id order).
    await basePrisma.$executeRaw`UPDATE "invoices" SET "snapshot" = jsonb_set("snapshot", '{items}', (SELECT jsonb_agg(e ORDER BY ord DESC) FROM jsonb_array_elements("snapshot" -> 'items') WITH ORDINALITY AS t(e, ord))) WHERE "id" = ${invoiceId}`;
    const reversed = [...EXPECTED].reverse();

    expect(names((await detail(invoiceId)).items)).toEqual(reversed);
    expect(await mcpLineDescriptions(invoiceId)).toEqual(reversed);

    await backfillInvoiceItemPositions(prisma, {
      execute: true,
      tenantId,
    });

    expect(names((await detail(invoiceId)).items)).toEqual(reversed);
  });

  it('anti-criterion: the backfill takes the snapshot order and changes nothing but position', async () => {
    const issuedId = await createDraft();
    await auth(api().patch(`/api/invoices/${issuedId}/issue`)).expect(200);
    const draftId = await createDraft();
    await makeLegacy(issuedId, false);
    await makeLegacy(draftId);
    const snapshotBefore = await prisma.invoice.findMany({
      where: { id: { in: [issuedId, draftId] } },
      orderBy: { id: 'asc' },
    });
    const itemsBefore = await prisma.invoiceItem.findMany({
      where: { invoice_id: { in: [issuedId, draftId] } },
      orderBy: { id: 'asc' },
    });

    const dryRun = await backfillInvoiceItemPositions(
      prisma,
      { execute: false, tenantId },
    );
    expect(dryRun.invoicesByStatus).toEqual({ ISSUED: 1 });
    expect(dryRun.itemsUpdated).toBe(0);
    expect(
      await prisma.invoiceItem.count({
        where: { invoice_id: issuedId, position: { not: 0 } },
      }),
    ).toBe(0);

    const run = await backfillInvoiceItemPositions(
      prisma,
      { execute: true, tenantId },
    );
    expect(run.itemsUpdated).toBe(5);

    const snapshotAfter = await prisma.invoice.findMany({
      where: { id: { in: [issuedId, draftId] } },
      orderBy: { id: 'asc' },
    });
    expect(snapshotAfter).toEqual(snapshotBefore);
    const itemsAfter = await prisma.invoiceItem.findMany({
      where: { invoice_id: { in: [issuedId, draftId] } },
      orderBy: { id: 'asc' },
    });
    expect(
      itemsAfter.map((row) => ({ ...row, position: 0, updatedAt: null })),
    ).toEqual(
      itemsBefore.map((row) => ({ ...row, position: 0, updatedAt: null })),
    );
    const issuedAfter = await prisma.invoiceItem.findMany({
      where: { invoice_id: issuedId },
      orderBy: { position: 'asc' },
    });
    expect(names(issuedAfter)).toEqual(EXPECTED);
    expect(issuedAfter.map((row) => row.position)).toEqual([0, 1, 2, 3, 4]);
    expect(
      await prisma.invoiceItem.count({
        where: { invoice_id: draftId, position: { not: 0 } },
      }),
    ).toBe(0);
  });

  /** AUT-3353: the discount the sales order editor sends reaches the order, the invoice draft and the database. */
  describe('sales order line discount (AUT-3353)', () => {
    afterAll(async () => {
      await prisma.invoiceItem.deleteMany();
      await prisma.invoice.deleteMany();
      await prisma.salesOrderItem.deleteMany();
      await prisma.salesOrder.deleteMany();
    });

    const line = { description: 'Arbeit', quantity: 1, unit_price: 80, tax_rate: 20 };
    const tenPercent = { line_discount_type: 'PERCENTAGE', line_discount_value: 10 };

    async function createOrder() {
      const res = await auth(api().post('/api/sales-orders'))
        .send({ customer_id: customerId, items: [line] })
        .expect(201);
      return { orderId: res.body.id as string, itemId: res.body.items[0].id as string };
    }

    const storedOrder = (orderId: string) =>
      prisma.salesOrder.findFirstOrThrow({
        where: { id: orderId },
        include: { items: true },
      });

    it('stored order and invoice draft totals match the database after 10 percent', async () => {
      const { orderId, itemId } = await createOrder();

      const updated = await auth(api().patch(`/api/sales-orders/${orderId}`))
        .send({ items: [{ id: itemId, ...line, ...tenPercent }] })
        .expect(200);

      const order = await storedOrder(orderId);
      expect(order.items[0].line_discount_type).toBe('PERCENTAGE');
      expect(Number(order.items[0].line_discount_value)).toBe(10);
      expect(Number(order.items[0].total)).toBe(72);
      expect(Number(order.total_amount)).toBe(72);
      expect(Number(updated.body.total_amount)).toBe(72);

      const created = await auth(
        api().post(`/api/sales-orders/${orderId}/create-invoice`),
      ).expect(201);
      const invoice = await prisma.invoice.findFirstOrThrow({
        where: { id: created.body.id as string },
        include: { items: true },
      });
      expect(invoice.items[0].line_discount_type).toBe('PERCENTAGE');
      expect(Number(invoice.items[0].line_discount_value)).toBe(10);
      expect(Number(invoice.total_net)).toBe(72);
      expect(Number(invoice.total_tax)).toBe(14.4);
      expect(Number(invoice.total_gross)).toBe(86.4);
      expect(Number(created.body.total_gross)).toBe(86.4);
    });

    it('saving the line without discount fields removes the stored discount', async () => {
      const { orderId, itemId } = await createOrder();
      await auth(api().patch(`/api/sales-orders/${orderId}`))
        .send({ items: [{ id: itemId, ...line, ...tenPercent }] })
        .expect(200);

      await auth(api().patch(`/api/sales-orders/${orderId}`))
        .send({ items: [{ id: itemId, ...line }] })
        .expect(200);

      const order = await storedOrder(orderId);
      expect(order.items[0].line_discount_type).toBeNull();
      expect(order.items[0].line_discount_value).toBeNull();
      expect(Number(order.total_amount)).toBe(80);
    });
  });
});
