import { describe, expect, it } from 'vitest';
import { InvoiceTaxMode } from '@prisma/client';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import { serializeStandardInvoice } from './einvoice-cii.writer.js';
import { einvoiceProfiles } from './einvoice-profile.registry.js';
import type { EInvoiceStandardInvoiceInput } from './einvoice-standard-invoice.js';
import {
  caseThreeLines,
  type FixtureLine,
  type FixtureOptions,
  invoiceInput,
} from './einvoice-standard-invoice.spec.support.js';

const [zugferd, xrechnung] = einvoiceProfiles;
const SENTINEL = 'SENTINEL-7f3a';

const write = (input: EInvoiceStandardInvoiceInput) =>
  serializeStandardInvoice(input).xml.toString('utf8');

const reasonOf = (input: EInvoiceStandardInvoiceInput) => {
  try {
    serializeStandardInvoice(input);
  } catch (error) {
    return (error as { reason?: string }).reason;
  }
  return 'ACCEPTED';
};

/** The trade transaction of the XML, with namespace prefixes removed. */
function transaction(xml: string) {
  const parser = new XMLParser({
    removeNSPrefix: true,
    ignoreAttributes: false,
    parseTagValue: false,
  });
  return parser.parse(xml).CrossIndustryInvoice.SupplyChainTradeTransaction;
}

