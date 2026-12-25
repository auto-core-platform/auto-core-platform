import { InvoiceTaxMode, type Prisma } from '@prisma/client';
import { XMLParser, XMLValidator } from 'fast-xml-parser';
import {
  assertEInvoiceIssuanceAllowed,
  E_INVOICE_MARGIN_SCHEME_UNSUPPORTED_CODE,
} from '../../e-invoice/e-invoice-issuance.gate.js';
import { serializeStandardInvoice } from './einvoice-cii.writer.js';
import { einvoiceProfiles } from './einvoice-profile.registry.js';
import type { EInvoiceStandardInvoiceInput } from './einvoice-standard-invoice.js';
import {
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

/** A German seller under a mandate, so that the gate takes the structured route. */
function issueStructured(taxMode: InvoiceTaxMode) {
  const tx = {
    legalEntity: {
      findFirst: jest.fn().mockResolvedValue({
        country_iso: 'DE',
        eInvoiceSetting: { entitled: true, enabled: true },
        eInvoiceApprovals: [],
        eInvoiceRecipients: [{ required_profile: zugferd.profileCode }],
      }),
    },
  } as unknown as Prisma.TransactionClient;
  return assertEInvoiceIssuanceAllowed(tx, {
    tenantId: 'tenant-1',
    legalEntityId: 'le-1',
    customer: { id: 'c-1', type: 'COMPANY', address_country: 'DE' },
    supplyDate: new Date('2027-01-08T00:00:00Z'),
    taxMode,
  });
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
  const marginBlocked = {
    response: { code: E_INVOICE_MARGIN_SCHEME_UNSUPPORTED_CODE },
  };
  const noXml = {
    reason: 'MARGIN_SCHEME',
    message: expect.not.stringContaining(SENTINEL),
  };
  it.each<[string, () => Promise<unknown>, object]>([
    [
      'a margin invoice at issuance',
      () => issueStructured(InvoiceTaxMode.MARGIN_SCHEME),
      marginBlocked,
    ],
    [
      // The credit service passes the tax mode of the original invoice.
      'a credit of a margin invoice at issuance',
      () => issueStructured(InvoiceTaxMode.MARGIN_SCHEME),
      marginBlocked,
    ],
    [
      'a serializer fixture in margin mode',
      serializeFixture({ tax_mode: InvoiceTaxMode.MARGIN_SCHEME, margin }),
      noXml,
    ],
    [
      'a serializer fixture with stray margin data',
      serializeFixture({ margin }),
      noXml,
    ],
  ])(
    'EI11: blocks %s and leaks no private margin data',
    async (_label, run, expected) => {
      await expect(run()).rejects.toMatchObject(expected);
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
