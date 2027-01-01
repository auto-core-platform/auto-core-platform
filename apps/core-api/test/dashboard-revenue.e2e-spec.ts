import type { INestApplication } from '@nestjs/common';
import {
  CreditNoteStatus,
  InvoiceStatus,
  InvoiceTaxMode,
  TenantMemberRole,
  WorkshopLineItemType,
} from '@prisma/client';
import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { AuthService } from '../src/auth/auth.service.js';
import { viennaToday } from '../src/finance/receivables/receivables-bucket.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createE2eApp } from './helpers/e2e-suite.js';
import { createRoleBearer } from './helpers/role-session.js';
import { bankFixture } from './support/bank-reconciliation-fixture.js';
import {
  createTenantAwarePrisma,
  createTestAuthToken,
  createTestTenant,
  type TestTenantResult,
} from './tenant-test-utils.js';
import { teardownTestApp } from './test-lifecycle.js';

const URL = '/api/finance/dashboard-revenue';

type Body = {
  siteCount: number;
  current: Record<string, string>;
  previous: Record<string, string>;
};

describe('AUT-2862 dashboard revenue API (e2e)', () => {
  let app: INestApplication;
  let base: PrismaService;
  let prisma: PrismaService;
  let tenant: TestTenantResult;
  let other: TestTenantResult;
  let fixture: Awaited<ReturnType<typeof bankFixture>>;
  let secondSiteId: string;
  let owner: string;
  // Derived from the clock, so the suite never expires.
  const today = viennaToday();
  const thisMonth = new Date(`${today}T00:00:00.000Z`);
  const previousMonth = new Date(`${today.slice(0, 7)}-01T12:00:00.000Z`);
  previousMonth.setUTCMonth(previousMonth.getUTCMonth() - 1);

  let seq = 0;
  async function invoice(
    over: {
      siteId?: string;
      date?: Date;
      status?: InvoiceStatus;
      lines: Array<{ net: number; taskLineItemId?: string; catalogId?: string }>;
    },
  ) {
    seq += 1;
    const net = over.lines.reduce((sum, line) => sum + line.net, 0);
    return prisma.invoice.create({
      data: {
        ...fixture.ownership,
        site_id: over.siteId ?? fixture.site.id,
        customer_id: (
          await prisma.customer.findFirstOrThrow({
            where: { tenant_id: tenant.tenantId },
          })
        ).id,
        invoice_number: `RE-DASH-${seq}`,
        status: over.status ?? InvoiceStatus.ISSUED,
        date: over.date ?? thisMonth,
        due_date: over.date ?? thisMonth,
        total_net: net,
        total_tax: net * 0.2,
        total_gross: net * 1.2,
        items: {
          create: over.lines.map((line) => ({
            tenant_id: tenant.tenantId,
            description: 'Position',
            quantity: 1,
            unit_price: line.net,
            tax_rate: 20,
            workshop_task_line_item_id: line.taskLineItemId,
            catalog_item_id: line.catalogId,
          })),
        },
      },
      include: { items: true },
    });
  }

  /** A finalized margin-scheme vehicle invoice: `gross` includes the margin VAT `vat`. */
  async function vehicleInvoice(gross: number, vat: number, date: Date) {
    seq += 1;
    const customer = await prisma.customer.findFirstOrThrow({
      where: { tenant_id: tenant.tenantId },
    });
    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        make: 'VW',
        model: 'Passat',
        year: 2021,
      },
    });
    const sale = await prisma.vehicleSale.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: fixture.site.id,
        sale_number: `VS-DASH-${seq}`,
        vehicle_id: vehicle.id,
        customer_id: customer.id,
        sale_price: gross,
      },
    });
    return prisma.invoice.create({
      data: {
        ...fixture.ownership,
        site_id: fixture.site.id,
        customer_id: customer.id,
        vehicle_sale_id: sale.id,
        invoice_number: `RE-DASH-${seq}`,
        status: InvoiceStatus.ISSUED,
        tax_mode: InvoiceTaxMode.MARGIN_SCHEME,
        date,
        due_date: date,
        total_net: gross,
        total_tax: vat,
        total_gross: gross,
        items: {
          create: {
            tenant_id: tenant.tenantId,
            description: 'Fahrzeug',
            quantity: 1,
            unit_price: gross,
            tax_rate: 0,
          },
        },
      },
      include: { items: true },
    });
  }

  const get = (auth: string) =>
    request(app.getHttpServer()).get(URL).set('Authorization', auth);

  beforeAll(async () => {
    app = await createE2eApp();
    base = app.get(PrismaService);
    tenant = await createTestTenant(base, 'aut2862-revenue');
    other = await createTestTenant(base, 'aut2862-other');
    prisma = createTenantAwarePrisma(base, tenant.tenantId);
    fixture = await bankFixture(prisma, tenant.tenantId);
    owner = `Bearer ${createTestAuthToken(app.get(AuthService), tenant)}`;

    const second = await prisma.site.create({
      data: {
        tenant_id: tenant.tenantId,
        legal_entity_id: fixture.ownership.legal_entity_id,
        code: 'GRZ',
        name: 'Graz',
      },
    });
    secondSiteId = second.id;
    const admin = await base.user.findFirstOrThrow({
      where: { firebaseUid: tenant.firebaseUid },
    });
    await prisma.siteMembership.create({
      data: {
        tenant_id: tenant.tenantId,
        user_id: admin.id,
        site_id: second.id,
        is_active: true,
      },
    });

    const vehicle = await prisma.vehicle.create({
      data: {
        tenant_id: tenant.tenantId,
        make: 'VW',
        model: 'Golf',
        year: 2020,
      },
    });
    const order = await prisma.workshopOrder.create({
      data: {
        tenant_id: tenant.tenantId,
        site_id: fixture.site.id,
        vehicle_id: vehicle.id,
        order_number: `WO-${randomUUID()}`,
        tasks: {
          create: {
            tenant_id: tenant.tenantId,
            title: 'Service',
          },
        },
      },
      include: { tasks: true },
    });
    const taskLine = (type: WorkshopLineItemType) =>
      prisma.workshopTaskLineItem.create({
        data: {
          tenant_id: tenant.tenantId,
          workshop_task_id: order.tasks[0].id,
          type,
          item_no: type,
          description: type,
          quantity: 1,
          unit_price: 1,
        },
      });
    const labor = await taskLine(WorkshopLineItemType.LABOR);
    const part = await taskLine(WorkshopLineItemType.PART);
    const fee = await taskLine(WorkshopLineItemType.FEE);
    const catalog = await prisma.catalogItem.create({
      data: {
        tenant_id: tenant.tenantId,
        sku: `SKU-${randomUUID()}`,
        name: 'Filter',
        retail_price: 10,
      },
    });

    // Current month: 100 labor, 40 + 10 parts, 5 fee at MAIN; 200 parts at Graz.
    const main = await invoice({
      lines: [
        { net: 100, taskLineItemId: labor.id },
        { net: 40, taskLineItemId: part.id },
        { net: 5, taskLineItemId: fee.id },
        { net: 10, catalogId: catalog.id },
      ],
    });
    await invoice({
      siteId: secondSiteId,
      lines: [{ net: 200, catalogId: catalog.id }],
    });
    // Not revenue: drafts and cancelled invoices.
    for (const status of [InvoiceStatus.DRAFT, InvoiceStatus.CANCELLED]) {
      await invoice({ status, lines: [{ net: 999, catalogId: catalog.id }] });
    }
    // Previous month, inside the same-period window (its first day).
    await invoice({ date: previousMonth, lines: [{ net: 70 }] });
    // A finalized credit note of 30 labor this month.
    const laborLine = main.items.find(
      (item) => item.workshop_task_line_item_id === labor.id,
    )!;
    await prisma.creditNote.create({
      data: {
        ...fixture.ownership,
        site_id: fixture.site.id,
        original_invoice_id: main.id,
        status: CreditNoteStatus.FINALIZED,
        date: new Date(`${today}T00:00:00.000Z`),
        reason: 'Kulanz',
        total_net: 30,
        total_tax: 6,
        total_gross: 36,
        items: {
          create: {
            tenant_id: tenant.tenantId,
            original_invoice_item_id: laborLine.id,
            quantity: 1,
            snapshot: { net: '30.00', tax: '6.00', gross: '36.00' },
          },
        },
      },
    });

    // Vehicles: 12 000 incl. 200 margin VAT this month, credited by 1 200
    // incl. 20 margin VAT; 8 000 incl. 100 in the previous month.
    const carInvoice = await vehicleInvoice(12000, 200, thisMonth);
    await vehicleInvoice(8000, 100, previousMonth);
    await prisma.creditNote.create({
      data: {
        ...fixture.ownership,
        site_id: fixture.site.id,
        original_invoice_id: carInvoice.id,
        status: CreditNoteStatus.FINALIZED,
        date: new Date(`${today}T00:00:00.000Z`),
        reason: 'Preisnachlass',
        total_net: 1200,
        total_tax: 0,
        total_gross: 1200,
        snapshot: { margin: { margin_tax: '20.00' } },
        items: {
          create: {
            tenant_id: tenant.tenantId,
            original_invoice_item_id: carInvoice.items[0].id,
            quantity: 1,
            snapshot: { net: '1200.00', tax: '0.00', gross: '1200.00' },
          },
        },
      },
    });
  });

  afterAll(async () => teardownTestApp(app, base));

  it('sums both sites by labor, parts, vehicles and other, net of credit notes, against the previous month', async () => {
    const body = (await get(owner).expect(200)).body as Body;

    expect(body.siteCount).toBe(2);
    expect(body.current).toMatchObject({
      to: today,
      labor: '70.00',
      parts: '250.00',
      vehicles: '10620.00',
      other: '5.00',
      total: '10945.00',
    });
    expect(body.previous).toMatchObject({
      labor: '0.00',
      parts: '0.00',
      vehicles: '7900.00',
      other: '70.00',
      total: '7970.00',
    });

    // Margin-scheme documents count gross minus margin VAT, all others net.
    const [sql] = await base.$queryRaw<Array<{ net: string }>>`
      SELECT (
        SELECT COALESCE(SUM(
          CASE WHEN tax_mode = 'MARGIN_SCHEME'
            THEN total_gross - total_tax ELSE total_net END
        ), 0) FROM invoices
        WHERE tenant_id = ${tenant.tenantId}
          AND status IN ('FINALIZED', 'ISSUED', 'PAID')
          AND date >= (${body.current.from}::date)::timestamp
      ) - (
        SELECT COALESCE(SUM(
          CASE WHEN i.tax_mode = 'MARGIN_SCHEME'
            THEN c.total_gross - (c.snapshot->'margin'->>'margin_tax')::numeric
            ELSE c.total_net END
        ), 0) FROM credit_notes c
        JOIN invoices i ON i.id = c.original_invoice_id
        WHERE c.tenant_id = ${tenant.tenantId} AND c.status = 'FINALIZED'
      ) AS net`;
    expect(Number(sql.net).toFixed(2)).toBe(body.current.total);
  });

  it('counts only the sites the member belongs to', async () => {
    const sales = await createRoleBearer(
      app,
      base,
      tenant,
      secondSiteId,
      TenantMemberRole.SALES,
    );
    const body = (await get(`Bearer ${sales}`).expect(200)).body as Body;

    expect(body.siteCount).toBe(1);
    expect(body.current.total).toBe('200.00');
    expect(body.previous.total).toBe('0.00');
  });

  it('answers zeros for a tenant without invoices and never leaks another tenant', async () => {
    const auth = `Bearer ${createTestAuthToken(app.get(AuthService), other)}`;
    const body = (await get(auth).expect(200)).body as Body;

    expect(body.current.total).toBe('0.00');
    expect(body.previous.total).toBe('0.00');
  });

  it.each([TenantMemberRole.TECH, TenantMemberRole.ACCOUNTING])(
    'refuses %s with 403',
    async (role) => {
      const token = await createRoleBearer(
        app,
        base,
        tenant,
        fixture.site.id,
        role,
      );
      await get(`Bearer ${token}`).expect(403);
    },
  );
});