describe('STANDARD invoice to CII (AUT-4293)', () => {
  it.each(einvoiceProfiles)(
    'writes identical bytes for equal input: $profileCode',
    (profile) => {
      const first = serializeStandardInvoice(invoiceInput(profile)).xml;
      const second = serializeStandardInvoice(invoiceInput(profile)).xml;
      expect(second.equals(first)).toBe(true);
      const xml = first.toString('utf8');
      expect(XMLValidator.validate(xml)).toBe(true);
      expect(xml).toContain('<ram:TypeCode>380</ram:TypeCode>');
      expect(xml).toContain(`<ram:ID>${profile.guidelineId}</ram:ID>`);
      expect(xml.includes('BusinessProcessSpecified')).toBe(
        profile.businessProcessId !== null,
      );
      expect(xml).not.toMatch(
        /CategoryTradeTax|GrossPriceProduct|IncludedNote|AttachmentBinaryObject/,
      );
    },
  );

  it('keeps the core amounts, the line discount and the escaped text', () => {
    const xml = write(invoiceInput(zugferd, { globalDiscount: '5.00' }));
    const { document } = serializeStandardInvoice(
      invoiceInput(zugferd, { globalDiscount: '5.00' }),
    );
    expect(document.lines.map(({ net }) => net)).toEqual([
      '96.65',
      '34.80',
      '13.05',
    ]);
    expect(document.lines.map(({ allowance }) => allowance)).toEqual([
      '3.35',
      '1.20',
      '1.95',
    ]);
    expect(xml).toContain('Fachbuch &amp; &lt;Anleitung&gt;');
    expect(
      transaction(xml).ApplicableHeaderTradeSettlement
        .SpecifiedTradeSettlementHeaderMonetarySummation,
    ).toMatchObject({
      LineTotalAmount: document.totals.net,
      DuePayableAmount: document.totals.due,
    });
  });

  it('writes a deduction line with a positive price and a negative quantity (BR-27, AUT-4378)', () => {
    const input = invoiceInput(zugferd, {
      lines: [
        { quantity: '1', unit: 'pcs', price: '100.00' },
        { quantity: '1', unit: 'pcs', price: '-20.00' },
      ],
    });
    const { document } = serializeStandardInvoice(input);

    expect(document.lines[1]).toMatchObject({
      quantity: '-1',
      unitPrice: '20.00',
      allowance: '0.00',
      net: '-20.00',
    });
    expect(document.totals.net).toBe('80.00');
  });

  it('carries the gross price rounding of core as BT-114', () => {
    const xml = write(
      invoiceInput(zugferd, {
        lines: [{ quantity: '100', unit: 'pcs', grossPrice: '10.00' }],
      }),
    );
    expect(
      transaction(xml).ApplicableHeaderTradeSettlement
        .SpecifiedTradeSettlementHeaderMonetarySummation,
    ).toMatchObject({
      LineTotalAmount: '840.00',
      RoundingAmount: '0.40',
      GrandTotalAmount: '999.60',
      DuePayableAmount: '1000.00',
    });
  });

  it('accepts an agreed final price that has no discount (AUT-4064)', () => {
    const input = invoiceInput(zugferd, {
      lines: [{ quantity: '1', unit: 'pcs', price: '84.03' }],
      targetGross: '99.99',
    });
    expect(input.facts.globalDiscount).toBeNull();
    expect(
      transaction(write(input)).ApplicableHeaderTradeSettlement
        .SpecifiedTradeSettlementHeaderMonetarySummation,
    ).toMatchObject({
      RoundingAmount: '-0.01',
      GrandTotalAmount: '100.00',
      DuePayableAmount: '99.99',
    });
  });

  it.each([
    ['pcs', 'H87'],
    ['h', 'HUR'],
    ['min', 'MIN'],
    ['l', 'LTR'],
    ['kg', 'KGM'],
    ['c62', 'C62'],
  ])('maps the unit %s to %s', (unit, code) => {
    const { document } = serializeStandardInvoice(
      invoiceInput(zugferd, {
        lines: [{ quantity: '1', unit, price: '10.00' }],
      }),
    );
    expect(document.lines[0]).toMatchObject({
      unitCode: code,
      mappingVersion: 'rec20-v1',
    });
  });

  it.each(['m', 'set', 'Stk', '', 'toString'])(
    'stops on the unknown unit "%s"',
    (unit) => {
      const input = invoiceInput(zugferd, {
        lines: [{ quantity: '1', unit, price: '10.00' }],
      });
      expect(reasonOf(input)).toBe('UNKNOWN_UNIT');
    },
  );

  it('stops when a line has no unit at all', () => {
    const input = invoiceInput(zugferd);
    input.facts = { ...input.facts, lineUnits: {} };
    expect(reasonOf(input)).toBe('UNKNOWN_UNIT');
  });

  it('EI08: emits 3 AW of 5 minutes as 15 MIN with a 5 MIN price base and blocks a missing factor', () => {
    const aw = (minutesPerAw: string | null) =>
      invoiceInput(zugferd, {
        lines: [{ quantity: '3', unit: 'aw', price: '12.00', minutesPerAw }],
      });
    const { document, xml } = serializeStandardInvoice(aw('5'));
    expect(document.lines[0]).toMatchObject({
      quantity: '15',
      priceBaseQuantity: '5',
      net: '36.00',
      aw: {
        count: '3',
        minutesPerAw: '5',
        scheduleId: 'schedule-1',
        scheduleRevision: 2,
      },
    });
    const text = xml.toString('utf8');
    expect(text).toContain(
      '<ram:BasisQuantity unitCode="MIN">5</ram:BasisQuantity>',
    );
    expect(text).toContain(
      '<ram:BilledQuantity unitCode="MIN">15</ram:BilledQuantity>',
    );
    expect(text).toContain('<ram:LineTotalAmount>36.00</ram:LineTotalAmount>');

    expect([null, '0', '-5'].map((factor) => reasonOf(aw(factor)))).toEqual([
      'AW_FACTOR_MISSING',
      'AW_FACTOR_MISSING',
      'AW_FACTOR_MISSING',
    ]);
    expect(reasonOf(aw('1.00001'))).toBe('UNIT_PRECISION');
  });

  it.each(einvoiceProfiles)(
    'EI10: keeps a printable custom field out of the XML: $profileCode',
    (profile) => {
      const custom = {
        custom_fields: { [SENTINEL]: SENTINEL },
        internal_notes: SENTINEL,
      };
      const input = invoiceInput(profile, {
        invoice: {
          ...custom,
          notes: SENTINEL,
          vehicle: { make: SENTINEL, model: SENTINEL, year: 2020 },
        },
        customer: { ...custom, email: SENTINEL },
        seller: { ...custom, registration_court: SENTINEL },
      });
      input.snapshot = {
        ...input.snapshot,
        ...custom,
        items: input.snapshot.items.map((item) => ({
          ...item,
          ...custom,
          revenue_group_name: SENTINEL,
          accounting_allocation: {
            ...item.accounting_allocation,
            revenueAccount: SENTINEL,
            debtorAccount: SENTINEL,
          },
        })),
      };
      input.facts = { ...input.facts, ...custom };

      expect(JSON.stringify(input)).toContain(SENTINEL);
      expect(write(input)).not.toContain(SENTINEL);
    },
  );

  const margin = {
    cost_basis: SENTINEL,
    margin_tax: SENTINEL,
    tax_rate: '19.00',
    calculation_profile: SENTINEL,
  };
  const serializeFixture = (fields: Record<string, unknown>) => async () => {
    for (const profile of einvoiceProfiles) {
      const input = invoiceInput(profile);
      input.snapshot = { ...input.snapshot, ...fields };
      serializeStandardInvoice(input);
    }
  };
  it.each([
    ['in margin mode', { tax_mode: InvoiceTaxMode.MARGIN_SCHEME, margin }],
    ['with stray margin data', { margin }],
  ])(
    'EI11: writes no XML for a serializer fixture %s',
    async (_label, fields) => {
      await expect(serializeFixture(fields)()).rejects.toMatchObject({
        reason: 'MARGIN_SCHEME',
        message: expect.not.stringContaining(SENTINEL),
      });
    },
  );

  it.each<[string, (input: EInvoiceStandardInvoiceInput) => void]>([
    ['a line net', ({ snapshot }) => (snapshot.items[0].net = '100.01')],
    [
      'a VAT bucket',
      ({ snapshot }) => (snapshot.tax_breakdown[0].tax = '0.01'),
    ],
    ['the net total', ({ snapshot }) => (snapshot.total_net = '1.00')],
    ['the VAT total', ({ snapshot }) => (snapshot.total_tax = '1.00')],
    ['the gross total', ({ snapshot }) => (snapshot.total_gross = '1.00')],
    ['the rounding', ({ snapshot }) => (snapshot.rounding_amount = '0.01')],
    [
      'a discount core does not know',
      (input) =>
        (input.facts = {
          ...input.facts,
          globalDiscount: { type: 'FLAT_AMOUNT', value: '1.00' },
        }),
    ],
  ])('stops when %s deviates from core', (_label, tamper) => {
    const input = invoiceInput(zugferd);
    tamper(input);
    expect(reasonOf(input)).toBe('AMOUNT_MISMATCH');
  });

  it.each<[string, FixtureOptions]>([
    [
      'a 0 % line',
      { lines: [{ quantity: '1', unit: 'pcs', price: '1.00', rate: '0' }] },
    ],
    [
      'an unapproved rate',
      { lines: [{ quantity: '1', unit: 'pcs', price: '1.00', rate: '16' }] },
    ],
    ['an Austrian seller', { seller: { country_iso: 'AT' } }],
  ])('stops on %s', (_label, options) => {
    expect(reasonOf(invoiceInput(zugferd, options))).toBe(
      'UNSUPPORTED_TAX_CASE',
    );
  });

  it('requires the XRechnung buyer reference and endpoint only for XRechnung', () => {
    const without = (profile: typeof zugferd) => {
      const input = invoiceInput(profile);
      input.facts = {
        ...input.facts,
        buyerReference: ' ',
        buyer: { electronicAddress: null, electronicAddressScheme: null },
      };
      return input;
    };
    expect(() => serializeStandardInvoice(without(xrechnung))).toThrow(
      'buyer.electronic_address, buyer_reference',
    );
    expect(reasonOf(without(zugferd))).toBe('ACCEPTED');
  });

  it('stops on incomplete seller and buyer data', () => {
    const input = invoiceInput(zugferd, {
      seller: { iban: null, vat_id: null },
      customer: { address_street: null },
    });
    expect(() => serializeStandardInvoice(input)).toThrow(
      'seller.tax_id, seller.iban, buyer.address',
    );
  });

  it('stops on a trade-in part payment instead of overstating the amount due', () => {
    const input = invoiceInput(zugferd);
    input.snapshot = {
      ...input.snapshot,
      in_kind_offset: { description: 'Inzahlungnahme', amount: '100.00' },
    };
    expect(reasonOf(input)).toBe('UNSUPPORTED_PAYMENT');
  });

  it('stops on a deposit already received instead of overstating the amount due (AUT-4444)', () => {
    const input = invoiceInput(zugferd);
    input.snapshot = {
      ...input.snapshot,
      deposit_paid: { amount: '100.00', received_on: '2026-12-01' },
    };
    expect(reasonOf(input)).toBe('UNSUPPORTED_PAYMENT');
  });

  it('stops on an electronic address with an unknown scheme', () => {
    const input = invoiceInput(zugferd);
    input.facts = {
      ...input.facts,
      buyer: {
        electronicAddress: 'ap@example.invalid',
        electronicAddressScheme: '9999',
      },
    };
    expect(reasonOf(input)).toBe('MISSING_FACTS');
  });

  it('stops on a character XML cannot carry', () => {
    const input = invoiceInput(zugferd, {
      lines: [{ quantity: '1', unit: 'pcs', price: '1.00', name: 'a\u0001b' }],
    });
    expect(reasonOf(input)).toBe('INVALID_TEXT');
  });
});

