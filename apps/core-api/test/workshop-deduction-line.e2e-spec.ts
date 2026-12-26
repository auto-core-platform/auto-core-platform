import { randomUUID } from 'node:crypto';
import { jest } from '@jest/globals';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { revenueGroupSourceCategoryKey } from '../src/finance/accounting-profile/accounting-profile.types.js';
import { InvoicePdfRenderer } from '../src/invoices/invoice-pdf.renderer.js';
import { InvoicePdfService } from '../src/invoices/invoice-pdf.service.js';
import { InvoicesModule } from '../src/invoices/invoices.module.js';
import { textRuns } from '../src/pdf-typst/typst-pdf.spec.support.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  buildDeMappingRules,
  closeFinancePeriod,
  downloadAccountingExport,
  openAccountingExportFinancePeriod,
  seedDeAccountingExportProfile,
} from './accounting-export-test-utils.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { installFakeInvoiceArchiveStorage } from './invoice-branding-archive-test-utils.js';
import {
  seedInvoiceReadyCustomer,
  seedReadySellerAndAccountingProfile,
} from './invoice-snapshot-v2-test-utils.js';
import {
  cleanupTestTenantGraph,
  cleanupTestUsers,
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const DEDUCTION_ACCOUNT_NUMBER = '8736';

describe('Deduction line on a workshop order (AUT-4378, e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let auth: AuthService;
  let tenant: TestTenantResult;
  let token: string;
  let customerId: string;
  let legalEntityId: string;
  let accountId: number;
  const userIds: string[] = [];
  const writerFlag = process.env.INVOICE_BRANDING_WRITER_ENABLED;

  const api = () => request(app.getHttpServer());
  const asAdmin = (req: request.Test) =>
    req.set('Authorization', `Bearer ${token}`);

  async function orderWithTask() {
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        vin: `WVW${randomUUID().replace(/-/g, '').slice(0, 14).toUpperCase()}`,
        make: 'VW',
        model: 'Golf',
        year: 2022,
        customer_id: customerId,
      },
    });
    const order = await asAdmin(api().post('/api/workshop/orders'))
      .send({
        customerId,
        vehicleId: vehicle.id,
        odometer: 1000,
        fuelLevel: 50,
      })
      .expect(201);
    const orderId = order.body.id as string;
    const task = await asAdmin(
      api().post(`/api/workshop/orders/${orderId}/tasks`),
    )
      .send({ title: 'Service' })
      .expect(201);
    return { orderId, taskId: task.body.id as string };
  }

  const patchLines = (
    orderId: string,
    taskId: string,
    expectedLineItemsVersion: number,
    items: unknown[],
  ) =>
    asAdmin(
      api().patch(`/api/workshop/orders/${orderId}/tasks/${taskId}/line-items`),
    ).send({ expectedLineItemsVersion, items });

  const storedLines = (taskId: string) =>
    prisma.workshopTaskLineItem.findMany({
      where: { workshop_task_id: taskId },
      orderBy: { item_no: 'asc' },
    });

  const labor = (extra: Record<string, unknown> = {}) => ({
    type: 'LABOR',
    itemNo: 'A-LAB',
    description: 'Labor',
    qty: 1,
    unitPrice: 200,
    ...extra,
  });
  const deduction = (gross: number, extra: Record<string, unknown> = {}) => ({
    type: 'FEE',
    itemNo: 'B-DED',
    description: 'Bonus card credit',
    qty: 1,
    unitPrice: gross,
    grossUnitPrice: gross,
    deductionReason: 'Bonus card redeemed',
    revenueGroupId: accountId,
    ...extra,
  });

  const completeTask = (orderId: string, taskId: string) =>
    asAdmin(api().patch(`/api/workshop/orders/${orderId}/tasks/${taskId}`))
      .send({ status: 'DONE', estimateOverrideReason: 'Synthetic approval' })
      .expect(200);

  const createDraft = (orderId: string) =>
    asAdmin(api().post('/api/invoices/drafts')).send({
      workshopOrderId: orderId,
    });

  beforeAll(async () => {
    process.env.INVOICE_BRANDING_WRITER_ENABLED = 'true';
    app = await createE2eApp();
    installFakeInvoiceArchiveStorage(app);
    // Keep the in-memory archive, but render the real PDF so its text can be read.
    const pdfService = app.select(InvoicesModule).get(InvoicePdfService);
    jest
      .mocked(
        (pdfService as unknown as { renderer: InvoicePdfRenderer }).renderer
          .render,
      )
      .mockRestore();
    basePrisma = app.get(PrismaService);
    auth = app.get(AuthService);
    tenant = await createTestTenant(basePrisma, 'aut-4378');
    prisma = createTenantAwarePrisma(basePrisma, tenant.tenantId);
    token = createTestAuthToken(auth, tenant);
    const { entity } = await seedReadySellerAndAccountingProfile(
      basePrisma,
      tenant.tenantId,
      { countryIso: 'DE', taxRate: '19.00' },
    );
    legalEntityId = entity.id;
    await prisma.legalEntity.update({
      where: { id: legalEntityId },
      data: { country_iso: 'DE' },
    });
    customerId = (await seedInvoiceReadyCustomer(basePrisma, tenant.tenantId))
      .id;
    const group = await prisma.revenueGroup.create({
      data: {
        tenant_id: tenant.tenantId,
        name: 'Deductions',
        tax_rate: 19,
        account_number: DEDUCTION_ACCOUNT_NUMBER,
      },
    });
    accountId = group.id;
    await seedDeAccountingExportProfile(
      basePrisma,
      tenant.tenantId,
      legalEntityId,
      { isEnabled: true },
    );
    await prisma.legalEntityAccountingProfile.updateMany({
      where: { legal_entity_id: legalEntityId },
      data: {
        mapping_rules: buildDeMappingRules('19.00', [group]).map((rule) =>
          rule.sourceCategoryKey === revenueGroupSourceCategoryKey(group.id)
            ? { ...rule, revenueAccount: DEDUCTION_ACCOUNT_NUMBER }
            : rule,
        ) as never,
      },
    });
    await openAccountingExportFinancePeriod(prisma, tenant.tenantId);
  });

  afterAll(async () => {
    if (basePrisma && tenant) {
      await prisma.accountingExport.deleteMany();
      await cleanupTestUsers(basePrisma, userIds);
      await cleanupTestTenantGraph(basePrisma, tenant.tenantId);
    }
    if (app) await teardownTestApp(app);
    if (writerFlag === undefined) {
      delete process.env.INVOICE_BRANDING_WRITER_ENABLED;
    } else {
      process.env.INVOICE_BRANDING_WRITER_ENABLED = writerFlag;
    }
  });

  it('order, estimate, invoice PDF and accounting export show the same amount', async () => {
    const { orderId, taskId } = await orderWithTask();
    await patchLines(orderId, taskId, 0, [labor(), deduction(-23.8)]).expect(
      200,
    );

    const [, stored] = await storedLines(taskId);
    expect({
      unitPrice: String(stored.unit_price),
      reason: stored.deduction_reason,
      account: stored.revenue_group_name,
      bearer: stored.cost_bearer,
      taxRate: String(stored.tax_rate),
    }).toEqual({
      unitPrice: '-20',
      reason: 'Bonus card redeemed',
      account: 'Deductions',
      bearer: 'CUSTOMER',
      taxRate: '19',
    });
    const order = await asAdmin(
      api().get(`/api/workshop/orders/${orderId}`),
    ).expect(200);
    const line = (
      order.body.tasks[0].lineItems as Array<Record<string, unknown>>
    ).find((l) => l.itemNo === 'B-DED');
    expect(line).toMatchObject({
      unitPrice: -20,
      deductionReason: 'Bonus card redeemed',
      revenueAccountName: 'Deductions',
    });

    const estimate = await asAdmin(
      api().post(`/api/workshop/orders/${orderId}/estimates`),
    )
      .send({})
      .expect(201);
    const version = await asAdmin(
      api().get(
        `/api/workshop/estimates/${estimate.body.versions[0].id as string}`,
      ),
    ).expect(200);
    expect(version.body.draft_preview.totals).toMatchObject({
      total_net: '180.00',
      total_tax: '34.20',
      total_gross: '214.20',
    });

    await completeTask(orderId, taskId);
    const draft = await createDraft(orderId).expect(201);
    const invoiceId = draft.body.id as string;
    await asAdmin(api().patch(`/api/invoices/${invoiceId}/issue`)).expect(200);
    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
    });
    expect(String(invoice.total_gross)).toBe('214.2');

    await asAdmin(api().post(`/api/invoices/${invoiceId}/pdf`)).expect(201);
    const pdf = await asAdmin(api().get(`/api/invoices/${invoiceId}/pdf`))
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const text = (await textRuns(pdf.body as Buffer))
      .map((run) => run.text)
      .join(' ');
    expect(text).toContain('Bonus card credit');
    expect(text).toContain('214,20');

    const day = invoice.date.toISOString().slice(0, 10);
    await closeFinancePeriod(basePrisma, tenant.tenantId, day);
    const range = { legalEntityId, dateFrom: day, dateTo: day };
    const preview = await asAdmin(
      api().post('/api/finance/accounting-exports/preview'),
    )
      .send(range)
      .expect(200);
    const run = await asAdmin(api().post('/api/finance/accounting-exports'))
      .send({
        ...range,
        previewHash: preview.body.previewHash,
        profileVersion: preview.body.profileVersion,
        idempotencyKey: `aut4378-${randomUUID()}`,
      })
      .expect(201);
    const csv = (
      await downloadAccountingExport(app, run.body.id as string, token)
    ).toString('latin1');
    // EXTF: header row, column row, then one booking per row (amount; S or H; ...).
    const bookings = csv
      .trimEnd()
      .split('\r\n')
      .slice(2)
      .map((row) => row.replaceAll('"', '').split(';'));
    const signed = bookings.map(
      (cells) =>
        Number(cells[0].replace(',', '.')) * (cells[1] === 'S' ? 1 : -1),
    );
    expect(Math.round(signed.reduce((a, b) => a + b, 0) * 100)).toBe(21420);
    const deductionRow = bookings.findIndex((cells) =>
      cells.includes(DEDUCTION_ACCOUNT_NUMBER),
    );
    expect(Math.round(signed[deductionRow] * 100)).toBe(-2380);
  });

  it('refuses an invoice below zero and creates none', async () => {
    await openAccountingExportFinancePeriod(prisma, tenant.tenantId);
    const { orderId, taskId } = await orderWithTask();
    await patchLines(orderId, taskId, 0, [
      labor({ unitPrice: 10 }),
      deduction(-50),
    ]).expect(200);
    await completeTask(orderId, taskId);

    const res = await createDraft(orderId).expect(422);

    expect(res.body.code).toBe('WORKSHOP_INVOICE_BELOW_ZERO');
    expect(res.body.message).toContain('must not be below 0.00');
    expect(
      await prisma.invoice.count({ where: { workshop_order_id: orderId } }),
    ).toBe(0);
  });

  it('allows an invoice of exactly 0.00', async () => {
    await openAccountingExportFinancePeriod(prisma, tenant.tenantId);
    const { orderId, taskId } = await orderWithTask();
    await patchLines(orderId, taskId, 0, [labor(), deduction(-238)]).expect(
      200,
    );
    await completeTask(orderId, taskId);

    const draft = await createDraft(orderId).expect(201);

    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { id: draft.body.id as string },
    });
    expect(String(invoice.total_gross)).toBe('0');
  });

  it('keeps labor at zero or above and stores nothing', async () => {
    const { orderId, taskId } = await orderWithTask();

    await patchLines(orderId, taskId, 0, [labor({ unitPrice: -1 })]).expect(
      400,
    );

    expect(await storedLines(taskId)).toEqual([]);
  });

  it.each([
    ['reason', { deductionReason: '  ' }, 'WORKSHOP_DEDUCTION_REASON_REQUIRED'],
    [
      'account',
      { revenueGroupId: undefined },
      'WORKSHOP_DEDUCTION_ACCOUNT_REQUIRED',
    ],
    [
      'known account',
      { revenueGroupId: 2_000_000_000 },
      'WORKSHOP_DEDUCTION_ACCOUNT_REQUIRED',
    ],
  ])('refuses a deduction without a %s', async (_name, extra, code) => {
    const { orderId, taskId } = await orderWithTask();

    const res = await patchLines(orderId, taskId, 0, [
      deduction(-5, extra),
    ]).expect(400);

    expect(res.body.code).toBe(code);
    expect(await storedLines(taskId)).toEqual([]);
  });

  it('does not turn a stored fee line into a deduction', async () => {
    const { orderId, taskId } = await orderWithTask();
    const fee = {
      type: 'FEE',
      itemNo: 'C-FEE',
      description: 'Registration fee',
      qty: 1,
      unitPrice: 50,
    };
    await patchLines(orderId, taskId, 0, [fee]).expect(200);
    const [stored] = await storedLines(taskId);

    const res = await patchLines(orderId, taskId, 1, [
      { ...fee, id: stored.id, unitPrice: -50 },
    ]).expect(400);

    expect(res.body.code).toBe('WORKSHOP_DEDUCTION_LINE_INVALID');
    expect(String((await storedLines(taskId))[0].unit_price)).toBe('50');
  });

  it('lists the accounts for the back office and refuses a technician', async () => {
    const accounts = await asAdmin(
      api().get('/api/workshop/deduction-accounts'),
    ).expect(200);
    expect(accounts.body).toEqual(
      expect.arrayContaining([
        {
          id: accountId,
          name: 'Deductions',
          accountNumber: DEDUCTION_ACCOUNT_NUMBER,
        },
      ]),
    );

    const unique = randomUUID();
    const firebaseUid = `e2e-user-aut4378-tech-${unique}`;
    const email = `aut4378-tech-${unique}@example.com`;
    const member = await basePrisma.user.create({
      data: {
        firebaseUid,
        email,
        active_tenant_id: tenant.tenantId,
        memberships: {
          create: {
            tenant_id: tenant.tenantId,
            role: 'TECH',
            is_active: true,
          },
        },
      },
      select: { id: true },
    });
    userIds.push(member.id);
    const tech = createTestAuthToken(auth, {
      ...tenant,
      firebaseUid,
      email,
      role: 'TECH',
    });

    await api()
      .get('/api/workshop/deduction-accounts')
      .set('Authorization', `Bearer ${tech}`)
      .expect(403);
  });
});
