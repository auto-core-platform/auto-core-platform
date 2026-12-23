import { INestApplication } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { SCOPE_CONTEXT_HEADER } from '../src/auth/scope-context/scope-context.constants.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { HANDOVER_TRACKING_SINCE } from '../src/workshop/workshop-board-pickup.helpers.js';
import {
  createCompletedWorkshopOrder,
  createWorkshopInvoicingSuite,
  disposeWorkshopInvoicingSuite,
} from './helpers/workshop-invoicing-suite.js';
import {
  cleanupTestTenantGraph,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';

const ORDERS = '/api/workshop/orders';
const READY = { readyForPickup: 'true' };

describe('Order list filter "ready for pickup" (AUT-2849 e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let authToken: string;
  let customerId: string;
  let legalEntityId: string;
  let foreign: TestTenantResult;

  beforeAll(async () => {
    ({
      app,
      basePrisma,
      prisma,
      tenantId,
      authToken,
      customerId,
      legalEntityId,
    } = await createWorkshopInvoicingSuite());
    foreign = await createTestTenant(basePrisma, 'wo-pickup-foreign');
  });

  afterAll(async () => {
    await cleanupTestTenantGraph(basePrisma, foreign.tenantId);
    await disposeWorkshopInvoicingSuite({ app, basePrisma, prisma, tenantId });
  });

  const api = () => request(app.getHttpServer());
  const auth = (req: request.Test, token = authToken) =>
    req.set('Authorization', `Bearer ${token}`);
  const createCompletedOrder = () =>
    createCompletedWorkshopOrder({ app, prisma, authToken, customerId });

  async function invoice(orderId: string) {
    const draft = await auth(api().post('/api/invoices/drafts'))
      .send({ workshopOrderId: orderId })
      .expect(201);
    await auth(api().patch(`/api/invoices/${draft.body.id}/issue`)).expect(200);
    return draft.body.id as string;
  }

  /** The ids the offset list, the cursor list and the capped count return for the filter. */
  async function ready(token = authToken) {
    const handshake = await auth(
      api().post('/api/auth/scope-context'),
      token,
    ).expect(200);
    const scope = handshake.body.scopeContext as string;
    const offset = await auth(api().get(ORDERS).query(READY), token).expect(
      200,
    );
    const cursor = await auth(
      api()
        .get(ORDERS)
        .query({ ...READY, pagination: 'cursor' }),
      token,
    )
      .set(SCOPE_CONTEXT_HEADER, scope)
      .expect(200);
    const counted = await auth(
      api().get(`${ORDERS}/capped-count`).query(READY),
      token,
    )
      .set(SCOPE_CONTEXT_HEADER, scope)
      .expect(200);
    const ids = (body: { data: { id: string }[] }) =>
      body.data.map((row) => row.id).sort();
    expect(ids(cursor.body)).toEqual(ids(offset.body));
    expect(offset.body.meta.total).toBe(offset.body.data.length);
    expect(counted.body.count).toBe(offset.body.data.length);
    return ids(offset.body);
  }

  it('is empty without finished orders', async () => {
    expect(await ready()).toEqual([]);
  });

  it('counts completed and invoiced cars until handover, only for this tenant and site', async () => {
    const completed = await createCompletedOrder();
    const invoiced = await createCompletedOrder();
    await invoice(invoiced);

    // An order invoiced before the handover could be recorded counts as collected.
    const legacy = await createCompletedOrder();
    const legacyInvoiceId = await invoice(legacy);
    const { snapshot } = await prisma.invoice.findFirstOrThrow({
      where: { id: legacyInvoiceId },
      select: { snapshot: true },
    });
    await prisma.invoice.update({
      where: { id: legacyInvoiceId },
      data: {
        snapshot: {
          ...(snapshot as Prisma.JsonObject),
          snapshot_created_at: new Date(
            HANDOVER_TRACKING_SINCE.getTime() - 1,
          ).toISOString(),
        },
      },
    });

    const elsewhere = await createCompletedOrder();
    const otherSite = await prisma.site.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: legalEntityId,
        code: 'PICKUP2',
        name: 'Second site',
        timezone: 'Europe/Vienna',
        slot_minutes: 30,
        holiday_country_iso: 'AT',
        is_active: true,
      },
    });
    await prisma.workshopOrder.update({
      where: { id: elsewhere },
      data: { site_id: otherSite.id },
    });

    expect(await ready()).toEqual([completed, invoiced].sort());
    expect(
      await ready(createTestAuthToken(app.get(AuthService), foreign)),
    ).toEqual([]);

    await auth(api().post(`${ORDERS}/${completed}/handover`)).expect(200);
    expect(await ready()).toEqual([invoiced]);
    await auth(api().post(`${ORDERS}/${invoiced}/handover`)).expect(200);
    expect(await ready()).toEqual([]);
  });

  it('refuses any other value', async () => {
    await auth(api().get(ORDERS).query({ readyForPickup: 'false' })).expect(
      400,
    );
  });
});