describe('collective counter invoice to CII (AUT-4542)', () => {
  const collective = () => invoiceInput(zugferd, { lines: caseThreeLines });
  const delivery = { number: 'LS-2026-0101', date: '2026-12-03' };

  it('writes the own date and delivery note of each line', () => {
    const xml = write(collective());
    expect(XMLValidator.validate(xml)).toBe(true);
    const periods = xml.matchAll(
      /<ram:StartDateTime><udt:DateTimeString format="102">(\d+)<\/udt:DateTimeString><\/ram:StartDateTime><ram:EndDateTime><udt:DateTimeString format="102">(\d+)</g,
    );
    expect([...periods].map(([, from, to]) => [from, to])).toEqual([
      ['20261203', '20261203'],
      ['20261210', '20261210'],
      ['20261229', '20261229'],
      // The period of the whole invoice.
      ['20261203', '20261229'],
    ]);
    const notes = xml.matchAll(
      /<\/ram:LineID><ram:IncludedNote><ram:Content>([^<]*)</g,
    );
    expect([...notes].map(([, note]) => note)).toEqual([
      'Lieferschein LS-2026-0101',
      'Lieferschein LS-2026-0102',
      'Lieferschein LS-2026-0103',
    ]);
    expect(xml).toMatch(
      /<\/ram:ApplicableTradeTax><ram:BillingSpecifiedPeriod>.{0,250}<\/ram:BillingSpecifiedPeriod><ram:SpecifiedTradeAllowanceCharge>/,
    );
  });

  it('has the amounts of case 3 for a German seller', () => {
    const { document } = serializeStandardInvoice(collective());
    expect(document.lines.map(({ net }) => net)).toEqual([
      '50.00',
      '144.00',
      '120.00',
    ]);
    expect(document.totals).toMatchObject({
      net: '314.00',
      tax: '59.66',
      due: '373.66',
    });
  });

  it('names the delivery note in the language of the document', () => {
    const input = collective();
    input.snapshot = { ...input.snapshot, document_locale: 'en' };
    const { document } = serializeStandardInvoice(input);
    expect(document.lines[0].note).toBe('Delivery note LS-2026-0101');
  });

  it('writes neither a line period nor a note for an ordinary invoice', () => {
    expect(write(invoiceInput(zugferd))).not.toMatch(
      /IncludedNote|BillingSpecifiedPeriod/,
    );
  });

  it('removes a character XML cannot carry, because nobody can correct the line', () => {
    const { document } = serializeStandardInvoice(
      invoiceInput(zugferd, {
        lines: [
          { ...caseThreeLines[0], name: 'a\u0001b\u0002c & d' },
          caseThreeLines[1],
        ],
      }),
    );
    expect(document.lines.map(({ name }) => name)).toEqual([
      'abc & d',
      'Bremsscheibe',
    ]);
  });

  /** Two pieces for 0.09, one came back. */
  const penny: FixtureLine = {
    quantity: '1',
    unit: 'pcs',
    price: '0.05',
    discountPercent: '10',
    net: '0.05',
  };

  it('keeps the net frozen at the handover, only on a collective invoice', () => {
    const { document } = serializeStandardInvoice(
      invoiceInput(zugferd, { lines: [{ ...penny, delivery }] }),
    );
    expect(document.lines).toMatchObject([{ net: '0.05', allowance: '0.00' }]);
    expect(reasonOf(invoiceInput(zugferd, { lines: [penny] }))).toBe(
      'AMOUNT_MISMATCH',
    );
  });

  it('still compares the VAT per rate with core', () => {
    const input = collective();
    input.snapshot.tax_breakdown[0].tax = '59.65';
    expect(reasonOf(input)).toBe('AMOUNT_MISMATCH');
  });

  it('stops when a line has no delivery', () => {
    const input = collective();
    input.snapshot.items[1].delivery_id = 'unknown';
    expect(reasonOf(input)).toBe('MISSING_FACTS');
  });

  it('names the missing buyer reference', () => {
    const input = invoiceInput(xrechnung, { lines: caseThreeLines });
    input.facts = { ...input.facts, buyerReference: null };
    expect(() => serializeStandardInvoice(input)).toThrow(
      expect.objectContaining({
        reason: 'MISSING_FACTS',
        missingFields: ['buyer_reference'],
      }),
    );
  });
});
