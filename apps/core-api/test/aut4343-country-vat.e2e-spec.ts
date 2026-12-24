import { INestApplication } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import request from 'supertest';
import { SiteService } from '../src/site/site.service.js';
import { FIXED_SOURCE_CATEGORY_KEYS } from '../src/finance/accounting-profile/accounting-profile.types.js';
import { PrismaService } from '../src/prisma/prisma.service.js';
import {
  createWorkshopInvoicingSuite,
  createWorkshopVehicle,
  disposeWorkshopInvoicingSuite,
} from './helpers/workshop-invoicing-suite.js';
import { runWithTenantContext } from './tenant-test-utils.js';

/**
 * AUT-4343: the default VAT rate comes from the country of the invoice's legal entity, and the rate of the
 * revenue group has priority. One tenant with an Austrian and a German company.
 */
describe('Default VAT rate per legal entity country (e2e, AUT-4343)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let authToken: string;
  let customerId: string;
  let atSiteId: string;
  let deSiteId: string;

  beforeAll(async () => {
    ({ app, basePrisma, prisma, tenantId, authToken, customerId } =
      await createWorkshopInvoicingSuite());
    atSiteId = (
      await prisma.site.findFirstOrThrow({
        where: { tenant_id: tenantId },
        select: { id: true },
      })
    ).id;
    deSiteId = await createGermanCompany();
  });

  afterEach(async () => {
    await prisma.financeSettings.updateMany({
      where: { tenant_id: tenantId },
      data: { default_revenue_group_labor_id: null },
    });
    await prisma.invoiceItem.updateMany({ data: { revenue_group_id: null } });
    await prisma.revenueGroup.deleteMany();
  });

  afterAll(async () => {
    await prisma.$executeRawUnsafe(
      'TRUNCATE TABLE "workshop_estimates" CASCADE',
    );
    await disposeWorkshopInvoicingSuite({ app, basePrisma, prisma, tenantId });
  });

  const api = () => request(app.getHttpServer());
  const auth = (req: request.Test) =>
    req.set('Authorization', `Bearer ${authToken}`);

  async function createGermanCompany(): Promise<string> {
    const entity = await prisma.legalEntity.create({
      data: {
        tenant_id: tenantId,
        name: 'Synthetic German seller',
        country_iso: 'DE',
        is_active: true,
        address_street: 'Hauptstraße 1',
        address_zip: '80331',
        address_city: 'München',
        tax_number: '27/010/12345',
        payment_terms_days: 14,
        payment_terms_text: 'Zahlbar innerhalb von 14 Tagen.',
      },
    });
    await prisma.legalEntityAccountingProfile.create({
      data: {
        tenant_id: tenantId,
        legal_entity_id: entity.id,
        profile_code: 'ACP-DATEV-DE-EUR-1',
        format_version: 'EXTF-700-Buchungsstapel-13',
        advisor_number: '12345',
        client_number: '1',
        account_length: 4,
        default_debtor_account: '1000',
        mapping_rules: ['19.00', '7.00'].map((taxRate) => ({
          sourceCategoryKey: FIXED_SOURCE_CATEGORY_KEYS.LABOR,
          sourceCategoryLabel: 'Labor / workshop services',
          taxMode: 'STANDARD',
          taxRate,
          revenueAccount: '8400',
          taxTreatment: 'automatic',
        })),
      },
    });
    return runWithTenantContext(tenantId, async () => {
      const user = await prisma.user.findFirstOrThrow({
        where: { memberships: { some: { tenant_id: tenantId } } },
        select: { id: true },
      });
      const siteService = app.get(SiteService);
      const site = await siteService.createSite({
        legalEntityId: entity.id,
        code: 'DE',
        name: 'Standort München',
      });
      await siteService.addSiteMembership(site.id, { userId: user.id });
      return site.id;
    });
  }

  const useSite = (siteId: string) =>
    auth(api().patch('/api/me/active-site')).send({ siteId }).expect(200);

  /** Lines of a revenue group need their own mapping rule before the German company can issue them. */
  async function mapForExport(sourceCategoryKey: string, taxRate: number) {
    const profile = await prisma.legalEntityAccountingProfile.findFirstOrThrow({
      where: { legal_entity: { country_iso: 'DE' } },
    });
    await prisma.legalEntityAccountingProfile.update({
      where: { id: profile.id },
      data: {
        mapping_rules: [
          ...(profile.mapping_rules as Prisma.JsonArray),
          {
            sourceCategoryKey,
            sourceCategoryLabel: sourceCategoryKey,
            taxMode: 'STANDARD',
            taxRate: taxRate.toFixed(2),
            revenueAccount: '8400',
            taxTreatment: 'automatic',
          },
        ],
      },
    });
  }

  async function setLaborRevenueGroup(taxRate: number) {
    const group = await prisma.revenueGroup.create({
      data: {
        tenant_id: tenantId,
        name: `Arbeit ${taxRate}`,
        tax_rate: taxRate,
        account_number: '8400',
      },
    });
    await prisma.financeSettings.upsert({
      where: { tenant_id: tenantId },
      update: { default_revenue_group_labor_id: group.id },
      create: {
        tenant_id: tenantId,
        default_revenue_group_labor_id: group.id,
        workshop_order_prefix: 'WO',
      },
    });
    await mapForExport(`revenue_group:${group.id}`, taxRate);
  }

  /** An order at the active site with one labor line of 100.00 net, still open. */
  async function orderWithLabor() {
    const vehicleId = await createWorkshopVehicle(prisma, customerId);
    const order = await auth(api().post('/api/workshop/orders'))
      .send({ customerId, vehicleId, odometer: 1000, fuelLevel: 50 })
      .expect(201);
    const orderId = order.body.id as string;
    const task = await auth(api().post(`/api/workshop/orders/${orderId}/tasks`))
      .send({ title: 'Service' })
      .expect(201);
    const taskPath = `/api/workshop/orders/${orderId}/tasks/${task.body.id}`;
    await auth(api().patch(`${taskPath}/line-items`))
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'LABOR',
            itemNo: 'LAB-1',
            description: 'Inspection',
            qty: 1,
            unitPrice: 100,
          },
        ],
      })
      .expect(200);
    return orderId;
  }

  async function complete(orderId: string) {
    await prisma.workshopTask.updateMany({
      where: { workshop_order_id: orderId },
      data: { status: 'DONE' },
    });
    await prisma.workshopOrder.update({
      where: { id: orderId },
      data: { status: 'COMPLETED' },
    });
    return orderId;
  }

  /** Quoted orders are still open: an estimate cannot be started on a completed order. */
  const completedOrder = async () => complete(await orderWithLabor());

  const previewRate = async (orderId: string) =>
    (
      await auth(api().get(`/api/workshop/orders/${orderId}/vat-rates`)).expect(
        200,
      )
    ).body.LABOR as string;

  async function quoteRate(orderId: string) {
    const created = await auth(
      api().post(`/api/workshop/orders/${orderId}/estimates`),
    ).expect(201);
    const version = await auth(
      api().get(`/api/workshop/estimates/${created.body.versions[0].id}`),
    ).expect(200);
    return version.body.draft_preview.lines[0].tax_rate as string;
  }

  const draft = async (orderId: string) =>
    (
      await auth(api().post('/api/invoices/drafts'))
        .send({
          workshopOrderId: orderId,
          estimateOverrideReason: 'Synthetic test override',
        })
        .expect(201)
    ).body.id as string;

  const issue = (invoiceId: string) =>
    auth(api().patch(`/api/invoices/${invoiceId}/issue`));

  const stored = (invoiceId: string) =>
    prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
      include: { items: true },
    });

  async function expectSameRateEverywhere(
    siteId: string,
    rate: string,
    gross: string,
  ) {
    await useSite(siteId);
    const orderId = await orderWithLabor();
    expect(await quoteRate(orderId)).toBe(rate);
    await complete(orderId);
    expect(await previewRate(orderId)).toBe(rate);

    const invoiceId = await draft(orderId);
    const drafted = await stored(invoiceId);
    expect(drafted.items.map((item) => item.tax_rate.toFixed(2))).toEqual([
      rate,
    ]);
    expect(drafted.total_gross.toFixed(2)).toBe(gross);

    await issue(invoiceId).expect(200);
    const issued = await stored(invoiceId);
    expect(issued.status).toBe('ISSUED');
    expect(
      (issued.snapshot as { items: Array<{ tax_rate: string }> }).items.map(
        (item) => Number(item.tax_rate),
      ),
    ).toEqual([Number(rate)]);
    expect(issued.total_gross.toFixed(2)).toBe(gross);
  }

  it('WHEN no revenue group applies THEN the Austrian company gets 20% in preview, quote, draft and invoice', async () => {
    await expectSameRateEverywhere(atSiteId, '20.00', '120.00');
  });

  it('WHEN no revenue group applies THEN the German company gets 19% in preview, quote, draft and invoice', async () => {
    await expectSameRateEverywhere(deSiteId, '19.00', '119.00');
  });

  it('WHEN a revenue group applies THEN its rate wins over the country in the Austrian company', async () => {
    await setLaborRevenueGroup(10);
    await useSite(atSiteId);
    const orderId = await orderWithLabor();
    expect(await quoteRate(orderId)).toBe('10.00');
    await complete(orderId);
    expect(await previewRate(orderId)).toBe('10.00');
    const drafted = await stored(await draft(orderId));
    expect(drafted.items[0].tax_rate.toFixed(2)).toBe('10.00');
    expect(drafted.total_gross.toFixed(2)).toBe('110.00');
  });

  it('WHEN a revenue group applies THEN its rate wins over the country in the German company', async () => {
    await setLaborRevenueGroup(7);
    await expectSameRateEverywhere(deSiteId, '7.00', '107.00');
  });

  it('WHEN the revenue group rate does not exist in the country THEN a new line takes the standard rate', async () => {
    await setLaborRevenueGroup(20);
    await useSite(deSiteId);
    const orderId = await completedOrder();

    expect(await previewRate(orderId)).toBe('19.00');
    const drafted = await stored(await draft(orderId));
    expect(drafted.items[0].tax_rate.toFixed(2)).toBe('19.00');
  });

  it('WHEN a stored line rate is not allowed in the country THEN issuing is refused and the draft stays unnumbered', async () => {
    await useSite(deSiteId);
    const orderId = await completedOrder();
    // The line editor refuses such a rate, so write it as data from before the check would be.
    await prisma.workshopTaskLineItem.updateMany({
      where: { workshop_task: { workshop_order_id: orderId } },
      data: { tax_rate: 20 },
    });
    const invoiceId = await draft(orderId);

    const refused = await issue(invoiceId).expect(400);

    expect(refused.body).toMatchObject({
      code: 'INVOICE_ITEM_TAX_RATE_NOT_ALLOWED',
      message: 'The VAT rate of line 1 must be one of 19, 7, 0 percent.',
    });
    const after = await stored(invoiceId);
    expect([after.status, after.invoice_number]).toEqual(['DRAFT', null]);
  });

  it('WHEN a German line is entered gross THEN the net price is worked back with 19%', async () => {
    await useSite(deSiteId);
    const vehicleId = await createWorkshopVehicle(prisma, customerId);
    const order = await auth(api().post('/api/workshop/orders'))
      .send({ customerId, vehicleId, odometer: 1000, fuelLevel: 50 })
      .expect(201);
    const task = await auth(
      api().post(`/api/workshop/orders/${order.body.id}/tasks`),
    )
      .send({ title: 'Service' })
      .expect(201);
    await auth(
      api().patch(
        `/api/workshop/orders/${order.body.id}/tasks/${task.body.id}/line-items`,
      ),
    )
      .send({
        expectedLineItemsVersion: 0,
        items: [
          {
            type: 'LABOR',
            itemNo: 'LAB-1',
            description: 'Inspection',
            qty: 1,
            unitPrice: 0,
            grossUnitPrice: 119,
          },
        ],
      })
      .expect(200);

    const line = await prisma.workshopTaskLineItem.findFirstOrThrow({
      where: { workshop_task_id: task.body.id },
    });
    expect(line.unit_price.toFixed(2)).toBe('100.00');
  });

  it('WHEN the order belongs to another site THEN its rates are not found', async () => {
    await useSite(atSiteId);
    const orderId = await completedOrder();
    await useSite(deSiteId);

    await auth(api().get(`/api/workshop/orders/${orderId}/vat-rates`)).expect(
      404,
    );
  });
});
