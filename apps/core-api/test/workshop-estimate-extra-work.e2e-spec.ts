import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { INestApplication } from '@nestjs/common';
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
  createMemberBearer,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  runWithTenantContext,
  seedTestEmployee,
} from './tenant-test-utils.js';

const CODE = 'WORKSHOP_ESTIMATE_EXTRA_WORK_UNCONFIRMED';

type Line = {
  id?: string;
  type: 'LABOR' | 'PART';
  itemNo: string;
  description: string;
  qty: number;
  unitPrice: number;
  catalogItemId?: string;
  taxRate?: number;
  taxReason?: string;
};

const labor = (itemNo: string, unitPrice: number, qty = 1): Line => ({
  type: 'LABOR',
  itemNo,
  description: itemNo,
  qty,
  unitPrice,
});

/** AUT-3871: declined or unconfirmed extra work is never completed or invoiced without one of the two answers. */
describe('Workshop estimate extra work (e2e, AUT-3871)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let adminToken: string;
  let techToken: string;
  let customerId: string;
  let mechanicId: string;
  let restoreEstimateSend: () => void;

  const api = () => request(app.getHttpServer());
  const admin = () => ({ Authorization: `Bearer ${adminToken}` });

  beforeAll(async () => {
    restoreEstimateSend = enableEstimateSend();
    app = await createEstimateTestApp('e2e-estimate-extra-work-archive');

    base = app.get(PrismaService);
    const tenant = await createTestTenant(base, 'aut-3871');
    tenantId = tenant.tenantId;
    prisma = createTenantAwarePrisma(base, tenantId);
    const auth = app.get(AuthService);
    adminToken = createTestAuthToken(auth, tenant);
    techToken = await createMemberBearer(base, auth, tenant, 'TECH');
    await seedReadySellerAndAccountingProfile(prisma, tenantId);

    const siteId = await resolveTestMainSiteId(base, tenantId);
    const tech = await prisma.user.findFirstOrThrow({
      where: { memberships: { some: { tenant_id: tenantId, role: 'TECH' } } },
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenantId,
        user_id: tech.id,
        site_id: siteId,
        is_active: true,
      },
    });
    await prisma.user.update({
      where: { id: tech.id },
      data: { active_site_id: siteId },
    });
    mechanicId = (
      await seedTestEmployee(prisma, {
        tenantId,
        name: 'Extra Work Mechanic',
        role: 'MECHANIC',
        userId: tech.id,
      })
    ).id;
    customerId = (
      await prisma.customer.create({
        data: {
          tenant_id: tenantId,
          first_name: 'Erika',
          last_name: 'Musterfrau',
          email: `ew-${randomUUID()}@example.com`,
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
    if (tenantId) {
      await prisma.domainEventConsumerDelivery.deleteMany();
      await cleanupTestTenantGraph(base, tenantId);
    }
    await teardownTestApp(app, base);
  });

  async function replaceLines(orderId: string, taskId: string, items: Line[]) {
    const task = await prisma.workshopTask.findFirstOrThrow({
      where: { id: taskId },
      select: { line_items_version: true },
    });
    await api()
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`)
      .set(admin())
      .send({ expectedLineItemsVersion: task.line_items_version, items })
      .expect(200);
  }

  async function currentLines(taskId: string): Promise<Line[]> {
    const rows = await prisma.workshopTaskLineItem.findMany({
      where: { workshop_task_id: taskId },
      orderBy: { createdAt: 'asc' },
    });
    return rows.map((row) => ({
      id: row.id,
      type: 'LABOR',
      itemNo: row.item_no,
      description: row.description,
      qty: row.quantity.toNumber(),
      unitPrice: row.unit_price.toNumber(),
    }));
  }

  async function sendAndDecide(
    versionId: string,
    decision: 'APPROVED' | 'DECLINED',
    gross: string,
  ) {
    await api()
      .post(`/api/workshop/estimates/${versionId}/send`)
      .set(admin())
      .expect(200);
    await api()
      .post(`/api/workshop/estimates/${versionId}/approve-advisor`)
      .set(admin())
      .send({
        decision,
        channel: 'PHONE',
        amount_quoted_gross: gross,
        note: 'Telefonisch besprochen.',
      })
      .expect(201);
  }

  /** Version 1 approved over one labor line of `net`. */
  async function approvedOrder(net = 269.9, gross = '323.88') {
    const { orderId, taskId } = await createOrderWithTask({
      app,
      prisma,
      headers: admin(),
      tenantId,
      customerId,
    });
    await replaceLines(orderId, taskId, [labor('LAB-BASE', net)]);
    const created = await api()
      .post(`/api/workshop/orders/${orderId}/estimates`)
      .set(admin())
      .expect(201);
    await sendAndDecide(created.body.versions[0].id, 'APPROVED', gross);
    return { orderId, taskId };
  }

  async function addExtra(orderId: string, taskId: string, net: number) {
    await replaceLines(orderId, taskId, [
      ...(await currentLines(taskId)),
      labor('LAB-EXTRA', net),
    ]);
  }

  /** The ticket's case: version 2 (€ 611,88) is declined, the lines stay on the order. */
  async function declinedOrder() {
    const seeded = await approvedOrder();
    await addExtra(seeded.orderId, seeded.taskId, 240);
    await api()
      .post(`/api/workshop/orders/${seeded.orderId}/estimates/revisions`)
      .set(admin())
      .expect(201);
    const draft = await prisma.workshopEstimateVersion.findFirstOrThrow({
      where: {
        estimate: { workshop_order_id: seeded.orderId },
        version: 2,
      },
    });
    await sendAndDecide(draft.id, 'DECLINED', '611.88');
    return seeded;
  }

  const finish = (
    orderId: string,
    taskId: string,
    body: Record<string, unknown> = {},
  ) =>
    api()
      .patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`)
      .set(admin())
      .send({ status: 'DONE', ...body });

  const draftInvoice = (orderId: string, body: Record<string, unknown> = {}) =>
    api()
      .post('/api/invoices/drafts')
      .set(admin())
      .send({ workshopOrderId: orderId, ...body });

  /** Finishes the order and returns the gross total of the invoice draft. */
  async function finishAndInvoice(orderId: string, taskId: string) {
    await finish(orderId, taskId).expect(200);
    await draftInvoice(orderId).expect(201);
    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { workshop_order_id: orderId },
    });
    return invoice.total_gross.toFixed(2);
  }

  const resolve = (orderId: string, body: Record<string, unknown>) =>
    api()
      .post(`/api/workshop/orders/${orderId}/extra-work-resolution`)
      .set(admin())
      .send(body);

  const consent = (amount: string, agreedAt = new Date()) => ({
    mode: 'CUSTOMER_AGREED',
    agreed_by_name: 'Erika Musterfrau',
    agreed_at: agreedAt.toISOString(),
    channel: 'PHONE',
    amount_gross: amount,
  });

  const statusOf = async (orderId: string) =>
    (await prisma.workshopOrder.findFirstOrThrow({ where: { id: orderId } }))
      .status;

  const protocolOf = (orderId: string) =>
    prisma.auditLog.findFirstOrThrow({
      where: {
        tenant_id: tenantId,
        entity_id: orderId,
        source: 'workshop-estimate-extra-work-resolution',
      },
    });

  /** Booking rules for manual lines at the reduced rates and at 0 %. */
  async function addReducedRateRules() {
    const profile = await prisma.legalEntityAccountingProfile.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    const rules = profile.mapping_rules as Array<Record<string, unknown>>;
    await prisma.legalEntityAccountingProfile.update({
      where: { id: profile.id },
      data: {
        mapping_rules: [
          ...rules,
          ...['13.00', '10.00', '0.00'].map((taxRate) => ({
            sourceCategoryKey: 'manual_line',
            sourceCategoryLabel: 'Manual invoice lines',
            taxMode: 'STANDARD',
            taxRate,
            revenueAccount: '8400',
            taxTreatment: 'automatic',
          })),
        ] as never,
      },
    });
  }

  it('compares an approved order with reduced and 0 % rates at its own rates (AUT-4368)', async () => {
    await addReducedRateRules();
    const { orderId, taskId } = await createOrderWithTask({
      app,
      prisma,
      headers: admin(),
      tenantId,
      customerId,
    });
    const zero = { taxRate: 0, taxReason: 'Durchlaufender Posten' };
    await replaceLines(orderId, taskId, [
      { ...labor('A-TEN', 100), taxRate: 10 },
      { ...labor('B-THIRTEEN', 100), taxRate: 13 },
      { ...labor('C-ZERO', 500), ...zero },
    ]);
    const created = await api()
      .post(`/api/workshop/orders/${orderId}/estimates`)
      .set(admin())
      .expect(201);
    // 110 + 113 + 500
    await sendAndDecide(created.body.versions[0].id, 'APPROVED', '723.00');

    await finish(orderId, taskId).expect(200);
    const draft = await draftInvoice(orderId).expect(201);
    expect(Number(draft.body.total_gross)).toBeCloseTo(723);

    // Only the rate of the 0 % line goes up: € 823 is over the threshold.
    const rows = await prisma.workshopTaskLineItem.findMany({
      where: { workshop_task_id: taskId },
      orderBy: { item_no: 'asc' },
    });
    const lines = (last: Record<string, unknown>) =>
      rows.map((row, index) => ({
        ...labor(row.item_no, row.unit_price.toNumber()),
        id: row.id,
        taxRate: Number(row.tax_rate),
        ...(index === 2 ? last : {}),
      }));
    await replaceLines(orderId, taskId, lines({ taxRate: 20 }));
    const refused = await regenerate(draft.body.id as string).expect(409);
    expect(refused.body).toMatchObject({ code: CODE, currentGross: '823.00' });

    await resolve(orderId, { mode: 'LIMIT_TO_APPROVED' }).expect(201);
    const restored = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { id: rows[2].id },
    });
    expect(Number(restored.tax_rate)).toBe(0);
    // The reason was dropped with the rate change and is asked for again.
    await replaceLines(orderId, taskId, lines(zero));
    const rebuilt = await regenerate(draft.body.id as string).expect(200);
    expect(Number(rebuilt.body.total_gross)).toBeCloseTo(723);
  });

  it('stops completion and invoice draft after a declined version, also with a reason', async () => {
    const { orderId, taskId } = await declinedOrder();

    const refused = await finish(orderId, taskId).expect(409);
    expect(refused.body).toMatchObject({
      code: CODE,
      approvedGross: '323.88',
      currentGross: '611.88',
      declined: 'true',
    });
    await finish(orderId, taskId, {
      estimateOverrideReason: 'Kunde ist informiert',
    }).expect(409);
    expect(await statusOf(orderId)).not.toBe('COMPLETED');

    // The draft of an order that is already completed is stopped the same way.
    await prisma.workshopTask.updateMany({
      where: { id: taskId },
      data: { status: 'DONE' },
    });
    await prisma.workshopOrder.updateMany({
      where: { id: orderId },
      data: { status: 'COMPLETED' },
    });
    const draft = await draftInvoice(orderId, {
      estimateOverrideReason: 'Kunde ist informiert',
    }).expect(409);
    expect(draft.body.code).toBe(CODE);
  });

  /** A completed order with its draft, over the approved line only. */
  async function draftedOrder() {
    const seeded = await approvedOrder();
    await finish(seeded.orderId, seeded.taskId).expect(200);
    const created = await draftInvoice(seeded.orderId).expect(201);
    return { ...seeded, invoiceId: created.body.id as string };
  }

  const regenerate = (invoiceId: string) =>
    api().patch(`/api/invoices/${invoiceId}/regenerate`).set(admin());
  const issue = (invoiceId: string) =>
    api().patch(`/api/invoices/${invoiceId}/issue`).set(admin());

  it('refuses to regenerate a draft over added work until it is settled', async () => {
    const { orderId, taskId, invoiceId } = await draftedOrder();
    await addExtra(orderId, taskId, 240);

    const refused = await regenerate(invoiceId).expect(409);
    expect(refused.body).toMatchObject({ code: CODE, declined: 'false' });

    await resolve(orderId, { mode: 'LIMIT_TO_APPROVED' }).expect(201);
    const rebuilt = await regenerate(invoiceId).expect(200);
    expect(Number(rebuilt.body.total_gross)).toBeCloseTo(323.88);
  });

  it('refuses to issue a draft after a version declined later', async () => {
    const { orderId, taskId } = await approvedOrder();
    // Version 2 goes out while the order is open and is answered only after the draft exists.
    await api()
      .post(`/api/workshop/orders/${orderId}/estimates/revisions`)
      .set(admin())
      .expect(201);
    const revision = await prisma.workshopEstimateVersion.findFirstOrThrow({
      where: { estimate: { workshop_order_id: orderId }, version: 2 },
    });
    await api()
      .post(`/api/workshop/estimates/${revision.id}/send`)
      .set(admin())
      .expect(200);
    await finish(orderId, taskId).expect(200);
    const created = await draftInvoice(orderId).expect(201);
    const invoiceId = created.body.id as string;
    // The lines stay as drafted, so only the decline stands between the draft and the invoice.
    await api()
      .post(`/api/workshop/estimates/${revision.id}/approve-advisor`)
      .set(admin())
      .send({
        decision: 'DECLINED',
        channel: 'PHONE',
        amount_quoted_gross: '323.88',
        note: 'Telefonisch abgelehnt.',
      })
      .expect(201);

    const refused = await issue(invoiceId).expect(409);
    expect(refused.body).toMatchObject({ code: CODE, declined: 'true' });

    await resolve(orderId, consent('323.88')).expect(201);
    await issue(invoiceId).expect(200);
  });

  it('refuses the invoice draft of a completed order for new work and from the threshold', async () => {
    const newWork = await approvedOrder();
    await finish(newWork.orderId, newWork.taskId).expect(200);
    await addExtra(newWork.orderId, newWork.taskId, 5);
    expect((await draftInvoice(newWork.orderId).expect(409)).body.code).toBe(
      CODE,
    );

    const dearer = await approvedOrder(100, '120.00');
    await finish(dearer.orderId, dearer.taskId).expect(200);
    const [line] = await currentLines(dearer.taskId);
    await replaceLines(dearer.orderId, dearer.taskId, [
      { ...line, unitPrice: 110 },
    ]);
    expect((await draftInvoice(dearer.orderId).expect(409)).body.code).toBe(
      CODE,
    );
  });

  /** A catalog article with `onHand` pieces in a bin of the main site. */
  async function stockedPart(onHand: number) {
    const stamp = randomUUID().slice(0, 8);
    const siteId = await resolveTestMainSiteId(base, tenantId);
    const bin = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: siteId,
        code: `EW-BIN-${stamp}`,
        name: 'Extra work bin',
        type: 'bin',
      },
    });
    const item = await prisma.catalogItem.create({
      data: {
        tenant_id: tenantId,
        sku: `EW-SKU-${stamp}`,
        name: 'Brake pad',
        cost_price: 10,
        retail_price: 100,
      },
    });
    await prisma.inventoryStock.create({
      data: {
        tenant_id: tenantId,
        catalog_item_id: item.id,
        site_id: siteId,
        location_id: bin.id,
        quantity_on_hand: onHand,
        quantity_reserved: 0,
      },
    });
    return item.id;
  }

  const partLine = (catalogItemId: string, qty: number) => ({
    type: 'PART' as const,
    itemNo: 'EW-PART',
    description: 'Brake pad',
    qty,
    unitPrice: 100,
    catalogItemId,
  });

  async function reservedOf(catalogItemId: string): Promise<number> {
    const stock = await prisma.inventoryStock.findFirstOrThrow({
      where: { catalog_item_id: catalogItemId },
    });
    return Number(stock.quantity_reserved);
  }

  /** A part line approved with 1 piece that grew to `qty` afterwards. */
  async function grownPartOrder(catalogItemId: string, qty: number) {
    const { orderId, taskId } = await createOrderWithTask({
      app,
      prisma,
      headers: admin(),
      tenantId,
      customerId,
    });
    await replaceLines(orderId, taskId, [partLine(catalogItemId, 1)]);
    const created = await api()
      .post(`/api/workshop/orders/${orderId}/estimates`)
      .set(admin())
      .expect(201);
    await sendAndDecide(created.body.versions[0].id, 'APPROVED', '120.00');
    const line = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { workshop_task_id: taskId },
    });
    await replaceLines(orderId, taskId, [
      { ...partLine(catalogItemId, qty), id: line.id },
    ]);
    return { orderId, taskId, line };
  }

  it('gives back the surplus reservation of a part line that grew', async () => {
    const catalogItemId = await stockedPart(5);
    const { orderId, taskId, line } = await grownPartOrder(catalogItemId, 3);
    expect(await reservedOf(catalogItemId)).toBe(3);

    await resolve(orderId, { mode: 'LIMIT_TO_APPROVED' }).expect(201);

    expect(await reservedOf(catalogItemId)).toBe(1);
    const restored = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { id: line.id },
    });
    expect(restored.quantity.toNumber()).toBe(1);
    expect(restored.part_execution_status).toBe('PENDING_PICK');
  });

  it('releases the reservation of an added part line it removes', async () => {
    const catalogItemId = await stockedPart(5);
    const { orderId, taskId } = await approvedOrder();
    await replaceLines(orderId, taskId, [
      ...(await currentLines(taskId)),
      partLine(catalogItemId, 2),
    ]);
    expect(await reservedOf(catalogItemId)).toBe(2);

    await resolve(orderId, { mode: 'LIMIT_TO_APPROVED' }).expect(201);

    expect(await reservedOf(catalogItemId)).toBe(0);
    const active = await prisma.partsReservation.count({
      where: {
        workshop_task_line_item: { workshop_task_id: taskId },
        status: { not: 'CANCELLED' },
      },
    });
    expect(active).toBe(0);
  });

  /** AUT-4400: an approved order with an extra part of 2 pieces that is picked and issued. */
  async function issuedExtraPart() {
    const catalogItemId = await stockedPart(5);
    const { orderId, taskId } = await approvedOrder();
    await replaceLines(orderId, taskId, [
      ...(await currentLines(taskId)),
      partLine(catalogItemId, 2),
    ]);
    const line = await issueLine(orderId, taskId);
    return { orderId, taskId, lineId: line.id, catalogItemId };
  }

  /** Picks the part line of the task into a new job tote and issues it. */
  async function issueLine(orderId: string, taskId: string) {
    const line = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { workshop_task_id: taskId, type: 'PART' },
    });
    const tote = await prisma.storageLocation.create({
      data: {
        tenant_id: tenantId,
        site_id: await resolveTestMainSiteId(base, tenantId),
        code: `EW-TOTE-${randomUUID().slice(0, 8)}`,
        name: 'Job tote',
        type: 'staging_tote',
      },
    });
    await api()
      .post(`/api/workshop/orders/${orderId}/pick-parts`)
      .set(admin())
      .send({
        destinationLocationId: tote.id,
        items: [
          {
            workshopTaskLineItemId: line.id,
            quantity: line.quantity.toNumber(),
          },
        ],
      })
      .expect(201);
    await api()
      .post(
        `/api/workshop/orders/${orderId}/tasks/${taskId}/line-items/${line.id}/issue`,
      )
      .set(admin())
      .expect(200);
    return line;
  }

  const issuedOf = (orderId: string) =>
    api()
      .get(`/api/workshop/orders/${orderId}/extra-work-resolution`)
      .set(admin());

  /** Everything that says what left the shelf and at which cost. */
  async function stockStateOf(catalogItemId: string, lineId: string) {
    return {
      stock: await prisma.inventoryStock.findMany({
        where: { catalog_item_id: catalogItemId },
        orderBy: { id: 'asc' },
        select: { quantity_on_hand: true, quantity_reserved: true },
      }),
      bookings: await prisma.inventoryTransaction.findMany({
        where: { item_id: catalogItemId },
        orderBy: { id: 'asc' },
        select: { quantity: true, type: true, cost_basis: true },
      }),
      reservations: await prisma.partsReservation.findMany({
        where: { workshop_task_line_item_id: lineId },
        orderBy: { id: 'asc' },
        select: { status: true, quantity: true, quantity_consumed: true },
      }),
    };
  }

  async function withSplitInvoicing(run: () => Promise<void>) {
    const set = (split_invoicing_enabled: boolean) =>
      prisma.financeSettings.updateMany({
        where: { tenant_id: tenantId },
        data: { split_invoicing_enabled },
      });
    await set(true);
    try {
      await run();
    } finally {
      await set(false);
    }
  }

  const moveBody = (bearer: 'GOODWILL' | 'INTERNAL') => ({
    mode: 'LIMIT_TO_APPROVED',
    issued_lines_bearer: bearer,
    reason: 'Teil auf Werkstattkosten',
  });

  it('moves an issued extra part to internal cost, keeps stock and invoices the approved amount (AUT-4400)', async () => {
    await withSplitInvoicing(async () => {
      const { orderId, taskId, lineId, catalogItemId } =
        await issuedExtraPart();
      const issued = await issuedOf(orderId).expect(200);
      expect(issued.body).toEqual({
        split_invoicing_enabled: true,
        goodwill_payer_configured: false,
        issued_lines: [
          {
            line_id: lineId,
            task_id: taskId,
            description: 'Brake pad',
            movable: true,
          },
        ],
      });
      // Without a bearer the issued line still cannot be removed.
      const blocked = await resolve(orderId, {
        mode: 'LIMIT_TO_APPROVED',
      }).expect(409);
      expect(blocked.body.code).toBe(
        'WORKSHOP_LINE_CONSUMED_PARTS_MUST_BE_UNDONE',
      );
      await resolve(orderId, {
        mode: 'LIMIT_TO_APPROVED',
        issued_lines_bearer: 'INTERNAL',
      }).expect(400);
      const before = await stockStateOf(catalogItemId, lineId);

      const resolved = await resolve(orderId, moveBody('INTERNAL')).expect(201);

      expect(resolved.body.total_gross).toBe('323.88');
      expect(await stockStateOf(catalogItemId, lineId)).toEqual(before);
      const line = await prisma.workshopTaskLineItem.findFirstOrThrow({
        where: { id: lineId },
      });
      expect(line.cost_bearer).toBe('INTERNAL');
      expect(line.quantity.toNumber()).toBe(2);
      const entry = await protocolOf(orderId);
      expect(entry.actor_user_id).toEqual(expect.any(String));
      expect(entry.diff).toMatchObject({
        moved_lines: { before: null, after: ['Brake pad'] },
        moved_to_cost_bearer: { before: null, after: 'INTERNAL' },
        move_reason: { before: null, after: 'Teil auf Werkstattkosten' },
      });
      expect((await issuedOf(orderId).expect(200)).body.issued_lines).toEqual(
        [],
      );
      expect(await finishAndInvoice(orderId, taskId)).toBe('323.88');
    });
  });

  /** A company as the goodwill payer of every brand, for the length of `run`. */
  async function withGoodwillPayer(run: (payerId: string) => Promise<void>) {
    const payer = await prisma.customer.create({
      data: {
        tenant_id: tenantId,
        company_name: 'Importeur Muster GmbH',
        first_name: 'Muster',
        last_name: 'Importeur',
        email: `payer-${randomUUID()}@example.com`,
        type: 'COMPANY',
        address_street: 'Werkstraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
      },
    });
    await api()
      .put('/api/finance/cost-bearer-payers')
      .set(admin())
      .send({ cost_bearer: 'GOODWILL', payer_customer_id: payer.id })
      .expect(200);
    try {
      await run(payer.id);
    } finally {
      await prisma.costBearerPayer.deleteMany({
        where: { tenant_id: tenantId },
      });
    }
  }

  it('moves an issued extra part to goodwill and invoices the customer the approved amount (AUT-4400)', async () => {
    await withSplitInvoicing(async () => {
      await withGoodwillPayer(async (payerId) => {
        const { orderId, taskId, lineId } = await issuedExtraPart();
        expect((await issuedOf(orderId).expect(200)).body).toMatchObject({
          goodwill_payer_configured: true,
        });

        const resolved = await resolve(orderId, moveBody('GOODWILL')).expect(
          201,
        );

        expect(resolved.body.total_gross).toBe('323.88');
        const line = await prisma.workshopTaskLineItem.findFirstOrThrow({
          where: { id: lineId },
        });
        expect(line.cost_bearer).toBe('GOODWILL');
        await finish(orderId, taskId).expect(200);
        await draftInvoice(orderId).expect(201);
        const invoices = await prisma.invoice.findMany({
          where: { workshop_order_id: orderId },
          select: { cost_bearer: true, customer_id: true, total_gross: true },
        });
        const totalOf = (bearer: string) =>
          invoices
            .find((invoice) => invoice.cost_bearer === bearer)
            ?.total_gross.toFixed(2);
        expect(totalOf('CUSTOMER')).toBe('323.88');
        expect(totalOf('GOODWILL')).toBe('240.00');
        expect(invoices).toContainEqual(
          expect.objectContaining({ customer_id: payerId }),
        );
      });
    });
  });

  it('refuses goodwill without a payer and changes nothing (AUT-4400)', async () => {
    await withSplitInvoicing(async () => {
      const { orderId, lineId } = await issuedExtraPart();
      expect((await issuedOf(orderId).expect(200)).body).toMatchObject({
        goodwill_payer_configured: false,
      });

      const refused = await resolve(orderId, moveBody('GOODWILL')).expect(409);

      expect(refused.body.code).toBe('COST_BEARER_PAYER_MISSING');
      const line = await prisma.workshopTaskLineItem.findFirstOrThrow({
        where: { id: lineId },
      });
      expect(line.cost_bearer).toBeNull();
    });
  });

  it('refuses to move an issued part while split invoicing is off and changes nothing (AUT-4400)', async () => {
    const { orderId, lineId } = await issuedExtraPart();
    expect((await issuedOf(orderId).expect(200)).body).toMatchObject({
      split_invoicing_enabled: false,
      issued_lines: [{ line_id: lineId, movable: true }],
    });

    const refused = await resolve(orderId, moveBody('INTERNAL')).expect(409);

    expect(refused.body.code).toBe('SPLIT_INVOICING_DISABLED');
    const line = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { id: lineId },
    });
    expect(line.cost_bearer).toBeNull();
  });

  it('refuses to limit a billed extra part onto another cost bearer (AUT-4050)', async () => {
    await withSplitInvoicing(async () => {
      const { orderId, taskId, lineId } = await issuedExtraPart();
      await resolve(orderId, consent('563.88')).expect(201);
      await finish(orderId, taskId).expect(200);
      await draftInvoice(orderId).expect(201);
      const invoice = await prisma.invoice.findFirstOrThrow({
        where: { workshop_order_id: orderId },
      });
      await issue(invoice.id).expect(200);
      await api()
        .post(`/api/workshop/orders/${orderId}/supplementary-billing`)
        .set(admin())
        .expect(200);
      const rows = await prisma.workshopTaskLineItem.findMany({
        where: { workshop_task_id: taskId },
        orderBy: { createdAt: 'asc' },
      });
      await replaceLines(orderId, taskId, [
        ...rows.map((row) => ({
          id: row.id,
          type: row.type as Line['type'],
          itemNo: row.item_no,
          description: row.description,
          qty: row.quantity.toNumber(),
          unitPrice: row.unit_price.toNumber(),
          ...(row.catalog_item_id
            ? { catalogItemId: row.catalog_item_id }
            : {}),
        })),
        labor('LAB-NEW', 200),
      ]);
      expect((await issuedOf(orderId).expect(200)).body.issued_lines).toEqual([
        expect.objectContaining({ line_id: lineId, movable: false }),
      ]);

      const refused = await resolve(orderId, moveBody('INTERNAL')).expect(409);

      expect(refused.body.code).toBe(
        'WORKSHOP_LINE_BILLED_CREDIT_NOTE_REQUIRED',
      );
      const line = await prisma.workshopTaskLineItem.findFirstOrThrow({
        where: { id: lineId },
      });
      expect(line.cost_bearer).toBeNull();
    });
  });

  it('names an issued approved line that grew as not movable (AUT-4400)', async () => {
    const catalogItemId = await stockedPart(5);
    const { orderId, taskId, line } = await grownPartOrder(catalogItemId, 2);
    await issueLine(orderId, taskId);

    expect((await issuedOf(orderId).expect(200)).body.issued_lines).toEqual([
      expect.objectContaining({ line_id: line.id, movable: false }),
    ]);
  });

  it('limits to the approved amount: the declined line is removed, logged and never invoiced', async () => {
    const { orderId, taskId } = await declinedOrder();

    const resolved = await resolve(orderId, {
      mode: 'LIMIT_TO_APPROVED',
    }).expect(201);
    expect(resolved.body.total_gross).toBe('323.88');
    expect((await currentLines(taskId)).map((l) => l.itemNo)).toEqual([
      'LAB-BASE',
    ]);
    const entry = await protocolOf(orderId);
    expect(entry.actor_user_id).toEqual(expect.any(String));
    expect(entry.after).toMatchObject({
      mode: 'LIMIT_TO_APPROVED',
      total_gross_before: '611.88',
      total_gross: '323.88',
      removed_lines: ['LAB-EXTRA'],
    });

    expect(await finishAndInvoice(orderId, taskId)).toBe('323.88');
    expect(entry.changed_fields).toEqual([
      'extra_work_answer',
      'total_gross',
      'removed_lines',
    ]);
    expect(entry.diff).toMatchObject({
      extra_work_answer: { before: null, after: 'LIMIT_TO_APPROVED' },
      total_gross: { before: '611.88', after: '323.88' },
      removed_lines: { before: ['LAB-EXTRA'], after: [] },
    });
  });

  it('records the consent with name, time, channel and amount, and then invoices the full amount', async () => {
    const { orderId, taskId } = await declinedOrder();

    const wrongAmount = await resolve(orderId, consent('600.00')).expect(409);
    expect(wrongAmount.body.code).toBe(CODE);
    const early = await resolve(
      orderId,
      consent('611.88', new Date(Date.now() - 3_600_000)),
    ).expect(409);
    expect(early.body.code).toBe('WORKSHOP_ESTIMATE_CONSENT_TIME');
    await resolve(orderId, { mode: 'CUSTOMER_AGREED' }).expect(400);

    const answer = consent('611.88');
    await resolve(orderId, answer).expect(201);
    const entry = await protocolOf(orderId);
    expect(entry.after).toMatchObject({
      mode: 'CUSTOMER_AGREED',
      agreed_by_name: 'Erika Musterfrau',
      agreed_at: answer.agreed_at,
      channel: 'PHONE',
      amount_gross: '611.88',
    });
    await finish(orderId, taskId).expect(200);
    await draftInvoice(orderId).expect(201);
    expect(entry.changed_fields).toEqual([
      'extra_work_answer',
      'total_gross',
      'agreed_by_name',
      'agreed_at',
      'channel',
      'amount_gross',
    ]);
    expect(entry.diff).toMatchObject({
      agreed_by_name: { before: null, after: 'Erika Musterfrau' },
      channel: { before: null, after: 'PHONE' },
      amount_gross: { before: null, after: '611.88' },
    });
  });

  it('asks for new work below the threshold, and not once the notice says the customer agreed', async () => {
    const { orderId, taskId } = await approvedOrder();
    await addExtra(orderId, taskId, 10);

    const refused = await finish(orderId, taskId).expect(409);
    expect(refused.body).toMatchObject({ code: CODE, declined: 'false' });

    await api()
      .post(`/api/workshop/orders/${orderId}/overrun/notify`)
      .set(admin())
      .send({
        channel: 'PHONE',
        amount_quoted_gross: '335.88',
        customer_reaction: 'AGREED',
        note: 'Kunde stimmt zu.',
      })
      .expect(201);
    await finish(orderId, taskId).expect(200);
    await draftInvoice(orderId).expect(201);
  });

  it('asks from exactly 10 % above the approval, not below', async () => {
    const below = await approvedOrder(100, '120.00');
    const at = await approvedOrder(100, '120.00');
    for (const [order, net] of [
      [below, 109.99],
      [at, 110],
    ] as const) {
      const [line] = await currentLines(order.taskId);
      await replaceLines(order.orderId, order.taskId, [
        { ...line, unitPrice: net },
      ]);
    }

    await finish(below.orderId, below.taskId).expect(200);
    const refused = await finish(at.orderId, at.taskId).expect(409);
    expect(refused.body).toMatchObject({
      code: CODE,
      currentGross: '132.00',
    });
  });

  it('limits a more expensive approved line back to the approved price', async () => {
    const { orderId, taskId } = await approvedOrder(100, '120.00');
    const [line] = await currentLines(taskId);
    await replaceLines(orderId, taskId, [{ ...line, unitPrice: 150 }]);

    await resolve(orderId, { mode: 'LIMIT_TO_APPROVED' }).expect(201);
    expect((await currentLines(taskId))[0].unitPrice).toBe(100);
    await finish(orderId, taskId).expect(200);
  });

  it('keeps the order open when the mechanic finishes the last task from the queue', async () => {
    const { orderId, taskId } = await declinedOrder();
    await prisma.workshopOrder.updateMany({
      where: { id: orderId },
      data: { mechanic_id: mechanicId, status: 'IN_PROGRESS' },
    });

    const refused = await api()
      .post(`/api/mechanic/tasks/${taskId}/complete`)
      .set('Authorization', techToken)
      .expect(409);
    expect(refused.body.code).toBe(CODE);
    expect(await statusOf(orderId)).toBe('IN_PROGRESS');
  });

  it('refuses the resolution for TECH (403) and for an order of another tenant (404)', async () => {
    const { orderId } = await declinedOrder();
    await api()
      .post(`/api/workshop/orders/${orderId}/extra-work-resolution`)
      .set('Authorization', techToken)
      .send({ mode: 'LIMIT_TO_APPROVED' })
      .expect(403);
    await api()
      .get(`/api/workshop/orders/${orderId}/extra-work-resolution`)
      .set('Authorization', techToken)
      .expect(403);

    const other = await createTestTenant(base, 'aut-3871-other');
    try {
      await api()
        .post(`/api/workshop/orders/${orderId}/extra-work-resolution`)
        .set(
          'Authorization',
          `Bearer ${createTestAuthToken(app.get(AuthService), other)}`,
        )
        .send({ mode: 'LIMIT_TO_APPROVED' })
        .expect(404);
      await api()
        .get(`/api/workshop/orders/${orderId}/extra-work-resolution`)
        .set(
          'Authorization',
          `Bearer ${createTestAuthToken(app.get(AuthService), other)}`,
        )
        .expect(404);
    } finally {
      await cleanupTestTenantGraph(base, other.tenantId);
    }
  });

  it('defaults to 10 %, accepts 0 to 10 in the settings and then asks from that value', async () => {
    const initial = await api()
      .get('/api/finance/settings')
      .set(admin())
      .expect(200);
    expect(Number(initial.body.estimate_overrun_threshold_pct)).toBe(10);
    const patch = (value: number) =>
      api()
        .patch('/api/finance/settings')
        .set(admin())
        .send({ estimate_overrun_threshold_pct: value });
    await patch(10.5).expect(400);
    await patch(-1).expect(400);
    await api()
      .patch('/api/finance/settings')
      .set('Authorization', techToken)
      .send({ estimate_overrun_threshold_pct: 5 })
      .expect(403);
    try {
      await patch(5).expect(200);
      const { orderId, taskId } = await approvedOrder(100, '120.00');
      const [line] = await currentLines(taskId);
      await replaceLines(orderId, taskId, [{ ...line, unitPrice: 105 }]);
      await finish(orderId, taskId).expect(409);
    } finally {
      await patch(10).expect(200);
    }
  });

  it('migration moves only the old default 15 to 10 and keeps an own value', async () => {
    const sql = readFileSync(
      join(
        process.cwd(),
        'prisma/migrations/20261223200000_aut3871_overrun_threshold_default_10/migration.sql',
      ),
      'utf8',
    );
    const update = sql.slice(sql.indexOf('UPDATE'));
    const rollback = new Error('rollback');
    const seen: number[] = [];
    const migrate = runWithTenantContext(tenantId, () =>
      base.$transaction(async (tx) => {
        for (const value of [15, 25]) {
          await tx.financeSettings.updateMany({
            where: { tenant_id: tenantId },
            data: { estimate_overrun_threshold_pct: value },
          });
          await tx.$executeRawUnsafe(update);
          const row = await tx.financeSettings.findFirstOrThrow({
            where: { tenant_id: tenantId },
          });
          seen.push(row.estimate_overrun_threshold_pct.toNumber());
        }
        throw rollback;
      }),
    );
    await expect(migrate).rejects.toBe(rollback);
    expect(seen).toEqual([10, 25]);
  });
});
