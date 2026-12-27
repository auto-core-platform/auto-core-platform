import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { TenantMemberRole, TransactionType } from '@prisma/client';
import { AuthService } from '../src/auth/auth.service.js';
import { AtpService } from '../src/inventory/atp.service.js';
import { LedgerService } from '../src/inventory/ledger.service.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { SalesPickService } from '../src/sales/sales-order/sales-pick.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import {
  createPickBin,
  createStockedPart,
  salesPickFixtures,
} from './helpers/sales-pick-fixtures.js';
import {
  activateTestSite,
  createRoleBearer,
  runInTestSession,
  teardownTestSuite,
} from './helpers/role-session.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';

describe('Sales picks on the KOM pick location (AUT-1203, e2e)', () => {
  let app: INestApplication;
  let prisma: PrismaService;
  let ledger: LedgerService;
  let picks: SalesPickService;
  let atp: AtpService;
  let tenant: TestTenantResult;
  let token: string;
  let siteId: string;
  let binR12: string;
  let binR13: string;
  let itemId = '';
  let customerId: string;

  const tenantPrisma = () => createTenantAwarePrisma(prisma, tenant.tenantId);
  const inSession = <T>(fn: () => T) => runInTestSession(tenant, siteId, fn);
  const api = (bearer = token) => ({
    post: (path: string) =>
      request(app.getHttpServer())
        .post(`/api${path}`)
        .set('Authorization', `Bearer ${bearer}`),
    patch: (path: string) =>
      request(app.getHttpServer())
        .patch(`/api${path}`)
        .set('Authorization', `Bearer ${bearer}`),
    del: (path: string) =>
      request(app.getHttpServer())
        .delete(`/api${path}`)
        .set('Authorization', `Bearer ${bearer}`),
    get: (path: string) =>
      request(app.getHttpServer())
        .get(`/api${path}`)
        .set('Authorization', `Bearer ${bearer}`),
  });

  const { stockAt, komId, createOrder } = salesPickFixtures({
    tenantPrisma,
    siteId: () => siteId,
    itemId: () => itemId,
    customerId: () => customerId,
    post: (path) => api().post(path),
  });

  const lineBody = (
    id: string,
    quantity: number,
    overrides: Record<string, unknown> = {},
  ) => ({
    id,
    catalog_item_id: itemId,
    description: 'Pick part',
    quantity,
    unit_price: 10,
    tax_rate: 20,
    ...overrides,
  });

  async function createTwoPickedLines() {
    const created = await createOrder(2, 1);
    await pick(created.orderId, created.itemIds[0], 2);
    await pick(created.orderId, created.itemIds[1], 1);
    return created;
  }

  const expectAllBackInR12 = async () => {
    expect(await stockAt(await komId())).toEqual({ onHand: 0, reserved: 0 });
    expect(await stockAt(binR12)).toEqual({ onHand: 5, reserved: 0 });
  };

  const pick = (orderId: string, itemRowId: string, quantity: number) =>
    inSession(() => picks.pick({ orderId, itemId: itemRowId, quantity }));

  const integrity = () =>
    inSession(async () => [
      await ledger.verifyLedgerIntegrity(itemId, binR12),
      await ledger.verifyLedgerIntegrity(itemId, binR13),
      await ledger.verifyLedgerIntegrity(itemId, await komId()),
    ]);

  beforeAll(async () => {
    app = await createE2eApp();
    prisma = app.get(PrismaService);
    ledger = app.get(LedgerService);
    picks = app.get(SalesPickService);
    atp = app.get(AtpService);
    tenant = await createTestTenant(prisma, 'aut1203');
    token = createTestAuthToken(app.get(AuthService), tenant);
    siteId = await resolveTestMainSiteId(prisma, tenant.tenantId);
    await activateTestSite(prisma, tenant, siteId);
    const bin = (code: string) =>
      createPickBin(tenantPrisma(), tenant.tenantId, siteId, code);
    binR12 = await bin('R-12');
    binR13 = await bin('R-13');
    customerId = (
      await tenantPrisma().customer.create({
        data: {
          tenant_id: tenant.tenantId,
          first_name: 'Max',
          last_name: 'Mustermann',
          type: 'PRIVATE',
        },
      })
    ).id;
  });

  afterAll(async () => {
    await teardownTestSuite(app, prisma, tenant);
  });

  /** A fresh article per test (its ledger starts clean) with 5 units in R-12. */
  beforeEach(async () => {
    itemId = await createStockedPart({
      tenantPrisma: tenantPrisma(),
      tenantId: tenant.tenantId,
      ledger,
      inSession,
      binId: binR12,
      skuPrefix: 'AUT1203',
    });
  });

  it('picks 3 units from R-12 onto KOM with 3 reserved and one pick row (scenario 1)', async () => {
    const { orderId, itemIds } = await createOrder(3);

    const result = await pick(orderId, itemIds[0], 3);

    expect(result.pickedQuantity).toBe('3');
    expect(await stockAt(binR12)).toEqual({ onHand: 2, reserved: 0 });
    expect(await stockAt(await komId())).toEqual({ onHand: 3, reserved: 3 });
    const rows = await tenantPrisma().salesOrderItemPick.findMany({
      where: { sales_order_item_id: itemIds[0] },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      source_location_id: binR12,
      pick_location_id: await komId(),
    });
    expect(Number(rows[0].quantity)).toBe(3);

    // Anti-criterion: no staging tote, KOM is a system bin.
    const kom = await tenantPrisma().storageLocation.findFirstOrThrow({
      where: { site_id: siteId, code: 'KOM' },
    });
    expect(kom).toMatchObject({ type: 'bin', is_system: true });
    // Anti-criterion: the ledger stays consistent and reservations reconcile.
    expect(await integrity()).toEqual([true, true, true]);
    await expect(
      inSession(async () =>
        atp.reconcileStock(
          (
            await tenantPrisma().inventoryStock.findFirstOrThrow({
              where: { catalog_item_id: itemId, location_id: await komId() },
            })
          ).id,
        ),
      ),
    ).resolves.toBeUndefined();

    const detail = await api().get(`/sales-orders/${orderId}`).expect(200);
    expect(detail.body.items[0].picked_quantity).toBe('3');
  });

  it('keeps picked units away from another order (scenario 2)', async () => {
    const first = await createOrder(3);
    await pick(first.orderId, first.itemIds[0], 3);
    const second = await createOrder(3);

    const refused = await inSession(() =>
      picks.pick({
        orderId: second.orderId,
        itemId: second.itemIds[0],
        quantity: 3,
      }),
    ).catch((error: { getResponse?: () => { code?: string } }) => error);
    expect(
      (refused as { getResponse: () => { code: string } }).getResponse().code,
    ).toBe('SALES_PICK_INSUFFICIENT_AVAILABLE');
    expect(await stockAt(binR12)).toEqual({ onHand: 2, reserved: 0 });

    await pick(second.orderId, second.itemIds[0], 2);
    expect(await stockAt(await komId())).toEqual({ onHand: 5, reserved: 5 });
  });

  it('refuses more than the ordered quantity', async () => {
    const { orderId, itemIds } = await createOrder(2);
    const tooMany = await pick(orderId, itemIds[0], 3).catch((e) => e);
    expect(tooMany.getResponse().code).toBe('SALES_PICK_EXCEEDS_LINE');
    expect(await stockAt(binR12)).toEqual({ onHand: 5, reserved: 0 });
  });

  it('"Kommissionierung zurücksetzen" returns stock to R-12 and clears the KOM reservation (scenario 3)', async () => {
    const { orderId, itemIds } = await createOrder(3);
    await pick(orderId, itemIds[0], 3);

    const res = await api()
      .post(`/sales-orders/${orderId}/release-picks`)
      .send({})
      .expect(201);

    expect(res.body.released_quantity).toBe('3');
    expect(await stockAt(binR12)).toEqual({ onHand: 5, reserved: 0 });
    expect(await stockAt(await komId())).toEqual({ onHand: 0, reserved: 0 });
    const detail = await api().get(`/sales-orders/${orderId}`).expect(200);
    expect(detail.body.items[0].picked_quantity).toBe('0');
    expect(await integrity()).toEqual([true, true, true]);
  });

  it('releases only the chosen line', async () => {
    const { orderId, itemIds } = await createTwoPickedLines();

    await api()
      .post(`/sales-orders/${orderId}/release-picks`)
      .send({ item_id: itemIds[1] })
      .expect(201);

    expect(await stockAt(await komId())).toEqual({ onHand: 2, reserved: 2 });
    expect(await stockAt(binR12)).toEqual({ onHand: 3, reserved: 0 });
  });

  it('AUT-3372: "Bereitgelegt" picks the line once, also when clicked twice at the same time', async () => {
    const { orderId, itemIds } = await createOrder(3);
    const click = () =>
      api().post(`/sales-orders/${orderId}/picks`).send({ item_id: itemIds[0] });

    const results = await Promise.all([click(), click()]);

    expect(results.map((r) => r.status)).toEqual([204, 204]);
    expect(await stockAt(await komId())).toEqual({ onHand: 3, reserved: 3 });
    expect(await stockAt(binR12)).toEqual({ onHand: 2, reserved: 0 });
    expect(await integrity()).toEqual([true, true, true]);
  });

  it('AUT-3372: "Alles bereitgelegt" picks every article line, or nothing when stock is short', async () => {
    const short = await createOrder(2, 4);
    const refused = await api()
      .post(`/sales-orders/${short.orderId}/picks`)
      .send({});
    expect(refused.status).toBe(422);
    expect(refused.body.code).toBe('SALES_PICK_INSUFFICIENT_AVAILABLE');
    expect(await stockAt(binR12)).toEqual({ onHand: 5, reserved: 0 });

    const { orderId } = await createOrder(2, 1);
    await api().post(`/sales-orders/${orderId}/picks`).send({}).expect(204);
    expect(await stockAt(await komId())).toEqual({ onHand: 3, reserved: 3 });
    expect(await integrity()).toEqual([true, true, true]);
  });

  it('AUT-3372: picking is refused for a foreign tenant, an unknown line and a mechanic', async () => {
    const { orderId } = await createOrder(2);
    const other = await createTestTenant(prisma, 'aut3372-other');
    const foreign = createTestAuthToken(app.get(AuthService), other);
    const mechanic = await createRoleBearer(
      app,
      prisma,
      tenant,
      siteId,
      TenantMemberRole.TECH,
    );

    await api(foreign).post(`/sales-orders/${orderId}/picks`).send({}).expect(404);
    await api()
      .post(`/sales-orders/${orderId}/picks`)
      .send({ item_id: randomUUID() })
      .expect(404);
    await api(mechanic)
      .post(`/sales-orders/${orderId}/picks`)
      .send({})
      .expect(403);
    expect(await stockAt(binR12)).toEqual({ onHand: 5, reserved: 0 });
    await cleanupTestTenantGraph(prisma, other.tenantId);
  });

  it('releases the excess when a web edit lowers the line from 3 to 1 (scenario 4)', async () => {
    const { orderId, itemIds } = await createOrder(3);
    await pick(orderId, itemIds[0], 3);

    await api()
      .patch(`/sales-orders/${orderId}`)
      .send({
        items: [
          lineBody(itemIds[0], 1, {
            catalog_item_id: itemId,
            description: 'Pick part',
          }),
        ],
      })
      .expect(200);

    expect(await stockAt(await komId())).toEqual({ onHand: 1, reserved: 1 });
    expect(await stockAt(binR12)).toEqual({ onHand: 4, reserved: 0 });
    expect(await integrity()).toEqual([true, true, true]);
  });

  it('releases the picks of a deleted line and of a deleted order', async () => {
    const { orderId, itemIds } = await createTwoPickedLines();

    await api()
      .patch(`/sales-orders/${orderId}`)
      .send({
        items: [
          lineBody(itemIds[1], 1, {
            catalog_item_id: itemId,
            description: 'Extra 0',
          }),
        ],
      })
      .expect(200);
    expect(await stockAt(await komId())).toEqual({ onHand: 1, reserved: 1 });

    await api().del(`/sales-orders/${orderId}`).expect(200);
    await expectAllBackInR12();
    expect(await integrity()).toEqual([true, true, true]);
  });

  it('releases all picks of a line whose article is replaced', async () => {
    const { orderId, itemIds } = await createOrder(2);
    await pick(orderId, itemIds[0], 2);
    const other = await tenantPrisma().catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: `AUT1203-${randomUUID().slice(0, 8)}`,
        name: 'Other part',
        cost_price: 1,
        retail_price: 2,
      },
    });

    await api()
      .patch(`/sales-orders/${orderId}`)
      .send({
        items: [
          lineBody(itemIds[0], 2, {
            catalog_item_id: other.id,
            description: 'Other part',
          }),
        ],
      })
      .expect(200);

    await expectAllBackInR12();
  });

  it('takes the default bin first, then the bin with the most free stock', async () => {
    await inSession(() =>
      ledger.recordTransactions([
        {
          itemId,
          locationId: binR13,
          quantity: 4,
          type: TransactionType.PURCHASE_RECEIPT,
          referenceId: `aut1203-${randomUUID()}`,
          costBasis: 4.5,
        },
      ]),
    );
    const { orderId, itemIds } = await createOrder(6);

    await pick(orderId, itemIds[0], 6);

    // R-12 holds 5 (most free), R-13 holds 4: 5 + 1.
    expect(await stockAt(binR12)).toEqual({ onHand: 0, reserved: 0 });
    expect(await stockAt(binR13)).toEqual({ onHand: 3, reserved: 0 });
    const rows = await tenantPrisma().salesOrderItemPick.findMany({
      where: { sales_order_item_id: itemIds[0] },
    });
    expect(rows).toHaveLength(2);
    await api()
      .post(`/sales-orders/${orderId}/release-picks`)
      .send({})
      .expect(201);
    expect(await stockAt(binR13)).toEqual({ onHand: 4, reserved: 0 });
  });

  it.each<{ role: TenantMemberRole; status: number }>([
    { role: 'TECH', status: 403 },
    { role: 'SALES', status: 201 },
    { role: 'ADMIN', status: 201 },
    { role: 'OWNER', status: 201 },
  ])(
    'answers release-picks with $status for role $role',
    async ({ role, status }) => {
      const { orderId, itemIds } = await createOrder(1);
      await pick(orderId, itemIds[0], 1);
      const roleToken = await createRoleBearer(
        app,
        prisma,
        tenant,
        siteId,
        role,
      );

      await api(roleToken)
        .post(`/sales-orders/${orderId}/release-picks`)
        .send({})
        .expect(status);

      expect(await stockAt(binR12)).toEqual({
        onHand: status === 201 ? 5 : 4,
        reserved: 0,
      });
    },
  );

  describe('orders of another authorized site', () => {
    let siteBId: string;
    let bearerActiveOnB: string;

    beforeAll(async () => {
      const legalEntity = await tenantPrisma().legalEntity.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId },
      });
      siteBId = (
        await tenantPrisma().site.create({
          data: {
            tenant_id: tenant.tenantId,
            legal_entity_id: legalEntity.id,
            code: 'SITE-B',
            name: 'Site B',
            timezone: 'Europe/Vienna',
            slot_minutes: 30,
            holiday_country_iso: 'AT',
            is_active: true,
          },
        })
      ).id;
      const mainUser = await prisma.user.findFirstOrThrow({
        where: { firebaseUid: tenant.firebaseUid },
      });
      await tenantPrisma().siteMembership.create({
        data: {
          tenant_id: tenant.tenantId,
          user_id: mainUser.id,
          site_id: siteBId,
          is_active: true,
        },
      });
      // A member of both sites whose active site is B, while the orders live on the main site.
      bearerActiveOnB = await createRoleBearer(
        app,
        prisma,
        tenant,
        siteBId,
        TenantMemberRole.OWNER,
      );
      const userOnB = await prisma.user.findFirstOrThrow({
        where: {
          active_tenant_id: tenant.tenantId,
          active_site_id: siteBId,
        },
      });
      await tenantPrisma().siteMembership.create({
        data: {
          tenant_id: tenant.tenantId,
          user_id: userOnB.id,
          site_id: siteId,
          is_active: true,
        },
      });
    });

    it('resets, edits and deletes a picked order while another authorized site is active', async () => {
      const { orderId, itemIds } = await createOrder(3);
      await pick(orderId, itemIds[0], 3);

      const reset = await api(bearerActiveOnB)
        .post(`/sales-orders/${orderId}/release-picks`)
        .send({})
        .expect(201);
      expect(reset.body.released_quantity).toBe('3');
      await expectAllBackInR12();

      await pick(orderId, itemIds[0], 3);
      await api(bearerActiveOnB)
        .patch(`/sales-orders/${orderId}`)
        .send({ items: [lineBody(itemIds[0], 1)] })
        .expect(200);
      expect(await stockAt(await komId())).toEqual({ onHand: 1, reserved: 1 });

      await api(bearerActiveOnB).del(`/sales-orders/${orderId}`).expect(200);
      await expectAllBackInR12();
      expect(await integrity()).toEqual([true, true, true]);
    });

    it('AUT-3372: picks in the order\'s site while another authorized site is active', async () => {
      const { orderId } = await createOrder(2);

      await api(bearerActiveOnB)
        .post(`/sales-orders/${orderId}/picks`)
        .send({})
        .expect(204);

      expect(await stockAt(await komId())).toEqual({ onHand: 2, reserved: 2 });
      expect(await stockAt(binR12)).toEqual({ onHand: 3, reserved: 0 });
    });

    it('releases the picks of an order before it is retargeted to another site', async () => {
      const { orderId, itemIds } = await createOrder(3);
      await pick(orderId, itemIds[0], 3);

      const res = await api()
        .patch(`/sales-orders/${orderId}`)
        .send({ siteId: siteBId, expectedSiteId: siteId })
        .expect(200);

      expect(res.body.site_id).toBe(siteBId);
      await expectAllBackInR12();
      expect(
        await tenantPrisma().salesOrderItemPick.count({
          where: { sales_order_item_id: itemIds[0] },
        }),
      ).toBe(1);
      expect(await integrity()).toEqual([true, true, true]);
    });
  });
});
