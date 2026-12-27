import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { PrismaService } from '../src/prisma/prisma.service.js';
import { createTenantAwarePrisma } from './tenant-test-utils.js';
import { InvoicePdfRenderer } from '../src/invoices/invoice-pdf.renderer.js';
import { installTypst } from '../src/pdf-typst/typst-pdf.spec.support.js';
import { InvoicePdfService } from '../src/invoices/invoice-pdf.service.js';
import { InvoicesModule } from '../src/invoices/invoices.module.js';
import { MARGIN_SCHEME_LEGAL_NOTES } from '../src/invoices/margin-scheme-legal-notes.js';
import {
  lettersAndDigits,
  normalizePdfText,
  readPdfText,
} from './pdf-text-test-utils.js';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  fiscalLockDate,
  vin,
} from './helpers/vehicle-stock-suite.js';
import type { VehicleStockSuite } from './helpers/vehicle-stock-suite.js';
import { seedTenantLockDate } from './fiscal-lock-test-utils.js';
import { calendarDateInTimeZone } from '../src/sales/helpers/invoice-number.helpers.js';

describe('Vehicle stock trading (e2e)', () => {
  let app: INestApplication;
  let basePrisma: PrismaService;
  let prisma: PrismaService;
  let tenantId: string;
  let otherTenantId: string;
  let authToken: string;
  let otherAuthToken: string;
  let buyerId: string;
  let createAndReceive: VehicleStockSuite['createAndReceive'];

  beforeAll(async () => {
    installTypst();
    ({
      app,
      basePrisma,
      prisma,
      tenantId,
      otherTenantId,
      authToken,
      otherAuthToken,
      buyerId,
      createAndReceive,
    } = await createVehicleStockSuite());
  });

  afterAll(async () => {
    await disposeVehicleStockSuite({
      app,
      basePrisma,
      prisma,
      tenantId,
      otherTenantId,
    });
  });

  it('charges zero margin VAT when sale price is below cost', async () => {
    const { received } = await createAndReceive({
      vin: vin('LOSS01'),
      sellerType: 'VENDOR',
      price: 10000,
    });

    const saleRes = await request(app.getHttpServer())
      .post('/api/vehicle-sales')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        vehicle_id: received.vehicle_id,
        customer_id: buyerId,
        sale_price: 9000,
      })
      .expect(201);

    const finalized = await request(app.getHttpServer())
      .post(`/api/vehicle-sales/${saleRes.body.id}/finalize`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);

    expect(Number(finalized.body.invoice.total_tax)).toBe(0);

    // AUT-3598: the stock detail of the sold car names date, buyer, invoice and result.
    const detail = await request(app.getHttpServer())
      .get(`/api/vehicle-stock/${received.vehicle_id}`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(200);
    expect(detail.body.sold_sale).toMatchObject({
      id: saleRes.body.id,
      sale_price: '9000.00',
      gross_margin_eur: '-1000.00',
      cost_basis_snapshot: '10000.00',
      // Only the day is shown; the stored time of day is the invoice's own.
      // The stored invoice date is the Vienna day; the finalize response still carries the instant.
      sold_on: expect.stringContaining(
        calendarDateInTimeZone(new Date(finalized.body.invoice.date)),
      ),
      buyer_name: expect.any(String),
      invoice: { id: finalized.body.invoice.id },
    });
  });

  it('rejects a sale against another tenant vehicle', async () => {
    const { received } = await createAndReceive({
      vin: vin('XTS01'),
      sellerType: 'VENDOR',
    });

    await request(app.getHttpServer())
      .post('/api/vehicle-sales')
      .set('Authorization', `Bearer ${otherAuthToken}`)
      .send({
        vehicle_id: received.vehicle_id,
        customer_id: buyerId,
        sale_price: 12000,
      })
      .expect(404);
  });

  it('reserves a stock vehicle for a same-tenant customer', async () => {
    const { received } = await createAndReceive({
      vin: vin('RSV01'),
      sellerType: 'VENDOR',
    });
    const vehicleId = received.vehicle_id as string;

    const reserved = await request(app.getHttpServer())
      .patch(`/api/vehicle-stock/${vehicleId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ reserved_for_customer_id: buyerId })
      .expect(200);

    expect(reserved.body.stock_status).toBe('RESERVED');
    expect(reserved.body.reserved_for_customer.id).toBe(buyerId);

    const otherPrisma = createTenantAwarePrisma(basePrisma, otherTenantId);
    const foreignBuyer = await otherPrisma.customer.create({
      data: {
        tenant_id: otherTenantId,
        first_name: 'Foreign',
        last_name: 'Buyer',
        email: 'foreign-buyer@test.com',
        type: 'PRIVATE',
      },
    });

    await request(app.getHttpServer())
      .patch(`/api/vehicle-stock/${vehicleId}`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({ reserved_for_customer_id: foreignBuyer.id })
      .expect(404);
  });

  it('rejects sale finalize when the posting date is fiscally locked', async () => {
    const { received } = await createAndReceive({
      vin: vin('LOCK02'),
      sellerType: 'VENDOR',
    });

    const saleRes = await request(app.getHttpServer())
      .post('/api/vehicle-sales')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        vehicle_id: received.vehicle_id,
        customer_id: buyerId,
        sale_price: 12000,
      })
      .expect(201);

    // The API only accepts past lock dates (AUT-1639); seed the future lock directly.
    await seedTenantLockDate(prisma, tenantId, new Date(fiscalLockDate));

    try {
      const lockedResponse = await request(app.getHttpServer())
        .post(`/api/vehicle-sales/${saleRes.body.id}/finalize`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(422);

      expect(lockedResponse.body.code).toBe('FISCAL_PERIOD_LOCKED');
    } finally {
      await seedTenantLockDate(prisma, tenantId, null);
    }
  });

  it('AT dealer vehicle sale produces an AT-wording invoice PDF and a matching Stornorechnung', async () => {
    // AUT-349: the AT seller freezes AT wording in the snapshot; margin VAT is never printed.
    const seller = await prisma.legalEntity.findFirstOrThrow({
      where: { tenant_id: tenantId },
    });
    expect(seller.country_iso).toBe('AT');

    const { received } = await createAndReceive({
      vin: vin('AT-PDF'),
      sellerType: 'VENDOR',
    });
    const created = await request(app.getHttpServer())
      .post('/api/vehicle-sales')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        vehicle_id: received.vehicle_id,
        customer_id: buyerId,
        sale_price: 12000,
        contract_concluded_at: '2026-10-02',
        handed_over_at: '2026-10-08',
      })
      .expect(201);
    const invoiceId = await issueInvoice(created.body.id);

    const committed = await prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
      select: { date: true, snapshot: true },
    });
    expect(committed.snapshot).toMatchObject({
      tax_mode: 'MARGIN_SCHEME',
      seller: { country_iso: 'AT' },
      margin: {
        calculation_profile: 'vehicle-margin-v2',
        cost_basis: '10000.00',
        purchase_price: '10000.00',
        margin_tax: '333.33',
        tax_rate: '20.00',
      },
    });

    const invoiceText = await renderInvoicePdfText(invoiceId);
    expect(lettersAndDigits(invoiceText)).toContain(
      lettersAndDigits(MARGIN_SCHEME_LEGAL_NOTES.AT),
    );
    expect(lettersAndDigits(invoiceText)).not.toContain(
      lettersAndDigits('§ 25a UStG'),
    );
    expect(lettersAndDigits(invoiceText)).toContain(
      lettersAndDigits('Brutto: 12000.00'),
    );
    expect(invoiceText).not.toContain('Umsatzsteuer');
    // Margin VAT on a 12000 sale over a 10000 cost basis at 20% is 333.33, and the cost basis is
    // 10000.00; neither is printed. The decimal point is optional because pdf.js may drop it.
    expect(invoiceText).not.toMatch(/333\.?33/);
    expect(invoiceText).not.toMatch(/10000\.?00/);

    // A credit note may not predate its invoice, and the invoice is dated when the sale is finalized,
    // so the credit date comes from the invoice rather than a fixed calendar date.
    const credit = await request(app.getHttpServer())
      .post(`/api/invoices/${invoiceId}/credit-notes`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        date: committed.date.toISOString().slice(0, 10),
        reason: 'AT Stornierung Fahrzeugverkauf',
        mode: 'FULL',
      })
      .expect(201);
    await request(app.getHttpServer())
      .post(`/api/credit-notes/${credit.body.id}/finalize`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        expectedVersion: 1,
        idempotencyKey: `at-margin-stornorechnung-${invoiceId}`,
      })
      .expect(201);

    // The Stornorechnung renders from this frozen full-document snapshot (ADR-0023).
    const stornorechnung = await prisma.creditNote.findFirstOrThrow({
      where: { id: credit.body.id },
      select: { snapshot: true },
    });
    expect(stornorechnung.snapshot).toMatchObject({
      document_kind: 'CREDIT_NOTE',
      credit_title: 'Stornorechnung',
      tax_mode: 'MARGIN_SCHEME',
      seller: { country_iso: 'AT' },
      tax_breakdown: [],
      total_tax: '0.00',
    });
  });

  /** Finalizes the sale and returns the id of its invoice. */
  async function issueInvoice(saleId: string): Promise<string> {
    const finalized = await request(app.getHttpServer())
      .post(`/api/vehicle-sales/${saleId}/finalize`)
      .set('Authorization', `Bearer ${authToken}`)
      .expect(201);
    return finalized.body.invoice.id;
  }

  // The site day of the test seller (Europe/Vienna), optionally some days back.
  function siteDay(daysBack = 0): string {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Europe/Vienna',
    }).format(new Date(Date.now() - daysBack * 86_400_000));
  }

  /** Invoices a fresh sale; returns the sale and what the invoice stores. */
  async function invoiceSale(tag: string, handedOverAt: string | null) {
    const { received } = await createAndReceive({
      vin: vin(tag),
      sellerType: 'VENDOR',
    });
    const created = await request(app.getHttpServer())
      .post('/api/vehicle-sales')
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        vehicle_id: received.vehicle_id,
        customer_id: buyerId,
        sale_price: 12000,
        handed_over_at: handedOverAt,
      })
      .expect(201);
    const invoiceId = await issueInvoice(created.body.id);
    return {
      saleId: created.body.id as string,
      invoiceId,
      stored: await storedSupply(invoiceId),
    };
  }

  async function storedSupply(invoiceId: string) {
    const invoice = await prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId },
      select: {
        date: true,
        supply_date_from: true,
        supply_date_to: true,
        snapshot: true,
      },
    });
    const snapshot = invoice.snapshot as {
      supply_date_from: string;
      supply_date_to: string;
    };
    return {
      invoiceDay: invoice.date.toISOString().slice(0, 10),
      columns: [invoice.supply_date_from, invoice.supply_date_to].map((date) =>
        date?.toISOString().slice(0, 10),
      ),
      snapshot: [snapshot.supply_date_from, snapshot.supply_date_to],
    };
  }

  it('AUT-4445: a handover before the invoice day is the date of supply on invoice, snapshot and PDF', async () => {
    const handover = siteDay(40);
    const { saleId, invoiceId, stored } = await invoiceSale('SUP01', handover);

    expect(stored.invoiceDay).not.toBe(handover);
    expect(stored.columns).toEqual([handover, handover]);
    expect(stored.snapshot).toEqual([handover, handover]);
    const [year, month, day] = handover.split('-');
    expect(lettersAndDigits(await renderInvoicePdfText(invoiceId))).toContain(
      lettersAndDigits(`Leistungsdatum: ${day}.${month}.${year}`),
    );

    // A later correction of the handover date leaves the issued invoice alone.
    await request(app.getHttpServer())
      .post(`/api/vehicle-sales/${saleId}/gewaehrleistung-correction`)
      .set('Authorization', `Bearer ${authToken}`)
      .send({
        reason: 'Handover was a day later',
        handed_over_at: siteDay(39),
        buyer_is_consumer: true,
        gewaehrleistung_shortened_negotiated: false,
      })
      .expect(201);
    expect(await storedSupply(invoiceId)).toEqual(stored);
  });

  it('AUT-4445: a handover on the invoice day is the date of supply', async () => {
    const handover = siteDay();
    const { stored } = await invoiceSale('SUP02', handover);

    expect(stored.columns).toEqual([handover, handover]);
    expect(stored.snapshot).toEqual([handover, handover]);
  });

  it('AUT-4445: without a handover date the invoice day is the date of supply', async () => {
    const { stored } = await invoiceSale('SUP03', null);

    const invoiceDay = [stored.invoiceDay, stored.invoiceDay];
    expect(stored.columns).toEqual(invoiceDay);
    expect(stored.snapshot).toEqual(invoiceDay);
  });

  /** Renders the invoice with the real renderer and returns the PDF text. */
  async function renderInvoicePdfText(invoiceId: string): Promise<string> {
    // The archive fixture stubs the renderer for this suite; restore the real one for this render only.
    const invoicePdfService = app.select(InvoicesModule).get(InvoicePdfService);
    const invoiceRenderer = (
      invoicePdfService as unknown as { renderer: InvoicePdfRenderer }
    ).renderer;
    const stubbedRender = invoiceRenderer.render;
    invoiceRenderer.render =
      InvoicePdfRenderer.prototype.render.bind(invoiceRenderer);
    try {
      await request(app.getHttpServer())
        .post(`/api/invoices/${invoiceId}/pdf`)
        .set('Authorization', `Bearer ${authToken}`)
        .expect(201);
    } finally {
      invoiceRenderer.render = stubbedRender;
    }

    return readRenderedPdfText(`/api/invoices/${invoiceId}/pdf`);
  }

  async function readRenderedPdfText(path: string): Promise<string> {
    const response = await request(app.getHttpServer())
      .get(path)
      .set('Authorization', `Bearer ${authToken}`)
      .buffer(true)
      .parse((res, callback) => {
        const chunks: Buffer[] = [];
        res.on('data', (chunk: Buffer) => chunks.push(chunk));
        res.on('end', () => callback(null, Buffer.concat(chunks)));
      })
      .expect(200);
    const { text } = await readPdfText(response.body as Buffer);
    return normalizePdfText(text);
  }
});
