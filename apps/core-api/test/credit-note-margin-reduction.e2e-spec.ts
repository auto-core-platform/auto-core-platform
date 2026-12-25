import request from 'supertest';
import { buildDatevAllocationRules } from '../src/finance/accounting-export/accounting-export-allocation-rules.js';
import { buildCreditRows } from '../src/finance/accounting-export/accounting-export-booking-rows.js';
import { loadAccountingExportCandidates } from '../src/finance/accounting-export/accounting-export-candidates.js';
import { aggregateRevenueReport } from '../src/finance/finance-revenue-report.aggregate.js';
import { toRenderableCreditNoteSnapshot } from '../src/credit-notes/credit-note-snapshot-render.adapter.js';
import { escapeHtml } from '../src/common/pdf/pdf-layout.js';
import { buildInvoiceTotalsSection } from '../src/invoices/invoice-pdf.layout.js';
import { MARGIN_SCHEME_LEGAL_NOTES } from '../src/invoices/margin-scheme-legal-notes.js';
import { useVehicleStockSuite, vin } from './helpers/vehicle-stock-suite.js';

/**
 * AUT-2947: a gross price reduction on a margin-scheme invoice. Sale 16,400, purchase 12,900, so the margin
 * VAT is 583.33 (AT). 300 off lowers it by 50.00 to 533.33.
 */
