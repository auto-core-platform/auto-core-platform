import { randomUUID } from 'node:crypto';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import {
  createEstimateTestApp,
  createOrderWithTask,
  enableEstimateSend,
} from './support/estimate-test-app.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
} from './tenant-test-utils.js';

const PHONE_APPROVAL = {
  decision: 'APPROVED',
  channel: 'PHONE',
  note: 'Telefonisch besprochen.',
};

type Line = Record<string, unknown> & { itemNo: string };

const labor = (
  itemNo: string,
  unitPrice: number,
  extra: Record<string, unknown> = {},
): Line => ({
  type: 'LABOR',
  itemNo,
  description: itemNo,
  qty: 1,
  unitPrice,
  ...extra,
});

describe('Discount on workshop order lines (e2e, AUT-3889)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let restoreEstimateSend: () => void;
  let adminToken: string;
  let otherToken: string;
  let otherTenantId: string;
  let customerId: string;

  const api = () => request(app.getHttpServer());
  const admin = () => ({ Authorization: `Bearer ${adminToken}` });

  beforeAll(async () => {
    restoreEstimateSend = enableEstimateSend();
    app = await createEstimateTestApp('e2e-aut3889-archive');
    base = app.get(PrismaService);
    const tenant = await createTestTenant(base, 'aut-3889');
    const other = await createTestTenant(base, 'aut-3889-other');
    tenantId = tenant.tenantId;
    otherTenantId = other.tenantId;
    prisma = createTenantAwarePrisma(base, tenantId);
    const auth = app.get(AuthService);
    adminToken = createTestAuthToken(auth, tenant);
    otherToken = createTestAuthToken(auth, other);
    await seedReadySellerAndAccountingProfile(prisma, tenantId);
    // A booking rule for the reduced rate, so the mixed-rate invoice can be drafted.
    const profile = await prisma.legalEntityAccountingProfile.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    await prisma.legalEntityAccountingProfile.update({
      where: { id: profile.id },
      data: {
        mapping_rules: [
          ...(profile.mapping_rules as object[]),
          {
            sourceCategoryKey: 'manual_line',
            sourceCategoryLabel: 'Manual invoice lines',
            taxMode: 'STANDARD',
            taxRate: '10.00',
            revenueAccount: '8400',
            taxTreatment: 'automatic',
          },
        ] as never,
      },
    });
    customerId = (
      await prisma.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: 'Erika',
          last_name: 'Musterfrau',
          email: `d-${randomUUID()}@example.com`,
          type: 'PRIVATE',
          address_street: 'Ringstraße 9',
          address_zip: '8020',
          address_city: 'Graz',
          address_country: 'AT',
        },
      })
    ).id;
  });

  afterAll(async () => {
    restoreEstimateSend();
    for (const id of [tenantId, otherTenantId]) {
      if (!id) continue;
      await prisma.domainEventConsumerDelivery.deleteMany();
      await cleanupTestTenantGraph(base, id);
    }
    await teardownTestApp(app, base);
  });

  const newOrder = () =>
    createOrderWithTask({
      app,
      prisma,
      headers: admin(),
      tenantId,
      customerId,
    });

  async function patchLines(
    orderId: string,
    taskId: string,
    items: Line[],
    token = adminToken,
  ) {
    const task = await prisma.workshopTask.findFirstOrThrow({
      where: { id: taskId },
      select: { line_items_version: true },
    });
    return api()
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
      .set({ Authorization: `Bearer ${token}` })
      .send({ expectedLineItemsVersion: task.line_items_version, items });
  }

  const storedLines = (taskId: string) =>
    prisma.workshopTaskLineItem.findMany({
      where: { workshop_task_id: taskId },
      orderBy: { item_no: 'asc' },
    });

  /** The stored lines as the editor sends them back, with a change per item number. */
  async function resend(
    taskId: string,
    changes: Record<string, Record<string, unknown>>,
  ) {
    return (await storedLines(taskId)).map((row) => ({
      ...labor(row.item_no, row.unit_price.toNumber()),
      id: row.id,
      qty: row.quantity.toNumber(),
      ...changes[row.item_no],
    }));
  }

  const createEstimate = async (orderId: string) => {
    const created = await api()
      .post(`/api/workshop/orders/${orderId}/estimates`)
      .set(admin())
      .expect(201);
    return created.body.versions[0].id as string;
  };

  async function approve(versionId: string, gross: string) {
    await api()
      .post(`/api/workshop/estimates/${versionId}/send`)
      .set(admin())
      .expect(200);
    await api()
      .post(`/api/workshop/estimates/${versionId}/approve-advisor`)
      .set(admin())
      .send({ ...PHONE_APPROVAL, amount_quoted_gross: gross })
      .expect(201);
  }

  const finish = (orderId: string, taskId: string) =>
    api()
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .set(admin())
      .send({ status: 'DONE' });

  const DISCOUNTED = [
    labor('A', 323.9, { lineDiscountPercent: 10, taxRate: 20 }),
    labor('B', 100, { lineDiscountAmount: 33.33, taxRate: 10 }),
  ];

  it('gives estimate and invoice the same amounts to the cent over mixed VAT rates', async () => {
    const { orderId, taskId } = await newOrder();
    expect((await patchLines(orderId, taskId, DISCOUNTED)).status).toBe(200);
    const versionId = await createEstimate(orderId);
    const version = await api()
      .get(`/api/workshop/estimates/${versionId}`)
      .set(admin())
      .expect(200);
    const preview = version.body.draft_preview;

    await approve(versionId, '423.15');
    await finish(orderId, taskId).expect(200);
    await api()
      .post('/api/invoices/drafts')
      .set(admin())
      .send({ workshopOrderId: orderId })
      .expect(201);
    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { workshop_order_id: orderId },
      include: { items: true },
    });

    // 323.90 - 32.39 = 291.51 at 20 %, 100 - 33.33 = 66.67 at 10 %
    expect(preview.totals).toMatchObject({
      total_net: '358.18',
      total_tax: '64.97',
      total_gross: '423.15',
    });
    expect(invoice.total_net.toFixed(2)).toBe('358.18');
    expect(invoice.total_tax.toFixed(2)).toBe('64.97');
    expect(invoice.total_gross.toFixed(2)).toBe('423.15');
    expect(
      invoice.items
        .map((item) => [
          item.line_discount_type,
          item.line_discount_value?.toFixed(2),
        ])
        .sort(),
    ).toEqual([
      ['FLAT_AMOUNT', '33.33'],
      ['PERCENTAGE', '10.00'],
    ]);
  });

  it.each([
    ['a percent above 100', { lineDiscountPercent: 101 }, 400, undefined],
    [
      'an amount above the line',
      { lineDiscountAmount: 100.01 },
      422,
      'WORKSHOP_LINE_DISCOUNT_TOO_HIGH',
    ],
    [
      'percent and amount together',
      { lineDiscountPercent: 5, lineDiscountAmount: 5 },
      422,
      'WORKSHOP_LINE_DISCOUNT_AMBIGUOUS',
    ],
  ])('refuses %s and stores nothing', async (_name, discount, status, code) => {
    const { orderId, taskId } = await newOrder();
    const res = await patchLines(orderId, taskId, [labor('A', 100, discount)]);

    expect(res.status).toBe(status);
    if (code) expect(res.body.code).toBe(code);
    expect(await storedLines(taskId)).toEqual([]);
  });

  it('refuses a lower quantity that the EUR discount no longer fits', async () => {
    const { orderId, taskId } = await newOrder();
    const first = await patchLines(orderId, taskId, [
      labor('A', 100, { qty: 2, lineDiscountAmount: 150 }),
    ]);
    expect(first.status).toBe(200);

    const res = await patchLines(
      orderId,
      taskId,
      await resend(taskId, { A: { qty: 1 } }),
    );

    expect(res.status).toBe(422);
    expect((await storedLines(taskId))[0]?.quantity.toNumber()).toBe(2);
  });

  /** A part line of one piece with a EUR discount, held by a reservation on `location`. */
  async function reservedPartLine(taskId: string, staged: boolean) {
    const { id: siteId } = await prisma.site.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    const tag = randomUUID().slice(0, 8);
    const location = (type: 'staging_tote' | 'bin') =>
      prisma.storageLocation.create({
        data: {
          tenant_id: tenantId,
          site_id: siteId,
          code: `${type}-${tag}`,
          name: type,
          type,
        },
      });
    const held = await location(staged ? 'staging_tote' : 'bin');
    const article = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `AUT3889-${tag}`,
        name: 'Brake pads',
        cost_price: 10,
        retail_price: 40,
      },
    });
    await prisma.inventoryStock.create({
      data: {
        tenant_id: tenantId,
        catalog_item_id: article.id,
        site_id: siteId,
        location_id: held.id,
        quantity_on_hand: 1,
        quantity_reserved: staged ? 0 : 1,
      },
    });
    const line = await prisma.workshopTaskLineItem.create({
      data: {
        tenant_id: tenantId,
        workshop_task_id: taskId,
        type: 'PART',
        part_execution_status: staged ? 'STAGED' : 'PENDING_PICK',
        item_no: article.sku,
        description: article.name,
        quantity: 1,
        unit_price: 40,
        catalog_item_id: article.id,
        line_discount_type: 'FLAT_AMOUNT',
        line_discount_value: 5,
      },
    });
    await prisma.partsReservation.create({
      data: {
        tenant_id: tenantId,
        workshop_task_line_item_id: line.id,
        quantity: 1,
        quantity_staged: staged ? 1 : 0,
        kind: 'ON_HAND',
        status: staged ? 'STAGED' : 'OPEN',
        location_id: held.id,
        tote_cost_basis: staged ? 10 : null,
      },
    });
    return { line, held, location };
  }

  it('deletes a reserved part line that has a EUR discount', async () => {
    const { orderId, taskId } = await newOrder();
    const { line } = await reservedPartLine(taskId, false);

    const res = await patchLines(orderId, taskId, []);

    expect(res.status).toBe(200);
    const left = await prisma.workshopTaskLineItem.findFirst({
      where: { id: line.id, part_execution_status: { not: 'CANCELLED' } },
    });
    expect(left).toBeNull();
  });

  it('still saves the task after a discounted part went back to stock', async () => {
    const { orderId, taskId } = await newOrder();
    const { line, held, location } = await reservedPartLine(taskId, true);
    await prisma.workshopOrder.update({
      where: { id: orderId },
      data: { staging_location_id: held.id },
    });
    const bin = await location('bin');
    await api()
      .post(
        `/api/workshop/orders/${orderId}/tasks/${taskId}/line-items/${line.id}/return-staged`,
      )
      .set(admin())
      .send({ returnLocationId: bin.id, stillNeeded: false })
      .expect(200);

    const res = await patchLines(orderId, taskId, [labor('A', 100)]);

    expect(res.status).toBe(200);
  });

  it('does not let another tenant change a discount', async () => {
    const { orderId, taskId } = await newOrder();
    await patchLines(orderId, taskId, [labor('A', 100)]);

    const res = await patchLines(
      orderId,
      taskId,
      await resend(taskId, { A: { lineDiscountPercent: 50 } }),
      otherToken,
    );

    expect(res.status).toBe(404);
    expect((await storedLines(taskId))[0]?.line_discount_value).toBeNull();
  });

  it('counts a changed discount after approval as deviation only when it gets dearer', async () => {
    const { orderId, taskId } = await newOrder();
    await patchLines(orderId, taskId, [
      labor('A', 1000, { lineDiscountPercent: 10, taxRate: 20 }),
    ]);
    await approve(await createEstimate(orderId), '1080.00');

    const cheaper = await patchLines(
      orderId,
      taskId,
      await resend(taskId, { A: { lineDiscountAmount: 500 } }),
    );
    expect(cheaper.status).toBe(200);
    await finish(orderId, taskId).expect(200);

    const second = await newOrder();
    await patchLines(second.orderId, second.taskId, [
      labor('A', 1000, { lineDiscountPercent: 50, taxRate: 20 }),
    ]);
    await approve(await createEstimate(second.orderId), '600.00');
    await patchLines(
      second.orderId,
      second.taskId,
      await resend(second.taskId, { A: { lineDiscountPercent: 0 } }),
    );
    const refused = await finish(second.orderId, second.taskId);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe(
      'WORKSHOP_ESTIMATE_EXTRA_WORK_UNCONFIRMED',
    );
  });
});
