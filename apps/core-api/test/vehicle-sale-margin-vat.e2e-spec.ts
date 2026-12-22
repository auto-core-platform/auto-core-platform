import request from 'supertest';
import { buildDatevAllocationRules } from '../src/finance/accounting-export/accounting-export-allocation-rules.js';
import { buildInvoiceRows } from '../src/finance/accounting-export/accounting-export-booking-rows.js';
import {
  createVehicleStockSuite,
  disposeVehicleStockSuite,
  vin,
} from './helpers/vehicle-stock-suite.js';

/**
 * AUT-3568: costs never lower the margin VAT. Purchase 10,000, costs 2,400: the VAT is computed on sale
 * price minus 10,000, at the rate of the selling legal entity's country.
 */
describe('Vehicle sale margin VAT on the purchase price (e2e)', () => {
  let suite: Awaited<ReturnType<typeof createVehicleStockSuite>>;

  beforeAll(async () => {
    suite = await createVehicleStockSuite();
  });

  afterAll(async () => {
    await disposeVehicleStockSuite(suite);
  });

  const http = () => suite.app.getHttpServer();
  const auth = () => `Bearer ${suite.authToken}`;
  const get = (url: string, token = auth()) =>
    request(http()).get(url).set('Authorization', token).expect(200);

  async function stockWithCosts(tag: string) {
    const { received } = await suite.createAndReceive({
      vin: vin(tag),
      sellerType: 'VENDOR',
      price: 10000,
    });
    const vehicleId = received.vehicle_id as string;
    await request(http())
      .post(`/api/vehicle-stock/${vehicleId}/costs`)
      .set('Authorization', auth())
      .send({ category: 'PAINT', amount: 2400, supplier: 'Lackiererei' })
      .expect(201);
    return vehicleId;
  }

  async function draftSale(vehicleId: string, salePrice: number) {
    const created = await request(http())
      .post('/api/vehicle-sales')
      .set('Authorization', auth())
      .send({
        vehicle_id: vehicleId,
        customer_id: suite.buyerId,
        sale_price: salePrice,
      })
      .expect(201);
    return created.body.id as string;
  }

  const finalize = (saleId: string) =>
    request(http())
      .post(`/api/vehicle-sales/${saleId}/finalize`)
      .set('Authorization', auth());

  /** The margin VAT the DATEV export books for this invoice: the rows on the margin VAT account. */
  async function exportedMarginVat(invoiceId: string) {
    const invoice = await suite.prisma.invoice.findFirstOrThrow({
      where: { id: invoiceId, tenant_id: suite.tenantId },
      include: { items: true },
    });
    const rules = buildDatevAllocationRules({
      enabled: true,
      vatAccount: '1776',
    });
    const rows = buildInvoiceRows(
      invoice,
      invoice.date.toISOString().slice(0, 10),
      rules,
    );
    // The net sale is booked as well, so an empty export cannot pass as "no VAT".
    expect(rows.length).toBeGreaterThan(0);
    return rows
      .filter((row) => row.revenueAccount === '1776')
      .map((row) => row.tax);
  }

  async function sell(vehicleId: string, salePrice: number) {
    const saleId = await draftSale(vehicleId, salePrice);
    const preview = await get(`/api/vehicle-sales/${saleId}`);
    const finalized = await finalize(saleId).expect(201);
    const sale = await suite.prisma.vehicleSale.findFirstOrThrow({
      where: { id: saleId },
    });
    return {
      saleId,
      preview: preview.body,
      invoice: finalized.body.invoice,
      sale,
    };
  }

  it.each([
    ['VAT-16000', 16000, '1000.00'],
    ['VAT-12000', 12000, '333.33'],
    ['VAT-9000', 9000, '0.00'],
  ])(
    'AT %s: preview, invoice, snapshot and export agree on the VAT of sale %d',
    async (tag, salePrice, vat) => {
      const vehicleId = await stockWithCosts(tag);
      const sold = await sell(vehicleId, salePrice);

      expect(Number(sold.preview.margin_vat_preview).toFixed(2)).toBe(vat);
      expect(Number(sold.preview.purchase_price_preview)).toBe(10000);
      expect(Number(sold.preview.cost_basis_preview)).toBe(12400);
      expect(Number(sold.invoice.total_tax).toFixed(2)).toBe(vat);
      expect(sold.sale.margin_vat_snapshot?.toFixed(2)).toBe(vat);
      expect(sold.sale.purchase_price_snapshot?.toFixed(2)).toBe('10000.00');
      expect(await exportedMarginVat(sold.invoice.id)).toEqual(
        vat === '0.00' ? [] : [vat],
      );
      // Rohertrag keeps counting all costs.
      expect(sold.sale.cost_basis_snapshot?.toFixed(2)).toBe('12400.00');
    },
  );

  it('uses 19 % for a German selling entity, in the preview, the invoice, the export and the stock report', async () => {
    const vehicleId = await stockWithCosts('VAT-DE');
    const setCountry = (country_iso: 'AT' | 'DE') =>
      suite.prisma.legalEntity.updateMany({
        where: { tenant_id: suite.tenantId },
        data: { country_iso },
      });
    await setCountry('DE');
    try {
      const saleId = await draftSale(vehicleId, 16000);
      const report = await get(
        '/api/vehicle-stock/reports/stock-age?limit=100',
      );
      const row = report.body.data.find(
        (entry: { id: string }) => entry.id === vehicleId,
      );
      // 16,000 - 12,400 cost - 957.98 VAT
      expect(row.calculated_profit).toBe('2642.02');
      const preview = await get(`/api/vehicle-sales/${saleId}`);
      expect(Number(preview.body.margin_vat_preview)).toBe(957.98);
      const finalized = await finalize(saleId).expect(201);
      expect(Number(finalized.body.invoice.total_tax)).toBe(957.98);
      expect(await exportedMarginVat(finalized.body.invoice.id)).toEqual([
        '957.98',
      ]);
    } finally {
      await setCountry('AT');
    }
  });

  it('refuses to invoice without a recorded purchase price instead of taxing against 0', async () => {
    const vehicleId = await stockWithCosts('VAT-NOPRICE');
    await suite.prisma.vehicleLedgerEntry.deleteMany({
      where: {
        tenant_id: suite.tenantId,
        vehicle_id: vehicleId,
        entry_type: 'PURCHASE',
      },
    });
    const saleId = await draftSale(vehicleId, 16000);
    const preview = await get(`/api/vehicle-sales/${saleId}`);
    expect(preview.body.purchase_price_missing).toBe(true);
    expect(preview.body.margin_vat_preview).toBeNull();

    const refused = await finalize(saleId).expect(422);
    expect(refused.body.code).toBe('VEHICLE_SALE_PURCHASE_PRICE_MISSING');
    const sale = await suite.prisma.vehicleSale.findFirstOrThrow({
      where: { id: saleId },
    });
    expect(sale.status).toBe('DRAFT');
  });

  it('lists an old sale with costs in the VAT base without changing it, only for its own tenant', async () => {
    const vehicleId = await stockWithCosts('VAT-OLD');
    const sold = await sell(vehicleId, 16000);
    // What a sale invoiced under vehicle-margin-v1 stored: VAT on 16,000 - 12,400.
    await suite.prisma.vehicleSale.update({
      where: { id: sold.saleId },
      data: { purchase_price_snapshot: null, margin_vat_snapshot: 600 },
    });

    const list = await get('/api/vehicle-stock/reports/margin-vat-corrections');
    expect(list.body.data).toEqual([
      expect.objectContaining({
        sale_id: sold.saleId,
        invoice_number: sold.invoice.invoice_number,
        sale_price: '16000.00',
        purchase_price: '10000.00',
        tax_old: '600.00',
        tax_new: '1000.00',
        difference: '400.00',
        exported: false,
      }),
    ]);
    const unchanged = await suite.prisma.vehicleSale.findFirstOrThrow({
      where: { id: sold.saleId },
    });
    expect(unchanged.margin_vat_snapshot?.toFixed(2)).toBe('600.00');

    const foreign = await get(
      '/api/vehicle-stock/reports/margin-vat-corrections',
      `Bearer ${suite.otherAuthToken}`,
    );
    expect(foreign.body.data).toEqual([]);
  });
});
