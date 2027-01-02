import { describe, expect, it } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  frozenUnitsOf,
  toEInvoiceFacts,
} from '../../e-invoice/e-invoice-facts.js';
import { loadEInvoiceSeller } from '../../e-invoice/e-invoice-issuance.gate.js';
import { serializeStandardInvoice } from '../../finance/einvoice/einvoice-cii.writer.js';
import { buildInvoiceDocument } from '../invoice-pdf.document.js';
import { documentText } from '../invoice-pdf.spec.support.js';
import { toRenderableInvoiceSnapshot } from '../invoice-snapshot-render.adapter.js';
import type { InvoiceSnapshotV3 } from '../invoice-snapshot-v3.js';
import { collectiveFactSource } from './collective-invoice-e-invoice.js';
import {
  collectiveDelivery,
  collectiveTx,
  germanLine,
  prepareCollective,
  structuredSeller,
} from './collective-invoice.spec.support.js';
import type { CollectiveInvoiceInput } from './collective-invoice.types.js';

const d = (value: string) => new Prisma.Decimal(value);

/** Rate, net and VAT. */
type TaxRow = [rate: number, net: string, tax: string];

const byRate = (rows: TaxRow[]) => rows.sort(([a], [b]) => a - b);

/** The snapshot of a structured invoice and its XML. */
async function structuredInvoice(lines: CollectiveInvoiceInput['lines']) {
  const tx = collectiveTx(structuredSeller());
  const { snapshot, eInvoiceProfile } = await prepareCollective({ lines }, tx);
  const seller = await loadEInvoiceSeller(tx as never, {
    tenantId: 'tenant-a',
    legalEntityId: 'le-1',
    customerFilter: 'customer-1',
  });
  const facts = toEInvoiceFacts(collectiveFactSource(snapshot, 'customer-1'), {
    seller,
    recipient: seller.eInvoiceRecipients[0],
    override: null,
    purchaseOrderReference: null,
    lineUnits: frozenUnitsOf(snapshot) ?? {},
  });
  const { xml } = serializeStandardInvoice({
    profile: eInvoiceProfile!,
    invoiceNumber: 'TEST-1',
    snapshot,
    facts,
  });
  return { snapshot, xml: xml.toString('utf8') };
}

/** The VAT groups of the header; the lines have groups of their own. */
function xmlTaxes(xml: string): TaxRow[] {
  const [, header] = xml.split('<ram:ApplicableHeaderTradeSettlement>');
  const groups = header.matchAll(
    /<ram:CalculatedAmount>([^<]+)<.*?<ram:BasisAmount>([^<]+)<.*?<ram:RateApplicablePercent>([^<]+)</g,
  );
  return byRate(
    [...groups].map(([, tax, net, rate]): TaxRow => [Number(rate), net, tax]),
  );
}

/** The VAT rows as the PDF of the e-invoice prints them. */
function printedTaxes(snapshot: InvoiceSnapshotV3): TaxRow[] {
  const renderable = toRenderableInvoiceSnapshot(
    snapshot,
    'TEST-1',
    'invoice-1',
    { showDiscount: true },
  );
  const text = documentText(
    buildInvoiceDocument(renderable!, { tenantId: 'tenant-a' }),
  );
  const rows = text.matchAll(
    /(\d+) % USt \(Netto \D*([\d,]+)\D*\): \D*([\d,]+)/g,
  );
  const amount = (value: string) => value.replace(',', '.');
  return byRate(
    [...rows].map(([, rate, net, tax]): TaxRow => [
      Number(rate),
      amount(net),
      amount(tax),
    ]),
  );
}

describe('structured collective invoice (AUT-4542)', () => {
  it('has the same totals per VAT rate in the XML, the snapshot and the PDF', async () => {
    const reduced = { taxRate: d('7') };
    const { snapshot, xml } = await structuredInvoice([
      germanLine('1', '0.33'),
      germanLine('2', '0.33'),
      germanLine('3', '0.33'),
      // 3 x 5.00 less 5.00 = 10.00; one came back for 3.33.
      germanLine('4', '6.67', {
        quantity: d('2'),
        unitPrice: d('5.00'),
        discountType: 'FLAT_AMOUNT',
        discountValue: d('3.33'),
      }),
      germanLine('5', '0.50', reduced),
      germanLine('6', '0.50', reduced),
      germanLine('7', '0.50', reduced),
    ]);

    // Rounded per line, the VAT would be 0.12 and 1.45.
    const expected: TaxRow[] = [
      [7, '1.50', '0.11'],
      [19, '7.66', '1.46'],
    ];
    expect(
      byRate(
        snapshot.tax_breakdown.map(({ rate, net, tax }): TaxRow => [
          Number(rate),
          net,
          tax,
        ]),
      ),
    ).toEqual(expected);
    expect(xmlTaxes(xml)).toEqual(expected);
    expect(printedTaxes(snapshot)).toEqual(expected);
    expect(snapshot).toMatchObject({
      total_net: '9.16',
      total_tax: '1.57',
      total_gross: '10.73',
    });
    expect(xml).toContain('<ram:DuePayableAmount>10.73</ram:DuePayableAmount>');
  });
});

describe('order reference of a collective e-invoice (AUT-4910)', () => {
  const reference = async (...numbers: (string | undefined)[]) => {
    const { snapshot } = await prepareCollective(
      {
        deliveries: numbers.map((customerOrderNumber, index) =>
          collectiveDelivery(String(index + 1), { customerOrderNumber }),
        ),
        lines: numbers.map((_, index) =>
          germanLine(String(index + 1), '10.00', {
            deliveryId: String(index + 1),
          }),
        ),
      },
      collectiveTx(structuredSeller()),
    );
    return collectiveFactSource(snapshot, 'customer-1').frozenOrderReference;
  };

  it('is the number all delivery notes share', async () => {
    await expect(reference('PO-1', 'PO-1')).resolves.toBe('PO-1');
  });

  it.each([
    ['PO-1', 'PO-2'],
    ['PO-1', undefined],
    [undefined, undefined],
  ])('is empty for %s and %s', async (first, second) => {
    await expect(reference(first, second)).resolves.toBeUndefined();
  });
});
