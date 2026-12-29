import { readFileSync } from 'node:fs';
import { randomUUID } from 'node:crypto';
import { INestApplication } from '@nestjs/common';
import type { TenantMemberRole } from '@prisma/client';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import {
  LOANER_FEE_NOT_CUSTOMER_BORNE,
  LOANER_FEE_NOT_OPEN,
  LOANER_ORDER_CUSTOMER_MISMATCH,
  LOANER_ORDER_NOT_OPEN,
} from '../src/loaner-vehicles/loaner.constants.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  bootstrapE2eApp,
  deleteDocumentBrandRows,
} from './helpers/e2e-suite.js';
import { createRoleBearer } from './helpers/role-session.js';
import { seedReadySellerAndAccountingProfile } from './invoice-snapshot-v2-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';
import {
  cleanupTestTenantGraph,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  resolveTestMainSiteId,
  type TestTenantResult,
} from './tenant-test-utils.js';

const DAY_MS = 24 * 60 * 60 * 1000;
const DAILY_RATE_CENTS = 3900;

/** AUT-3985: loaner cost that is not on a workshop order is listed until invoiced or waived. */
describe('Open loaner cost (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let authService: AuthService;
  let tenant: TestTenantResult;
  let prisma: PrismaService;
  let authToken: string;
  let siteId: string;
  let customerId: string;
  let loanerVehicleId: string;

  beforeAll(async () => {
    // Issuing an invoice archives it: the suite runs with the archive fake.
    ({ app, basePrisma } = await bootstrapE2eApp());
    authService = app.get(AuthService);
  });

  beforeEach(async () => {
    tenant = await createTestTenant(basePrisma, 'loaner-fees');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    authToken = createTestAuthToken(authService, tenant);
    siteId = await resolveTestMainSiteId(basePrisma, tenant.tenantId);
    customerId = (await createCustomer('demo')).id;
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        make: 'Skoda',
        model: 'Fabia',
        year: 2022,
        plate: 'W-FEE1',
      },
    });
    const fleet = await api('post', '/api/workshop/loaner-vehicles')
      .send({
        vehicleId: vehicle.id,
        displayName: 'Pool Fabia',
        dailyRateCents: DAILY_RATE_CENTS,
      })
      .expect(201);
    loanerVehicleId = fleet.body.id;
  });

  afterEach(async () => {
    await deleteDocumentBrandRows(basePrisma, prisma, tenant.tenantId);
    await cleanupTestTenantGraph(basePrisma, tenant.tenantId).catch(
      () => undefined,
    );
  });

  afterAll(async () => {
    await teardownTestApp(app, basePrisma);
  });

  function api(
    method: 'get' | 'post' | 'put' | 'patch' | 'delete',
    path: string,
    token = authToken,
  ) {
    return request(app.getHttpServer())
      [method](path)
      .set('Authorization', `Bearer ${token}`);
  }

  function createCustomer(name: string) {
    return prisma.customer.create({
      data: {
        tenant_id: tenant.tenantId,
        first_name: name,
        last_name: 'customer',
        type: 'PRIVATE',
        address_street: 'Teststraße 1',
        address_zip: '1010',
        address_city: 'Wien',
        address_country: 'AT',
      },
    });
  }

  async function createOrder(
    status: 'IN_PROGRESS' | 'COMPLETED' | 'INVOICED' = 'IN_PROGRESS',
    owner = customerId,
  ) {
    const car = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        customer_id: owner,
        make: 'VW',
        model: 'Golf',
        year: 2020,
      },
    });
    return prisma.workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: siteId,
        customer_id: owner,
        vehicle_id: car.id,
        order_number: `WO-${randomUUID().slice(0, 8)}`,
        status,
      },
    });
  }

  /** Booked and handed over around "now", so the return bills one day. */
  async function handOver(overrides: Record<string, unknown> = {}) {
    const now = Date.now();
    const booking = await api('post', '/api/workshop/loaner-bookings')
      .send({
        loanerVehicleId,
        customerId,
        plannedFrom: new Date(now - 60_000).toISOString(),
        plannedTo: new Date(now + DAY_MS / 2).toISOString(),
        ...overrides,
      })
      .expect(201);
    await api(
      'post',
      `/api/workshop/loaner-bookings/${booking.body.id}/hand-over`,
    )
      .send({
        odometerOut: 1000,
        fuelOut: 80,
        driverLicenceChecked: true,
        drivers: [{ isCustomer: true, licenceNoExpiry: true }],
      })
      .expect(201);
    return booking.body.id as string;
  }

  function returnLoan(id: string, extra: Record<string, unknown> = {}) {
    return api('post', `/api/workshop/loaner-bookings/${id}/return`).send({
      odometerIn: 1100,
      fuelIn: 80,
      ...extra,
    });
  }

  async function openFees(token = authToken) {
    const response = await api(
      'get',
      '/api/workshop/loaner-fees',
      token,
    ).expect(200);
    return response.body.data as Array<{
      booking: { id: string };
      amountCents?: number;
      costBearer: string;
    }>;
  }

  const invoiceFee = (id: string, token = authToken) =>
    api('post', `/api/workshop/loaner-fees/${id}/invoice`, token);
  const waiveFee = (id: string, reason: string, token = authToken) =>
    api('post', `/api/workshop/loaner-fees/${id}/waive`, token).send({
      reason,
    });

  const setVehicleRate = (dailyRateCents: number) =>
    api('patch', `/api/workshop/loaner-vehicles/${loanerVehicleId}`)
      .send({ dailyRateCents })
      .expect(200);

  const preview = (id: string) =>
    api(
      'get',
      `/api/workshop/loaner-bookings/${id}/return-cost-preview`,
    ).expect(200);

  const booking = (id: string) =>
    api('get', `/api/workshop/loaner-bookings/${id}`).expect(200);

  it('keeps the agreed rate of a running loan when the vehicle rate changes', async () => {
    const id = await handOver();
    await setVehicleRate(9900);

    expect((await preview(id)).body).toMatchObject({
      dailyRateCents: DAILY_RATE_CENTS,
      suggestedCents: DAILY_RATE_CENTS,
    });
    expect((await booking(id)).body.dailyRateCents).toBe(DAILY_RATE_CENTS);
    await api('patch', `/api/workshop/loaner-bookings/${id}`)
      .send({ dailyRateCents: 100 })
      .expect(400);

    await returnLoan(id).expect(201);
    await expect(openFees()).resolves.toEqual([
      expect.objectContaining({ amountCents: DAILY_RATE_CENTS }),
    ]);
    // Only the new booking takes the new rate.
    const now = Date.now();
    const next = await api('post', '/api/workshop/loaner-bookings')
      .send({
        loanerVehicleId,
        customerId,
        plannedFrom: new Date(now + DAY_MS).toISOString(),
        plannedTo: new Date(now + 2 * DAY_MS).toISOString(),
      })
      .expect(201);
    expect(next.body.dailyRateCents).toBe(9900);
  });

  it('agrees a free loan with a reason at booking', async () => {
    const now = Date.now();
    const send = (extra: Record<string, unknown>) =>
      api('post', '/api/workshop/loaner-bookings').send({
        loanerVehicleId,
        customerId,
        plannedFrom: new Date(now - 60_000).toISOString(),
        plannedTo: new Date(now + DAY_MS / 2).toISOString(),
        ...extra,
      });
    const refused = await send({ dailyRateCents: 0 }).expect(400);
    expect(refused.body.code).toBe('LOANER_RATE_REASON_REQUIRED');

    const id = await handOver({
      dailyRateCents: 0,
      dailyRateReason: 'Kulanz nach Reklamation',
    });
    expect((await booking(id)).body).toMatchObject({
      dailyRateCents: 0,
      dailyRateReason: 'Kulanz nach Reklamation',
    });
    expect((await preview(id)).body.suggestedCents).toBe(0);
    await returnLoan(id).expect(201);
    await expect(openFees()).resolves.toEqual([]);
  });

  it('gives open loans of before the upgrade the current vehicle rate', async () => {
    const id = await handOver();
    await prisma.loanerBooking.update({
      where: { id },
      data: { agreed_daily_rate_cents: null },
    });
    const migration = readFileSync(
      new URL(
        '../prisma/migrations/20270117000000_aut3994_loaner_agreed_daily_rate/migration.sql',
        import.meta.url,
      ),
      'utf8',
    );
    const backfill = migration.slice(
      migration.indexOf('UPDATE "loaner_bookings"'),
    );
    await basePrisma.$executeRawUnsafe(backfill);
    await setVehicleRate(9900);

    expect((await preview(id)).body.dailyRateCents).toBe(DAILY_RATE_CENTS);
  });

  it('lists a return without order and invoices it exactly once as a draft', async () => {
    const id = await handOver();
    const returned = await returnLoan(id).expect(201);
    expect(returned.body.feeOutcome).toBe('NO_ORDER');
    await expect(openFees()).resolves.toEqual([
      expect.objectContaining({
        booking: expect.objectContaining({ id }),
        amountCents: DAILY_RATE_CENTS,
        costBearer: 'CUSTOMER',
      }),
    ]);

    const statuses = (await Promise.all([invoiceFee(id), invoiceFee(id)])).map(
      (response) => response.status,
    );
    expect(statuses).toContain(201);

    const invoices = await prisma.invoice.findMany({
      where: { tenant_id: tenant.tenantId },
      include: { items: true },
    });
    expect(invoices).toHaveLength(1);
    expect(invoices[0]).toMatchObject({
      status: 'DRAFT',
      customer_id: customerId,
    });
    // The daily rate includes VAT: the draft charges exactly that.
    expect(Number(invoices[0].total_gross)).toBe(39);
    expect(invoices[0].items[0].description).toContain('Pool Fabia');
    await expect(openFees()).resolves.toEqual([]);
    await invoiceFee(id)
      .expect(409)
      .expect((res) => expect(res.body.code).toBe(LOANER_FEE_NOT_OPEN));

    // A discarded draft brings the cost back and is invoiced from the same sales order.
    await api('delete', `/api/invoices/${invoices[0].id}`).expect(200);
    await expect(openFees()).resolves.toHaveLength(1);
    await invoiceFee(id).expect(201);
    await expect(
      prisma.salesOrder.count({ where: { tenant_id: tenant.tenantId } }),
    ).resolves.toBe(1);
  });

  /** A returned loan of seven days at 35.00 incl. VAT that no order took. */
  async function returnSevenDayLoan() {
    const id = await handOver();
    await returnLoan(id).expect(201);
    await prisma.loanerBooking.update({
      where: { id },
      data: { fee_quantity_days: 7, fee_unit_price_cents: 3500 },
    });
    return id;
  }

  const draftInvoice = () =>
    prisma.invoice.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
      include: { items: true },
    });

  // 7 x 35.00: net unit price 29.17 plus 20 % alone would give 245.03.
  it('keeps the agreed amount incl. VAT through saving and issuing the draft', async () => {
    await seedReadySellerAndAccountingProfile(prisma, tenant.tenantId);
    const id = await returnSevenDayLoan();

    await invoiceFee(id).expect(201);
    const draft = await draftInvoice();
    expect(Number(draft.total_gross)).toBe(245);

    // What the draft editor sends before it issues: no gross price in it.
    await api('patch', `/api/sales/invoices/${draft.id}`)
      .send({
        customerId,
        notes: 'Danke',
        items: draft.items.map((item) => ({
          description: item.description,
          quantity: Number(item.quantity),
          unitPrice: Number(item.unit_price),
          taxRate: Number(item.tax_rate),
        })),
      })
      .expect(200);
    expect(Number((await draftInvoice()).total_gross)).toBe(245);

    await api('put', `/api/sales/invoices/${draft.id}/finalize`).expect(200);
    const issued = await draftInvoice();
    expect(issued.status).toBe('FINALIZED');
    expect(Number(issued.total_gross)).toBe(245);
  });

  it('charges the listed amount at a German company (19 % VAT)', async () => {
    await prisma.legalEntity.updateMany({
      where: { tenant_id: tenant.tenantId },
      data: { country_iso: 'DE' },
    });
    const id = await returnSevenDayLoan();

    await invoiceFee(id).expect(201);

    const draft = await draftInvoice();
    expect(Number(draft.items[0].tax_rate)).toBe(19);
    expect(Number(draft.total_gross)).toBe(245);
  });

  it('lists a return after the order was invoiced', async () => {
    const order = await createOrder();
    const id = await handOver({ workshopOrderId: order.id });
    await prisma.workshopOrder.update({
      where: { id: order.id },
      data: { status: 'INVOICED' },
    });
    const returned = await returnLoan(id).expect(201);
    expect(returned.body.feeOutcome).toBe('ORDER_INVOICED');
    await expect(openFees()).resolves.toHaveLength(1);
  });

  it('links an order of the same customer during the loan and books the return on it', async () => {
    const id = await handOver();
    const foreign = await createOrder(
      'IN_PROGRESS',
      (await createCustomer('other')).id,
    );
    const invoiced = await createOrder('INVOICED');
    const own = await createOrder('COMPLETED');
    const link = (workshopOrderId: string) =>
      api('patch', `/api/workshop/loaner-bookings/${id}`).send({
        workshopOrderId,
      });

    await link(foreign.id)
      .expect(400)
      .expect((res) =>
        expect(res.body.code).toBe(LOANER_ORDER_CUSTOMER_MISMATCH),
      );
    await link(invoiced.id)
      .expect(400)
      .expect((res) => expect(res.body.code).toBe(LOANER_ORDER_NOT_OPEN));
    const linked = await link(own.id).expect(200);
    expect(linked.body.workshopOrderId).toBe(own.id);

    const returned = await returnLoan(id).expect(201);
    expect(returned.body.feeOutcome).toBe('ATTACHED');
    await expect(openFees()).resolves.toEqual([]);
    await invoiceFee(id).expect(409);

    // Removing the line from the order makes the cost open again.
    await prisma.workshopTaskLineItem.deleteMany({
      where: { tenant_id: tenant.tenantId, item_no: 'LEIH' },
    });
    await expect(openFees()).resolves.toHaveLength(1);
  });

  it('links an order chosen in the return and refuses another customer', async () => {
    const id = await handOver();
    const foreign = await createOrder(
      'IN_PROGRESS',
      (await createCustomer('other')).id,
    );
    await returnLoan(id, { workshopOrderId: foreign.id })
      .expect(400)
      .expect((res) =>
        expect(res.body.code).toBe(LOANER_ORDER_CUSTOMER_MISMATCH),
      );
    const own = await createOrder();
    const returned = await returnLoan(id, { workshopOrderId: own.id }).expect(
      201,
    );
    expect(returned.body).toMatchObject({
      feeOutcome: 'ATTACHED',
      workshopOrderId: own.id,
    });
    await expect(openFees()).resolves.toEqual([]);

    // A cancelled order never bills its line.
    await prisma.workshopOrder.update({
      where: { id: own.id },
      data: { status: 'CANCELLED' },
    });
    await expect(openFees()).resolves.toHaveLength(1);
  });

  it('waives with a reason only and never invoices a waived or warranty cost', async () => {
    await prisma.financeSettings.upsert({
      where: { tenant_id: tenant.tenantId },
      update: { split_invoicing_enabled: true },
      create: {
        tenant_id: tenant.tenantId,
        fiscal_year_start_month: 1,
        next_invoice_number: 1,
        invoice_prefix: 'RE-{YYYY}-',
        workshop_order_prefix: 'WO-{YYYY}-',
        split_invoicing_enabled: true,
      },
    });
    const id = await handOver();
    await returnLoan(id, {
      costBearer: 'WARRANTY',
      feeReason: 'Garantiefall',
    }).expect(201);
    await invoiceFee(id)
      .expect(409)
      .expect((res) =>
        expect(res.body.code).toBe(LOANER_FEE_NOT_CUSTOMER_BORNE),
      );
    await waiveFee(id, '   ').expect(400);
    await waiveFee(id, 'Kulanz').expect(201);
    await expect(openFees()).resolves.toEqual([]);
    await waiveFee(id, 'Kulanz').expect(409);
    await invoiceFee(id).expect(409);
    await expect(
      prisma.loanerBooking.findFirstOrThrow({
        where: { tenant_id: tenant.tenantId, id },
      }),
    ).resolves.toMatchObject({ fee_waived_reason: 'Kulanz' });
  });

  /** A returned loan and a token of a new member with the role. */
  async function returnedLoanAndToken(role: TenantMemberRole) {
    const id = await handOver();
    await returnLoan(id).expect(201);
    const bearer = await createRoleBearer(
      app,
      basePrisma,
      tenant,
      siteId,
      role,
    );
    return { id, token: bearer.replace('Bearer ', '') };
  }

  it('keeps the list to its tenant', async () => {
    const id = await handOver();
    await returnLoan(id).expect(201);
    const other = await createTestTenant(basePrisma, 'loaner-fees-other');
    const otherToken = createTestAuthToken(authService, other);
    await expect(openFees(otherToken)).resolves.toEqual([]);
    await invoiceFee(id, otherToken).expect(409);
    await waiveFee(id, 'x', otherToken).expect(409);
    await cleanupTestTenantGraph(basePrisma, other.tenantId).catch(
      () => undefined,
    );
  });

  it.each([
    ['SALES', 200, 201],
    ['ACCOUNTING', 200, 403],
    ['TECH', 403, 403],
  ] as const)(
    'answers %s with %i on the list and %i on the waiver',
    async (role, listStatus, writeStatus) => {
      const { id, token } = await returnedLoanAndToken(role);

      await api('get', '/api/workshop/loaner-fees', token).expect(listStatus);
      if (writeStatus === 403) await invoiceFee(id, token).expect(403);
      await waiveFee(id, 'Kulanz', token).expect(writeStatus);
    },
  );

  /** AUT-3993: fuel setup, tank size and the own 0 % account. */
  async function setUpCharges() {
    const group = await prisma.revenueGroup.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'Schadenersatz nicht steuerbar',
        tax_rate: 0,
        account_number: '4880',
      },
    });
    const settings = await api('get', '/api/workshop/loaner-charge-settings')
      .expect(200)
      .then((res) => res.body);
    await api('put', '/api/workshop/loaner-charge-settings')
      .send({
        ...settings,
        fuelPriceCentsPerLiter: 180,
        fuelFlatFeeCents: 1000,
        nonTaxableRevenueGroupId: group.id,
      })
      .expect(200);
    await api('patch', `/api/workshop/loaner-vehicles/${loanerVehicleId}`)
      .send({ tankLiters: 45 })
      .expect(200);
  }

  const fine = {
    kind: 'FINE',
    amountCents: 5000,
    attachmentDataUrl: 'data:application/pdf;base64,JVBERi0=',
    attachmentName: 'Bescheid.pdf',
  };

  const addCharges = (
    id: string,
    charges: Array<Record<string, unknown>>,
    token = authToken,
  ) =>
    api('post', `/api/workshop/loaner-bookings/${id}/charges`, token).send({
      charges,
    });

  it('books fuel and a fine as own lines on the order, each with its tax case', async () => {
    await setUpCharges();
    const order = await createOrder();
    const id = await handOver({ workshopOrderId: order.id });
    const preview = await api(
      'get',
      `/api/workshop/loaner-bookings/${id}/return-cost-preview`,
    ).expect(200);
    expect(preview.body).toMatchObject({
      tankLiters: 45,
      fuelPriceCentsPerLiter: 180,
      nonTaxableAccountSet: true,
    });

    await returnLoan(id, {
      fuelIn: 30,
      charges: [{ kind: 'FUEL' }],
    }).expect(201);
    await addCharges(id, [fine]).expect(201);

    const lines = await prisma.workshopTaskLineItem.findMany({
      where: { tenant_id: tenant.tenantId, item_no: 'LEIH' },
    });
    const fuel = lines.find((line) => line.description.startsWith('Kraftstoff'));
    expect(fuel?.description).toContain('50 % von 45 l');
    expect(Number(fuel?.tax_rate)).toBe(20);
    const fineLine = lines.find((line) => line.description.includes('Strafe'));
    expect(Number(fineLine?.tax_rate)).toBe(0);
    expect(fineLine).toMatchObject({
      tax_reason: 'Schadenersatz',
      revenue_group_name: 'Schadenersatz nicht steuerbar',
    });

    await prisma.workshopOrder.update({
      where: { id: order.id },
      data: { status: 'COMPLETED' },
    });
    await api('post', '/api/invoices/drafts')
      .send({ workshopOrderId: order.id })
      .expect(201);
    const invoiced = await draftInvoice();
    const item = invoiced.items.find((row) =>
      row.description.includes('Strafe'),
    );
    expect(item?.revenue_group_id).not.toBeNull();
    expect(item).toMatchObject({
      tax_reason: 'Schadenersatz',
      revenue_group_name: 'Schadenersatz nicht steuerbar',
    });
    expect(Number(item?.tax_rate)).toBe(0);
  });

  /** Saves the 0 % row the accounting profile offers for the own account. */
  async function mapNonTaxableAccount(
    entityId: string,
    item: { revenue_group_id: number | null },
  ) {
    const path = `/api/legal-entities/${entityId}/accounting-profile`;
    const loaded = await api('get', path).expect(200);
    const offered = [
      ...(loaded.body.required_source_categories ?? []),
      ...(loaded.body.optional_source_categories ?? []),
    ].find(
      (category: { key: string; taxRate: string }) =>
        category.key === `revenue_group:${item.revenue_group_id}` &&
        category.taxRate === '0.00',
    );
    expect(offered).toBeDefined();
    await api('patch', path)
      .send({
        expectedVersion: loaded.body.version,
        mappingRules: [
          ...loaded.body.mapping_rules,
          {
            sourceCategoryKey: offered.key,
            sourceCategoryLabel: offered.label,
            taxMode: offered.taxMode,
            taxRate: offered.taxRate,
            revenueAccount: '4880',
            taxTreatment: 'automatic',
          },
        ],
      })
      .expect(200);
  }

  it('invoices a later fine at 0 % on its own account', async () => {
    await seedReadySellerAndAccountingProfile(prisma, tenant.tenantId);
    await setUpCharges();
    const id = await handOver();
    await returnLoan(id).expect(201);
    await addCharges(id, [fine]).expect(201);

    await invoiceFee(id).expect(201);

    const draft = await draftInvoice();
    const fineItem = draft.items.find((item) =>
      item.description.includes('Strafe'),
    );
    expect(fineItem).toMatchObject({ tax_reason: 'Schadenersatz' });
    expect(Number(fineItem?.tax_rate)).toBe(0);
    expect(fineItem?.revenue_group_id).not.toBeNull();
    expect(Number(draft.total_gross)).toBe(89);
    await expect(openFees()).resolves.toEqual([]);

    const finalize = () =>
      api('put', `/api/sales/invoices/${draft.id}/finalize`);
    // Like every account, the new one is mapped in the accounting profile once.
    await finalize()
      .expect(422)
      .expect((res) =>
        expect(res.body.code).toBe('ACCOUNTING_MAPPING_INCOMPLETE'),
      );
    await mapNonTaxableAccount(draft.legal_entity_id!, fineItem!);
    await finalize().expect(200);
    const issued = await draftInvoice();
    expect(issued.status).toBe('FINALIZED');
    expect(
      issued.items.find((item) => item.description.includes('Strafe')),
    ).toMatchObject({
      tax_reason: 'Schadenersatz',
      revenue_group_id: fineItem?.revenue_group_id,
    });
    expect(Number(issued.total_gross)).toBe(89);
  });

  it.each(['GOODWILL', 'WARRANTY'])(
    'invoices the customer charges of a loan whose days are %s, and keeps the days',
    async (bearer) => {
      await prisma.financeSettings.upsert({
        where: { tenant_id: tenant.tenantId },
        update: { split_invoicing_enabled: true },
        create: {
          tenant_id: tenant.tenantId,
          fiscal_year_start_month: 1,
          next_invoice_number: 1,
          invoice_prefix: 'RE-{YYYY}-',
          workshop_order_prefix: 'WO-{YYYY}-',
          split_invoicing_enabled: true,
        },
      });
      await setUpCharges();
      const id = await handOver();
      await returnLoan(id, {
        costBearer: bearer,
        feeReason: 'Vom Haus getragen',
      }).expect(201);
      await addCharges(id, [{ kind: 'TOLL', amountCents: 900 }]).expect(201);
      await expect(openFees()).resolves.toMatchObject([
        {
          costBearer: bearer,
          customerBillable: true,
          amountCents: DAILY_RATE_CENTS + 900,
          houseAmountCents: DAILY_RATE_CENTS,
        },
      ]);

      await invoiceFee(id).expect(201);

      await expect(openFees()).resolves.toMatchObject([
        {
          costBearer: bearer,
          customerBillable: false,
          amountCents: DAILY_RATE_CENTS,
        },
      ]);
    },
  );

  it('refuses a fine without the notice and a cost of another tenant', async () => {
    await setUpCharges();
    const id = await handOver();
    await returnLoan(id).expect(201);
    await addCharges(id, [{ kind: 'FINE', amountCents: 5000 }]).expect(400);
    const other = await createTestTenant(basePrisma, 'loaner-charges-other');
    const otherToken = createTestAuthToken(authService, other);
    await addCharges(id, [fine], otherToken).expect(404);
    await expect(
      prisma.loanerCharge.count({ where: { tenant_id: tenant.tenantId } }),
    ).resolves.toBe(0);
    await cleanupTestTenantGraph(basePrisma, other.tenantId).catch(
      () => undefined,
    );
  });

  it.each([
    ['SALES', 201, 403],
    ['ACCOUNTING', 403, 403],
    ['TECH', 403, 403],
  ] as const)(
    'answers %s with %i on adding a cost and %i on the charge settings',
    async (role, addStatus, settingsStatus) => {
      await setUpCharges();
      const { id, token } = await returnedLoanAndToken(role);

      await addCharges(id, [{ kind: 'TOLL', amountCents: 900 }], token).expect(
        addStatus,
      );
      const settings = await api(
        'get',
        '/api/workshop/loaner-charge-settings',
      ).expect(200);
      await api('put', '/api/workshop/loaner-charge-settings', token)
        .send(settings.body)
        .expect(settingsStatus);
    },
  );
});
