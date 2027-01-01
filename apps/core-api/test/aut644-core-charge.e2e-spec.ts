import { TenantMemberRole } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { assertNoLineMissingOnIssuedInvoices } from '../src/workshop/workshop-billed-lines.js';
import {
  setupAccountingInvoiceSuite,
  type AccountingInvoiceSuite,
} from './helpers/accounting-invoice-suite.js';
import { createRoleBearer } from './helpers/role-session.js';
import { createTestAuthToken, createTestTenant } from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

jest.setTimeout(120000);

type Line = {
  id: string;
  type: string;
  lineKind?: string;
  linkedLineId?: string;
  itemNo: string;
  catalogItemId?: string | null;
  description: string;
  qty: number;
  unitPrice: number;
  taxRate?: number;
};

/** AUT-644: core charge and Altteil VAT lines, from the article to the invoice and its correction. */
describe.each([
  ['AT', 20],
  ['DE', 19],
] as const)('Core charge lines (%s, e2e, AUT-644)', (country, rate) => {
  let suite: AccountingInvoiceSuite;
  let techToken: string;
  let foreignToken: string;
  let orderId: string;
  let taskId: string;
  let partLine: Line;
  let coreLine: Line;

  const server = () => request(suite.app.getHttpServer());
  const owner = () => ({ Authorization: `Bearer ${suite.authToken}` });
  const taskPath = () => `/api/workshop/orders/${orderId}/tasks/${taskId}`;

  const readOrder = async () =>
    (await server().get(`/api/workshop/orders/${orderId}`).set(owner()))
      .body as {
      coreLineSettings: object;
      tasks: Array<{
        id: string;
        lineItemsVersion: number;
        lineItems: Line[];
      }>;
    };

  beforeAll(async () => {
    suite = await setupAccountingInvoiceSuite(`aut644-${country}`, country);
    // A second tenant in the same app: another app for it brought the process to its memory limit (AUT-4947).
    foreignToken = createTestAuthToken(
      suite.app.get(AuthService),
      await createTestTenant(suite.prisma, `aut644-x-${country}`),
    );
    const profile =
      await suite.tenantPrisma.legalEntityAccountingProfile.findFirstOrThrow({
        where: { tenant_id: suite.tenant.tenantId },
      });
    const rules = profile.mapping_rules as Array<Record<string, string>>;
    await suite.tenantPrisma.legalEntityAccountingProfile.updateMany({
      where: { tenant_id: suite.tenant.tenantId },
      data: {
        mapping_rules: [
          ...rules,
          ...['core_charge', 'core_refund', 'altteil_vat'].map((key, i) => ({
            ...rules[0],
            sourceCategoryKey: key,
            sourceCategoryLabel: key,
            revenueAccount: String(8700 + i),
          })),
        ],
      },
    });
    techToken = await createRoleBearer(
      suite.app,
      suite.prisma,
      suite.tenant,
      suite.siteId,
      TenantMemberRole.TECH,
    );
  });

  afterAll(async () => {
    await teardownTestApp(suite.app);
  });

  it('WHEN an exchange part is added THEN a linked core charge at its VAT rate comes with it', async () => {
    const article = await server()
      .post('/api/inventory')
      .set(owner())
      .send({
        sku: `ALT-${randomUUID().slice(0, 8)}`,
        name: 'Starter im Tausch',
        cost_price: 200,
        retail_price: 500,
        is_exchange_part: true,
        core_charge_net: 50,
      })
      .expect(201);
    const order = await server()
      .post('/api/workshop/orders')
      .set(owner())
      .send({
        customerId: suite.customerId,
        vehicleId: suite.vehicleId,
        odometer: 1000,
        fuelLevel: 40,
        notes: 'aut644',
      })
      .expect(201);
    orderId = order.body.id;
    const task = await server()
      .post(`/api/workshop/orders/${orderId}/tasks`)
      .set(owner())
      .send({ title: 'Anlasser tauschen' })
      .expect(201);
    taskId = task.body.id;

    await server()
      .patch(`${taskPath()}/line-items`)
      .set(owner())
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'PART',
            itemNo: article.body.sku,
            description: 'Starter im Tausch',
            qty: 1,
            // Sold below the list price of 500: the Altteil base stays the list price.
            unitPrice: 450,
            catalogItemId: article.body.id,
          },
        ],
      })
      .expect(200);

    const lines = (await readOrder()).tasks[0].lineItems;
    partLine = lines.find((line) => line.type === 'PART')!;
    coreLine = lines.find((line) => line.lineKind === 'CORE_CHARGE')!;
    expect(partLine.lineKind).toBe('PART_EXCHANGE');
    expect(coreLine).toMatchObject({
      linkedLineId: partLine.id,
      unitPrice: 50,
      qty: 1,
      description:
        country === 'AT' ? 'Altteilpfand / Kaution Altteil' : 'Altteilpfand',
    });
    expect((await readOrder()).coreLineSettings).toEqual({
      country,
      coreValueAt: false,
      flatRateFarmer: false,
    });
    const stored =
      await suite.tenantPrisma.workshopTaskLineItem.findFirstOrThrow({
        where: { id: coreLine.id },
      });
    expect(Number(stored.tax_rate)).toBe(rate);
  });

  const asInput = (line: Line, qty = line.qty) => ({
    id: line.id,
    type: line.type,
    itemNo: line.itemNo,
    description: line.description,
    qty,
    unitPrice: line.unitPrice,
    ...(line.catalogItemId ? { catalogItemId: line.catalogItemId } : {}),
  });

  const replaceLines = async (items: object[]) => {
    // Read first: a second request while building the body would close the first one's server.
    const expectedLineItemsVersion = (await readOrder()).tasks[0]
      .lineItemsVersion;
    await server()
      .patch(`${taskPath()}/line-items`)
      .set(owner())
      .send({ expectedLineItemsVersion, items })
      .expect(200);
  };

  it('WHEN the part quantity changes THEN the core charge follows, and removing the part removes it', async () => {
    const coreQty = async () =>
      (await readOrder()).tasks[0].lineItems.find(
        (line) => line.id === coreLine.id,
      )?.qty;

    await replaceLines([asInput(partLine, 2), asInput(coreLine)]);
    expect(await coreQty()).toBe(2);
    await replaceLines([asInput(partLine, 1), asInput(coreLine, 2)]);
    expect(await coreQty()).toBe(1);

    // A second exchange part, removed again while the client still sends its core charge.
    const second = {
      type: 'PART',
      itemNo: partLine.itemNo,
      description: 'Zweiter Starter',
      qty: 1,
      unitPrice: 450,
      catalogItemId: partLine.catalogItemId,
    };
    await replaceLines([asInput(partLine), asInput(coreLine), second]);
    const added = (await readOrder()).tasks[0].lineItems;
    const part = added.find((line) => line.description === 'Zweiter Starter')!;
    const charge = added.find((line) => line.linkedLineId === part.id)!;
    expect(charge.lineKind).toBe('CORE_CHARGE');

    await replaceLines([asInput(partLine), asInput(coreLine), asInput(charge)]);
    expect(
      (await readOrder()).tasks[0].lineItems.map((line) => line.id).sort(),
    ).toEqual([partLine.id, coreLine.id].sort());
  });

  it('WHEN another tenant or a technician edits core lines THEN it is refused', async () => {
    const path = `${taskPath()}/line-items/${partLine.id}/core-lines`;

    await server()
      .post(path)
      .set({ Authorization: `Bearer ${foreignToken}` })
      .send({ kind: 'CORE_CHARGE' })
      .expect(404);
    await server()
      .post(path)
      .set({ Authorization: `Bearer ${techToken}` })
      .send({ kind: 'CORE_CHARGE' })
      .expect(403);
    const valuePath = `${taskPath()}/line-items/${partLine.id}/core-value`;
    await server()
      .patch(valuePath)
      .set({ Authorization: `Bearer ${techToken}` })
      .send({ coreValueNet: 80 })
      .expect(403);
    await server()
      .patch(valuePath)
      .set({ Authorization: `Bearer ${foreignToken}` })
      .send({ coreValueNet: 80 })
      .expect(404);
  });

  it('WHEN the core value line is added without the setting THEN it is refused', async () => {
    const res = await server()
      .post(`${taskPath()}/line-items/${partLine.id}/core-lines`)
      .set(owner())
      .send({ kind: 'CORE_VALUE_AT', amountNet: 30 })
      .expect(422);

    expect(res.body.code).toBe('CORE_VALUE_AT_NOT_ENABLED');
  });

  it('WHEN the invoice is issued and the deposit credited THEN totals and title follow the country', async () => {
    await suite.tenantPrisma.workshopTaskLineItem.updateMany({
      where: { id: partLine.id },
      data: { part_execution_status: 'CONSUMED' },
    });
    await suite.tenantPrisma.partsReservation.deleteMany({
      where: { workshop_task_line_item_id: partLine.id },
    });
    await server()
      .patch(taskPath())
      .set(owner())
      .send({ status: 'DONE' })
      .expect(200);
    const draft = await server()
      .post('/api/invoices/drafts')
      .set(owner())
      .send({ workshopOrderId: orderId })
      .expect(201);
    const issued = await server()
      .patch(`/api/invoices/${draft.body.id}/issue`)
      .set(owner())
      .expect(200);

    // 450 part + 50 deposit; DE adds 19 % on 10 % of the list price 500, not the value itself.
    const altteilTax = country === 'DE' ? 9.5 : 0;
    expect(Number(issued.body.total_net)).toBe(500);
    expect(Number(issued.body.total_gross)).toBeCloseTo(
      500 * (1 + rate / 100) + altteilTax,
      2,
    );
    const items = issued.body.items as Array<{
      id: string;
      description: string;
      line_kind?: string;
    }>;
    const altteil = items.find((item) => item.description.startsWith('zzgl.'));
    expect(altteil?.description).toBe(
      country === 'DE'
        ? 'zzgl. Umsatzsteuer 19 % auf den Wert des Altteils von EUR 50,00 (10 % von EUR 500,00)'
        : undefined,
    );

    const deposit = items.find((item) =>
      item.description.startsWith('Altteilpfand'),
    )!;
    const note = await server()
      .post(`/api/invoices/${issued.body.id}/credit-notes`)
      .set(owner())
      .send({
        date: String(issued.body.date).slice(0, 10),
        reason: 'Altteil zurückgegeben',
        mode: 'PARTIAL',
        lines: [{ originalItemId: deposit.id, quantity: '1' }],
      })
      .expect(201);
    await server()
      .post(`/api/credit-notes/${note.body.id}/finalize`)
      .set(owner())
      .send({
        expectedVersion: note.body.version,
        idempotencyKey: randomUUID(),
      })
      .expect(201);

    const booked = await suite.tenantPrisma.creditNote.findFirstOrThrow({
      where: { id: note.body.id },
    });
    expect(Math.abs(Number(booked.total_gross))).toBeCloseTo(
      50 * (1 + rate / 100),
      2,
    );
    expect(JSON.stringify(booked)).toContain(
      'Rechnungskorrektur – Altteilrückgabe',
    );
  });

  describe('WHEN the exchange part is in stock and therefore reserved', () => {
    let openOrderId: string;
    let binId: string;
    let toteId: string;
    let article: { id: string; sku: string };

    const tasksPath = () => `/api/workshop/orders/${openOrderId}/tasks`;
    const labor = {
      type: 'LABOR',
      itemNo: 'AW',
      description: 'Arbeit',
      qty: 1,
      unitPrice: 100,
    };

    const estimatesPath = () => `/api/workshop/orders/${openOrderId}/estimates`;

    /** What an estimate of the order's current lines would total. */
    const liveTotal = async () => {
      const res = await server().get(estimatesPath()).set(owner()).expect(200);
      expect(res.body.data).toHaveLength(1);
      return res.body.data[0].live_total_gross as string;
    };

    // An order has one estimate, and the live total is read from it.
    let estimated = false;
    const ensureEstimate = async () => {
      if (estimated) return;
      await server().post(estimatesPath()).set(owner()).expect(201);
      estimated = true;
    };

    const location = (type: 'bin' | 'staging_tote') =>
      suite.tenantPrisma.storageLocation.create({
        data: {
          tenant_id: suite.tenant.tenantId,
          site_id: suite.siteId,
          code: `${type}-${randomUUID().slice(0, 8)}`,
          name: type,
          type,
        },
      });

    const replace = async (
      task: string,
      expectedLineItemsVersion: number,
      items: object[],
    ) =>
      server()
        .patch(`${tasksPath()}/${task}/line-items`)
        .set(owner())
        .send({ expectedLineItemsVersion, items })
        .expect(200);

    const taskLines = (task: string) =>
      suite.tenantPrisma.workshopTaskLineItem.findMany({
        where: { workshop_task_id: task },
      });

    /** A task with labor, then with the stocked exchange part; returns the total before the part. */
    const taskWithStockedPart = async (title: string) => {
      const task = await server()
        .post(tasksPath())
        .set(owner())
        .send({ title })
        .expect(201);
      const id = task.body.id as string;
      await replace(id, 0, [labor]);
      await ensureEstimate();
      const before = await liveTotal();
      const stored = await suite.tenantPrisma.workshopTask.findFirstOrThrow({
        where: { id },
      });
      const laborLine = (await taskLines(id))[0];
      await replace(id, stored.line_items_version, [
        { ...labor, id: laborLine.id },
        {
          type: 'PART',
          itemNo: article.sku,
          description: 'Lagerstarter',
          qty: 1,
          unitPrice: 450,
          catalogItemId: article.id,
        },
      ]);
      const lines = await taskLines(id);
      const part = lines.find((line) => line.type === 'PART')!;
      const charge = lines.find((line) => line.linked_line_id === part.id)!;
      expect(charge.line_kind).toBe('CORE_CHARGE');
      expect(
        await suite.tenantPrisma.partsReservation.count({
          where: { workshop_task_line_item_id: part.id },
        }),
      ).toBeGreaterThan(0);
      expect(await liveTotal()).not.toBe(before);
      return { id, before, laborLine, part, charge };
    };

    const expectNoLiveDeposit = async (task: string, partId: string) => {
      const live = (await taskLines(task)).filter(
        (line) =>
          line.linked_line_id === partId &&
          line.part_execution_status !== 'CANCELLED',
      );
      expect(live).toEqual([]);
    };

    beforeAll(async () => {
      binId = (await location('bin')).id;
      toteId = (await location('staging_tote')).id;
      article = (
        await server()
          .post('/api/inventory')
          .set(owner())
          .send({
            sku: `ALT-${randomUUID().slice(0, 8)}`,
            name: 'Lagerstarter',
            cost_price: 200,
            retail_price: 500,
            is_exchange_part: true,
            core_charge_net: 50,
            initial_stock: { locationId: binId, quantity: 5 },
          })
          .expect(201)
      ).body;
      openOrderId = (
        await server()
          .post('/api/workshop/orders')
          .set(owner())
          .send({
            customerId: suite.customerId,
            vehicleId: suite.vehicleId,
            odometer: 1000,
            fuelLevel: 40,
            notes: 'aut644 stock',
          })
          .expect(201)
      ).body.id;
    });

    it('THEN removing the part in the line editor releases it and drops the deposit', async () => {
      const task = await taskWithStockedPart('Ausbauen');
      const stored = await suite.tenantPrisma.workshopTask.findFirstOrThrow({
        where: { id: task.id },
      });

      await replace(task.id, stored.line_items_version, [
        { ...labor, id: task.laborLine.id },
        {
          id: task.charge.id,
          type: 'FEE',
          itemNo: task.charge.item_no,
          description: task.charge.description,
          qty: 1,
          unitPrice: 50,
        },
      ]);

      await expectNoLiveDeposit(task.id, task.part.id);
      expect(await liveTotal()).toBe(task.before);
    });

    it('THEN a full staged return leaves the deposit out of estimate and invoice checks', async () => {
      const task = await taskWithStockedPart('Zurücklegen');
      await server()
        .post(`/api/workshop/orders/${openOrderId}/pick-parts`)
        .set(owner())
        .send({
          destinationLocationId: toteId,
          items: [{ workshopTaskLineItemId: task.part.id, quantity: 1 }],
        })
        .expect(201);

      await server()
        .post(
          `${tasksPath()}/${task.id}/line-items/${task.part.id}/return-staged`,
        )
        .set(owner())
        .send({ returnLocationId: binId, stillNeeded: false })
        .expect(200);

      await expectNoLiveDeposit(task.id, task.part.id);
      expect(await liveTotal()).toBe(task.before);

      const tasks = await suite.tenantPrisma.workshopTask.findMany({
        where: { workshop_order_id: openOrderId },
      });
      for (const { id } of tasks) {
        // Nobody approved the estimate these cases read their totals from.
        const done = await server()
          .patch(`${tasksPath()}/${id}`)
          .set(owner())
          .send({ status: 'DONE', estimateOverrideReason: 'Kunde vor Ort' });
        expect(done.body).not.toHaveProperty('code');
        expect(done.status).toBe(200);
      }
      const draft = await server()
        .post('/api/invoices/drafts')
        .set(owner())
        .send({ workshopOrderId: openOrderId })
        .expect(201);
      await server()
        .patch(`/api/invoices/${draft.body.id}/issue`)
        .set(owner())
        .expect(200);
      const order = await suite.tenantPrisma.workshopOrder.findFirstOrThrow({
        where: { id: openOrderId },
        include: {
          invoices: { include: { items: true } },
          tasks: { include: { line_items: true } },
        },
      });
      await expect(
        assertNoLineMissingOnIssuedInvoices(
          suite.tenantPrisma,
          suite.tenant.tenantId,
          order,
        ),
      ).resolves.toBeUndefined();
    });
  });
});
