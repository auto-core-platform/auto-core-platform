/** AUT-4789: the contract states the same tax figures as the invoice of the sale. */
import { describe, expect, it, jest } from '@jest/globals';
import { InvoiceTaxCase, Prisma } from '@prisma/client';
import {
  buildFinalizeFigures,
  buildVehicleSaleInvoiceData,
} from '../vehicle-sale.finalize.js';
import {
  freezeKaufvertragSigningFacts,
  loadKaufvertragContract,
  type LoadedSale,
} from './kaufvertrag-contract.loader.js';
import { BASE_CONTRACT } from './kaufvertrag-contract.spec.support.js';
import { kaufvertragClauses } from './kaufvertrag-pdf.clauses.js';
import type { KaufvertragSnapshot } from './kaufvertrag-snapshot.js';

const money = (value: number | string) => new Prisma.Decimal(value);

function line(
  position: number,
  type: 'VEHICLE' | 'ACCESSORY',
  quantity: number,
  unit: string,
) {
  return {
    id: `line-${position}`,
    line_type: type,
    position,
    description: type,
    quantity: money(quantity),
    unit_price_gross: money(unit),
    total_gross: money(unit).mul(quantity),
    discount_target_line_id: null,
  };
}

type Scenario = {
  price: string;
  lines?: ReturnType<typeof line>[];
  taxCase?: InvoiceTaxCase;
  margin?: boolean;
};

function draftSale({ price, lines = [], taxCase, margin }: Scenario) {
  return {
    status: 'DRAFT',
    sale_price: money(price),
    tax_case: taxCase ?? InvoiceTaxCase.DOMESTIC,
    margin_waived: false,
    lines,
    vehicle_id: 'vehicle-1',
    customer_id: 'customer-1',
    trade_in_purchase_id: null,
    reservation_deposit_snapshot: null,
    vehicle: {
      tax_scheme: margin ? 'MARGIN' : 'STANDARD',
      inventory_role: 'USED',
      plate: null,
      mileage: 1,
      reserved_for_customer_id: null,
      reservation_deposit: null,
    },
    site: { legal_entity: { country_iso: 'AT', address_city: 'Wien' } },
  } as unknown as LoadedSale;
}

const db = {
  vehicleInspectionRecord: {
    findFirst: jest.fn<() => Promise<null>>().mockResolvedValue(null),
  },
} as unknown as Prisma.TransactionClient;

/** The totals the invoice of the same sale is written with. */
function invoiceTotals(sale: LoadedSale) {
  const figures = buildFinalizeFigures(
    sale as never,
    [
      { entry_type: 'PURCHASE', amount: money(100), createdAt: new Date() },
    ] as never,
    money(20),
    { standard: true, basis: null },
  );
  return buildVehicleSaleInvoiceData({
    tenantId: 'tenant-1',
    posted: {
      ...sale,
      vehicle: { make: 'Demo', model: 'One' },
    } as never,
    ownership: { siteId: 'site-1', legalEntityId: 'entity-1' },
    invoiceDate: new Date(),
    dueDate: new Date(),
    figures,
    language: 'de',
    salePrice: sale.sale_price,
    groups: {},
    lines: sale.lines,
  });
}

async function draftContract(sale: LoadedSale) {
  const { contract } = await loadKaufvertragContract(db, {
    tenantId: 'tenant-1',
    sale,
  });
  return contract;
}

function printed(vat: Awaited<ReturnType<typeof draftContract>>['vat']) {
  const [price] = kaufvertragClauses({
    contract: { ...BASE_CONTRACT, vat },
    sale: { sale_price_eur: '30000.00', handed_over_at: '2026-10-08' },
    warranty: { regime: 'B2B_PER_CONTRACT' },
    garantie: null,
  } as unknown as KaufvertragSnapshot);
  return JSON.stringify(price);
}

describe('Kaufvertrag tax figures (AUT-4789)', () => {
  it.each([
    ['export', InvoiceTaxCase.EXPORT, 'Steuerfreie Ausfuhrlieferung'],
    [
      'EU delivery',
      InvoiceTaxCase.IC_SUPPLY,
      'Steuerfreie innergemeinschaftliche Lieferung',
    ],
  ])(
    '%s: no VAT amount, net is the price, and the tax-free note is printed',
    async (_name, taxCase, note) => {
      const { vat } = await draftContract(
        draftSale({ price: '30000', taxCase }),
      );

      expect(vat).toEqual({
        rate: '0',
        net: '30000.00',
        tax: '0.00',
        tax_free_note: note,
      });
      const text = printed(vat);
      expect(text).toContain('30.000,00');
      expect(text).toContain(note);
      expect(text).not.toContain('Umsatzsteuer');
      expect(text).not.toContain('Differenzbesteuerung');
    },
  );

  it.each([
    [
      '20,000.00 + 500.00',
      '20500',
      line(1, 'ACCESSORY', 1, '500'),
      { net: '17083.34', tax: '3416.67', rounding: '-0.01' },
    ],
    [
      '20,000.00 + 4 × 129.99',
      '20519.96',
      line(1, 'ACCESSORY', 4, '129.99'),
      { net: '17099.99', tax: '3420.00', rounding: '-0.03' },
    ],
  ])(
    '%s: net, VAT and rounding equal the invoice, before and after issuing',
    async (_name, price, extra, expected) => {
      const sale = draftSale({
        price,
        lines: [line(0, 'VEHICLE', 1, '20000'), extra],
      });
      const invoice = invoiceTotals(sale);
      const before = (await draftContract(sale)).vat;

      expect(before).toEqual({ rate: '20', ...expected });
      expect(before?.net).toBe(invoice.total_net.toFixed(2));
      expect(before?.tax).toBe(invoice.total_tax.toFixed(2));
      expect(before?.rounding).toBe(
        invoice.total_gross
          .minus(invoice.total_net)
          .minus(invoice.total_tax)
          .toFixed(2),
      );
      expect(printed(before)).toContain('Rundung');

      const facts = await freezeKaufvertragSigningFacts(db, 'tenant-1', sale);
      const issued = await draftContract({
        ...sale,
        status: 'INVOICED',
        kaufvertrag_signing_facts: facts,
      });
      expect(issued.vat).toEqual(before);
    },
  );

  it('margin-scheme car: no VAT figures, only the margin note', async () => {
    const { vat } = await draftContract(
      draftSale({ price: '18500', margin: true }),
    );

    expect(vat).toBeNull();
    const text = printed(vat);
    expect(text).not.toContain('Nettobetrag');
    expect(text).toContain('Differenzbesteuerung');
  });

  it('waived margin scheme: states the VAT on the whole price', async () => {
    const { vat } = await draftContract({
      ...draftSale({ price: '18000', margin: true }),
      margin_waived: true,
    } as LoadedSale);

    expect(vat).toEqual({ rate: '20', net: '15000.00', tax: '3000.00' });
  });

  it('reads the tax case and rounding from the invoice when nothing was frozen', async () => {
    const { vat } = await draftContract({
      ...draftSale({ price: '30000' }),
      status: 'INVOICED',
      kaufvertrag_signing_facts: null,
      invoice: {
        tax_mode: 'STANDARD',
        tax_case: InvoiceTaxCase.EXPORT,
        total_net: money(30000),
        total_tax: money(0),
        total_gross: money(30000),
        non_revenue_total: null,
      },
    } as unknown as LoadedSale);

    expect(vat).toEqual({
      rate: '0',
      net: '30000.00',
      tax: '0.00',
      tax_free_note: 'Steuerfreie Ausfuhrlieferung',
    });
  });
});