describe('Price reduction on a margin-scheme invoice (e2e)', () => {
  const suite = useVehicleStockSuite();

  const http = () => suite.app.getHttpServer();
  const auth = () => `Bearer ${suite.authToken}`;

  async function draftSale(tag: string): Promise<string> {
    const { received } = await suite.createAndReceive({
      vin: vin(tag),
      sellerType: 'VENDOR',
      price: 12900,
    });
    const sale = await request(http())
      .post('/api/vehicle-sales')
      .set('Authorization', auth())
      .send({
        vehicle_id: received.vehicle_id,
        customer_id: suite.buyerId,
        sale_price: 16400,
      })
      .expect(201);
    return sale.body.id as string;
  }

  const finalizeSale = (saleId: string) =>
    request(http())
      .post(`/api/vehicle-sales/${saleId}/finalize`)
      .set('Authorization', auth());

  async function sellUsedCar(tag: string) {
    const saleId = await draftSale(tag);
    const finalized = await finalizeSale(saleId).expect(201);
    const invoice = await suite.prisma.invoice.findFirstOrThrow({
      where: { id: finalized.body.invoice.id, tenant_id: suite.tenantId },
      include: { items: true },
    });
    return {
      saleId,
      invoiceId: invoice.id,
      itemId: invoice.items[0].id,
      // The credit date is the invoice day: never in the future, never before the invoice.
      day: invoice.date.toISOString().slice(0, 10),
      totalTax: invoice.total_tax.toFixed(2),
    };
  }
  type Sold = Awaited<ReturnType<typeof sellUsedCar>>;

  const draft = (sold: Sold, body: object, token = auth()) =>
    request(http())
      .post(`/api/invoices/${sold.invoiceId}/credit-notes`)
      .set('Authorization', token)
      .send({ date: sold.day, reason: 'Kratzer', ...body });

  const amount = (sold: Sold, netAmount: string) => ({
    mode: 'PARTIAL',
    lines: [{ originalItemId: sold.itemId, netAmount }],
  });

  const postFinalizeCredit = (id: string) =>
    request(http())
      .post(`/api/credit-notes/${id}/finalize`)
      .set('Authorization', auth())
      .send({ expectedVersion: 1, idempotencyKey: `aut-2947-${id}` });

  async function finalizeDraft(id: string) {
    await postFinalizeCredit(id).expect(201);
    return suite.prisma.creditNote.findFirstOrThrow({
      where: { id, tenant_id: suite.tenantId },
      include: {
        items: { include: { original_invoice_item: true } },
        original_invoice: true,
      },
    });
  }

  async function credit(sold: Sold, body: object) {
    const created = await draft(sold, body).expect(201);
    return finalizeDraft(created.body.id as string);
  }

  const marginReport = (sold: Sold) =>
    request(http())
      .get('/api/vehicle-stock/reports/margin')
      .query({ from: sold.day, to: sold.day })
      .set('Authorization', auth())
      .expect(200);

  const taxOf = (note: { snapshot: unknown }) =>
    (note.snapshot as { margin: { margin_tax: string } }).margin.margin_tax;

  it('takes 300 € off: no VAT on the document, 50.00 € less tax, report and export agree', async () => {
    const sold = await sellUsedCar('CNR-2947A');
    expect(sold.totalTax).toBe('583.33');

    const note = await credit(sold, amount(sold, '300.00'));

    expect(note.total_gross.toFixed(2)).toBe('300.00');
    expect(note.total_tax.toFixed(2)).toBe('0.00');
    expect(taxOf(note)).toBe('50.00');
    expect(note.credit_number).toEqual(expect.any(String));
    expect(note.snapshot).toMatchObject({
      credit_title: 'Rechnungskorrektur',
      original_document: { id: sold.invoiceId },
      tax_breakdown: [],
    });

    const html = buildInvoiceTotalsSection(
      toRenderableCreditNoteSnapshot(
        note.snapshot,
        note.credit_number,
        note.id,
      )!,
      escapeHtml,
    );
    expect(html).toContain(MARGIN_SCHEME_LEGAL_NOTES.AT);
    expect(html).not.toContain('Umsatzsteuer');
    expect(html).not.toContain('50.00 ');
    expect(html).not.toContain('50,00 €');

    const revenue = aggregateRevenueReport({
      period: { from: sold.day, to: sold.day, timezone: 'Europe/Vienna' },
      site_id: null,
      invoices: [],
      creditNotes: [note],
    });
    expect([
      revenue.totals.net.toString(),
      revenue.totals.vat.toString(),
      revenue.totals.gross.toString(),
    ]).toEqual(['-250', '-50', '-300']);

    const margin = await marginReport(sold);
    expect(
      margin.body.data.find(
        (row: { credit_note_id: string | null }) =>
          row.credit_note_id === note.id,
      ),
    ).toMatchObject({ sale_price: '-250.00', gross_margin_eur: '-250.00' });

    const rows = buildCreditRows(
      note,
      buildDatevAllocationRules({ enabled: true, vatAccount: '1776' }),
    );
    expect(rows.map((row) => row.documentDate)).toEqual([sold.day, sold.day]);
    expect(rows.find((row) => row.revenueAccount === '1776')).toMatchObject({
      tax: '50.00',
      polarity: 'H',
    });
  });

  it('adds several reductions up to the rest at most, and the full credit takes the remaining tax', async () => {
    const sold = await sellUsedCar('CNR-2947B');
    await credit(sold, amount(sold, '300.00'));
    // 3,200 of margin are left (533.33); 4,000 more lower the tax to 0, not below.
    const second = await credit(sold, amount(sold, '4000.00'));
    expect(taxOf(second)).toBe('533.33');

    const tooMuch = await draft(sold, amount(sold, '12100.01')).expect(409);
    expect(tooMuch.body.code).toBe('CREDIT_LIMIT_EXCEEDED');

    // Not yet fully credited: the vehicle cannot go back into stock.
    const reversal = await request(http())
      .get(`/api/vehicle-sales/${sold.saleId}/reversal`)
      .set('Authorization', auth())
      .expect(200);
    expect(reversal.body.blockedCode).toBe(
      'VEHICLE_SALE_REVERSAL_NOT_FULLY_CREDITED',
    );

    const rest = await credit(sold, { mode: 'FULL' });
    expect(rest.total_gross.toFixed(2)).toBe('12100.00');
    expect(taxOf(rest)).toBe('0.00');

    const after = await request(http())
      .get(`/api/vehicle-sales/${sold.saleId}/reversal`)
      .set('Authorization', auth())
      .expect(200);
    expect(after.body.eligible).toBe(true);

    const margin = await marginReport(sold);
    const net = margin.body.data
      .filter((row: { id: string }) => row.id === sold.saleId)
      .reduce(
        (sum: number, row: { sale_price: string }) =>
          sum + Number(row.sale_price),
        0,
      );
    expect(net).toBeCloseTo(0, 2);
  });

  it('exports a reduction in its own month, not in the month of the sale', async () => {
    // Only DATEV books margin documents, so the seller is German: 19 % instead of 20 %.
    const setSeller = (data: {
      country_iso: 'AT' | 'DE';
      vat_id: string | null;
      tax_number: string | null;
    }) =>
      suite.prisma.legalEntity.updateMany({
        where: { tenant_id: suite.tenantId },
        data,
      });
    await setSeller({
      country_iso: 'DE',
      vat_id: null,
      tax_number: '27/010/12345',
    });
    try {
      const sold = await sellUsedCar('CNR-2947D');
      // 40 days earlier is always a different calendar month than the reduction.
      const saleDate = new Date(`${sold.day}T12:00:00.000Z`);
      saleDate.setUTCDate(saleDate.getUTCDate() - 40);
      await suite.prisma.invoice.update({
        where: { id: sold.invoiceId },
        data: { date: saleDate },
      });
      const note = await credit(sold, amount(sold, '300.00'));

      const rules = buildDatevAllocationRules({
        enabled: true,
        vatAccount: '1776',
      });
      const exportOfMonth = (day: Date) =>
        loadAccountingExportCandidates(
          suite.prisma,
          suite.tenantId,
          suite.legalEntityId,
          new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth(), 1)),
          new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + 1, 0)),
          rules,
        );

      const saleMonth = await exportOfMonth(saleDate);
      expect(saleMonth.map((entry) => entry.id)).toContain(sold.invoiceId);
      expect(saleMonth.map((entry) => entry.id)).not.toContain(note.id);

      const reductionMonth = await exportOfMonth(note.date);
      expect(reductionMonth.map((entry) => entry.id)).not.toContain(
        sold.invoiceId,
      );
      const reduction = reductionMonth.find((entry) => entry.id === note.id);
      expect(reduction?.blockers).toEqual([]);
      expect(reduction?.rows).toContainEqual(
        expect.objectContaining({
          revenueAccount: '1776',
          tax: '47.90',
          polarity: 'H',
        }),
      );
    } finally {
      await setSeller({
        country_iso: 'AT',
        vat_id: 'ATU12345678',
        tax_number: null,
      });
    }
  });

  /** From now on the buyer only accepts a structured e-invoice. */
  const mandateEInvoice = () =>
    suite.prisma.eInvoiceRecipientRequirement.create({
      data: {
        tenant_id: suite.tenantId,
        legal_entity_id: suite.legalEntityId,
        customer_id: suite.buyerId,
        customer_type: 'B2B',
        required_profile: 'ZUGFERD_EN16931',
      },
    });

  /** Everything that handing out a number would change. */
  const numbering = async () => {
    const where = { tenant_id: suite.tenantId };
    return {
      invoices: await suite.prisma.invoiceSequence.findMany({
        where,
        orderBy: { id: 'asc' },
      }),
      creditNotes: await suite.prisma.creditNoteSequence.findMany({
        where,
        orderBy: { id: 'asc' },
      }),
      invoiceCount: await suite.prisma.invoice.count({ where }),
    };
  };

  async function marginSaleToIssue() {
    const saleId = await draftSale('CNR-4293A');
    return {
      issue: () => finalizeSale(saleId),
      assertUnissued: async () => {
        await expect(
          suite.prisma.vehicleSale.findFirstOrThrow({
            where: { id: saleId, tenant_id: suite.tenantId },
          }),
        ).resolves.toMatchObject({ status: 'DRAFT' });
      },
    };
  }

  async function marginCreditToIssue() {
    const sold = await sellUsedCar('CNR-4293B');
    const created = await draft(sold, { mode: 'FULL' }).expect(201);
    const id = created.body.id as string;
    return {
      issue: () => postFinalizeCredit(id),
      assertUnissued: async () => {
        await expect(
          suite.prisma.creditNote.findFirstOrThrow({
            where: { id, tenant_id: suite.tenantId },
          }),
        ).resolves.toMatchObject({ status: 'DRAFT', credit_number: null });
      },
    };
  }

  it.each([
    ['a margin vehicle sale', marginSaleToIssue],
    ['the credit of a margin invoice', marginCreditToIssue],
  ])('EI11: blocks %s before numbering', async (_name, arrange) => {
    // The credit case issues its original invoice here, before the mandate exists.
    const { issue, assertUnissued } = await arrange();
    const before = await numbering();
    const mandate = await mandateEInvoice();
    try {
      const blocked = await issue().expect(409);

      expect(blocked.body.code).toBe('E_INVOICE_MARGIN_SCHEME_UNSUPPORTED');
      await assertUnissued();
      await expect(numbering()).resolves.toEqual(before);
    } finally {
      await suite.prisma.eInvoiceRecipientRequirement.deleteMany({
        where: { id: mandate.id, tenant_id: suite.tenantId },
      });
    }
  });

  it('keeps quantity splits and other tenants out', async () => {
    const sold = await sellUsedCar('CNR-2947C');
    const split = await draft(sold, {
      mode: 'PARTIAL',
      lines: [{ originalItemId: sold.itemId, quantity: '0.5' }],
    }).expect(422);
    expect(split.body.code).toBe('UNSUPPORTED_TAX_PROFILE');

    await draft(
      sold,
      amount(sold, '300.00'),
      `Bearer ${suite.otherAuthToken}`,
    ).expect(404);
  });
});
