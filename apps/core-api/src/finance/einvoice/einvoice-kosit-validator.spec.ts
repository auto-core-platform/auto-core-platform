import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  appendFileSync,
  cpSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { createServer, type IncomingHttpHeaders } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  startValidator,
  validatorDirectory,
  type ValidatorProcess,
} from '../../../test/support/kosit-validator.js';
import {
  serializeCreditNote,
  serializeStandardInvoice,
} from './einvoice-cii.writer.js';
import {
  type CreditFixtureLine,
  creditNoteInput,
  partialCredit,
} from './einvoice-credit-note.spec.support.js';
import {
  einvoiceProfiles,
  type InboundEInvoiceProfile,
  resolveInboundEInvoiceProfile,
} from './einvoice-profile.registry.js';
import {
  caseThreeLines,
  type FixtureLine,
  type FixtureOptions,
  flatDiscountLines,
  invoiceInput,
  largestCollectiveLines,
} from './einvoice-standard-invoice.spec.support.js';
import {
  type EInvoiceValidationProfile,
  validateEInvoiceCandidate,
} from './einvoice-validator.client.js';

const [zugferd, xrechnung] = einvoiceProfiles;
const xrechnungUbl = resolveInboundEInvoiceProfile(
  'UBL',
  xrechnung.guidelineId,
)!;
const probes: Record<InboundEInvoiceProfile['profileCode'], string> = {
  ZUGFERD_EN16931: 'facturx-en16931-1.10.0',
  XRECHNUNG_CII_3_0: 'xrechnung-cii-3.0.2',
  XRECHNUNG_UBL_3_0: 'xrechnung-ubl-3.0.2',
};

function invoice(profile: EInvoiceValidationProfile): string {
  return readFileSync(
    join(
      validatorDirectory,
      'bundles',
      probes[profile.profileCode],
      'probe.xml',
    ),
    'utf8',
  );
}

function change(xml: string, search: string | RegExp, replacement: string) {
  const changed = xml.replace(search, replacement);
  if (changed === xml) {
    throw new Error(`Fixture mutation did not apply: ${String(search)}`);
  }
  return changed;
}

/** 381 with the BG-3 reference to the corrected invoice. */
function creditNote(xml: string) {
  return change(
    change(
      xml,
      '<ram:TypeCode>380</ram:TypeCode>',
      '<ram:TypeCode>381</ram:TypeCode>',
    ),
    '</ram:SpecifiedTradeSettlementHeaderMonetarySummation>',
    '</ram:SpecifiedTradeSettlementHeaderMonetarySummation><ram:InvoiceReferencedDocument><ram:IssuerAssignedID>RE-PROBE-0000</ram:IssuerAssignedID><ram:FormattedIssueDateTime><qdt:DateTimeString format="102">20270105</qdt:DateTimeString></ram:FormattedIssueDateTime></ram:InvoiceReferencedDocument>',
  );
}

/** The UBL probe as CreditNote 381 with the BG-3 reference to the corrected invoice. */
function ublCreditNote(xml: string) {
  return (
    [
      ['xsd:Invoice-2"', 'xsd:CreditNote-2"'],
      ['<Invoice ', '<CreditNote '],
      ['</Invoice>', '</CreditNote>'],
      [
        '<cbc:InvoiceTypeCode>380</cbc:InvoiceTypeCode>',
        '<cbc:CreditNoteTypeCode>381</cbc:CreditNoteTypeCode>',
      ],
      [/cac:InvoiceLine>/g, 'cac:CreditNoteLine>'],
      [/cbc:InvoicedQuantity/g, 'cbc:CreditedQuantity'],
      [
        '<cac:AccountingSupplierParty>',
        '<cac:BillingReference><cac:InvoiceDocumentReference><cbc:ID>RE-PROBE-0000</cbc:ID><cbc:IssueDate>2027-01-05</cbc:IssueDate></cac:InvoiceDocumentReference></cac:BillingReference><cac:AccountingSupplierParty>',
      ],
    ] as [string | RegExp, string][]
  ).reduce(
    (changed, [search, replacement]) => change(changed, search, replacement),
    xml,
  );
}

/** A schema-valid gross price allowance with a tax group, plus `extra` inside it. */
function grossAllowance(xml: string, extra: string) {
  return change(
    xml,
    '<ram:NetPriceProductTradePrice>',
    `<ram:GrossPriceProductTradePrice><ram:ChargeAmount>119.00</ram:ChargeAmount><ram:AppliedTradeAllowanceCharge><ram:ChargeIndicator><udt:Indicator>false</udt:Indicator></ram:ChargeIndicator><ram:ActualAmount>19.00</ram:ActualAmount><ram:CategoryTradeTax><ram:TypeCode>VAT</ram:TypeCode><ram:CategoryCode>S</ram:CategoryCode>${extra}</ram:CategoryTradeTax></ram:AppliedTradeAllowanceCharge></ram:GrossPriceProductTradePrice><ram:NetPriceProductTradePrice>`,
  );
}

const negatives: [string, (xml: string) => string, string][] = [
  [
    'a grand total that does not add up',
    (xml) =>
      change(
        xml,
        '<ram:GrandTotalAmount>119.00',
        '<ram:GrandTotalAmount>120.00',
      ),
    'BR-CO-15',
  ],
  [
    'an element outside the schema',
    (xml) =>
      change(
        xml,
        '<ram:TypeCode>380</ram:TypeCode>',
        '<ram:TypeCode>380</ram:TypeCode><ram:Invented/>',
      ),
    'XSD',
  ],
  [
    'a German gross invoicing element',
    (xml) =>
      grossAllowance(
        xml,
        '<ram:GrandTotalAmount>119.00</ram:GrandTotalAmount>',
      ),
    'XSD',
  ],
  [
    'a DOCTYPE with an external entity',
    (xml) =>
      change(
        change(
          xml,
          '?>\n',
          '?>\n<!DOCTYPE rsm:CrossIndustryInvoice [<!ENTITY leak SYSTEM "file:///etc/hostname">]>\n',
        ),
        'Probe article',
        '&leak;',
      ),
    'XML',
  ],
  ...['minimum', 'basicwl'].map(
    (profile): [string, (xml: string) => string, string] => [
      `the ${profile} context`,
      (xml) =>
        change(
          xml,
          /(<ram:GuidelineSpecifiedDocumentContextParameter>\s*<ram:ID>)[^<]*/,
          `$1urn:factur-x.eu:1p0:${profile}`,
        ),
      'NO_SCENARIO',
    ],
  ),
  ['a truncated document', (xml) => xml.slice(0, 500), 'XML'],
];

const ublNegatives: [string, (xml: string) => string, string][] = [
  [
    'a grand total that does not add up',
    (xml) =>
      change(
        xml,
        '<cbc:TaxInclusiveAmount currencyID="EUR">119.00',
        '<cbc:TaxInclusiveAmount currencyID="EUR">120.00',
      ),
    'BR-CO-15',
  ],
  [
    'an element outside the schema',
    (xml) =>
      change(
        xml,
        '<cbc:BuyerReference>',
        '<cbc:Invented/><cbc:BuyerReference>',
      ),
    'XSD',
  ],
  [
    'a DOCTYPE with an external entity',
    (xml) =>
      change(
        change(
          xml,
          '?>\n',
          '?>\n<!DOCTYPE Invoice [<!ENTITY leak SYSTEM "file:///etc/hostname">]>\n',
        ),
        'Probe article',
        '&leak;',
      ),
    'XML',
  ],
  [
    'a missing buyer reference',
    (xml) => change(xml, /<cbc:BuyerReference>[^<]*<\/cbc:BuyerReference>/, ''),
    'BR-DE-15',
  ],
];

describe('pinned KoSIT rule bundles (AUT-4290)', () => {
  let validator: ValidatorProcess;
  const fetchIdToken = async () => 'test-token';
  const validate = (profile: EInvoiceValidationProfile, xml: string) =>
    validateEInvoiceCandidate(
      { serviceUrl: validator.url, fetchIdToken, deadlineMs: 60_000 },
      profile,
      Buffer.from(xml),
    );
  const ruleIds = async (profile: EInvoiceValidationProfile, xml: string) => {
    const evidence = await validate(profile, xml);
    return {
      decision: evidence.decision,
      rules: evidence.findings.map((finding) => finding.ruleId),
    };
  };

  beforeAll(async () => {
    validator = await startValidator();
  }, 180_000);
  afterAll(() => validator?.stop());

  describe.each(einvoiceProfiles)('$profileCode', (profile) => {
    it.each<[string, (xml: string) => string]>([
      ['invoice 380', (xml) => xml],
      ['credit note 381', creditNote],
    ])(
      'accepts a valid %s and binds the loaded bundle',
      async (_label, build) => {
        await expect(
          validate(profile, build(invoice(profile))),
        ).resolves.toMatchObject({
          decision: 'ACCEPT',
          bundleVersion: profile.bundleVersion,
          bundleSha256: profile.bundleSha256,
        });
      },
      60_000,
    );

    it.each(negatives)(
      'rejects %s',
      async (_label, mutate, rule) => {
        const result = await ruleIds(profile, mutate(invoice(profile)));
        expect(result.decision).toBe('REJECT');
        expect(result.rules).toContain(rule);
      },
      60_000,
    );
  });

  describe('received XRechnung UBL (AUT-4301)', () => {
    it.each<[string, (xml: string) => string]>([
      ['Invoice 380', (xml) => xml],
      ['CreditNote 381', ublCreditNote],
    ])(
      'accepts a valid %s and binds the loaded bundle',
      async (_label, build) => {
        await expect(
          validate(xrechnungUbl, build(invoice(xrechnungUbl))),
        ).resolves.toMatchObject({
          decision: 'ACCEPT',
          bundleSha256: xrechnungUbl.bundleSha256,
          findings: [],
        });
      },
      60_000,
    );

    it.each(ublNegatives)(
      'rejects %s',
      async (_label, mutate, rule) => {
        const result = await ruleIds(
          xrechnungUbl,
          mutate(invoice(xrechnungUbl)),
        );
        expect(result.decision).toBe('REJECT');
        expect(result.rules).toContain(rule);
      },
      60_000,
    );
  });

  it.each([
    ['BR-DE-15', /<ram:BuyerReference>[^<]*<\/ram:BuyerReference>/],
    ['BR-DE-2', /<ram:DefinedTradeContact>[\s\S]*<\/ram:DefinedTradeContact>/],
  ])(
    'applies %s to XRechnung only',
    async (rule, removed) => {
      const german = await ruleIds(
        xrechnung,
        change(invoice(xrechnung), removed, ''),
      );
      expect(german.decision).toBe('REJECT');
      expect(german.rules).toContain(rule);
      const generic = await ruleIds(
        zugferd,
        change(invoice(zugferd), removed, ''),
      );
      expect(generic).toEqual({ decision: 'ACCEPT', rules: [] });
    },
    60_000,
  );

  describe.each(einvoiceProfiles)(
    'the CII writer for $profileCode (AUT-4293)',
    (profile) => {
      it.each<[string, FixtureOptions]>([
        ['mixed units, rates and a line discount', {}],
        ['an invoice discount', { globalDiscount: '5.00' }],
        [
          'a supply period',
          { invoice: { supply_date_from: new Date('2027-01-05T00:00:00Z') } },
        ],
        [
          'gross prices with a rounding amount',
          { lines: [{ quantity: '100', unit: 'pcs', grossPrice: '10.00' }] },
        ],
      ])(
        'passes the pinned rules with %s',
        async (_label, options) => {
          const { xml } = serializeStandardInvoice(
            invoiceInput(profile, options),
          );
          await expect(ruleIds(profile, xml.toString('utf8'))).resolves.toEqual(
            { decision: 'ACCEPT', rules: [] },
          );
        },
        60_000,
      );
    },
  );

  describe.each(einvoiceProfiles)(
    'the 381 writer for $profileCode (AUT-4296)',
    (profile) => {
      it.each<[string, Record<string, CreditFixtureLine>, FixtureOptions]>([
        ['quantities and a price reduction', partialCredit, {}],
        [
          'the share of an invoice discount',
          partialCredit,
          { globalDiscount: '5.00' },
        ],
        [
          'a rounded share written as a charge',
          { 'line-1': { quantity: '0.3' }, 'line-2': { quantity: '1' } },
          {
            lines: [
              { quantity: '0.5', unit: 'h', price: '0.01' },
              { quantity: '2', unit: 'pcs', price: '50.00' },
            ],
          },
        ],
      ])(
        'passes the pinned rules with %s',
        async (_label, lines, options) => {
          const { xml } = serializeCreditNote(
            creditNoteInput(profile, lines, options),
          );
          await expect(ruleIds(profile, xml.toString('utf8'))).resolves.toEqual(
            { decision: 'ACCEPT', rules: [] },
          );
        },
        60_000,
      );
    },
  );

  describe.each(einvoiceProfiles)(
    'the collective counter invoice for $profileCode (AUT-4542)',
    (profile) => {
      const [filters, discs] = caseThreeLines;
      it.each<[string, FixtureLine[]]>([
        ['case 3 of a German seller', caseThreeLines],
        [
          'one delivery day',
          [filters, { ...discs, delivery: filters.delivery }],
        ],
        [
          'two rates and a flat discount after a return',
          [
            {
              ...filters,
              quantity: '2',
              price: '5.00',
              discountFlat: '3.33',
              net: '6.67',
            },
            { ...discs, rate: '7' },
          ],
        ],
        [
          'free lines, one of them alone at its rate',
          [
            { ...filters, price: '0.00' },
            { ...filters, discountPercent: '100' },
            filters,
            { ...discs, price: '0.00', discountPercent: undefined, rate: '7' },
          ],
        ],
        [
          'special characters in the text',
          [{ ...filters, name: 'Öl & <Filter>\u0001 "5W"' }, discs],
        ],
      ])(
        'passes the pinned rules with %s',
        async (_label, lines) => {
          const { xml } = serializeStandardInvoice(
            invoiceInput(profile, { lines }),
          );
          await expect(ruleIds(profile, xml.toString('utf8'))).resolves.toEqual(
            { decision: 'ACCEPT', rules: [] },
          );
        },
        60_000,
      );

      it.each<[string, Record<string, CreditFixtureLine>, FixtureLine[]]>([
        [
          'a part of case 3',
          { 'line-1': { quantity: '1' }, 'line-3': { quantity: '1' } },
          caseThreeLines,
        ],
        [
          'one of two pieces with a flat discount',
          { 'line-2': { quantity: '1' } },
          flatDiscountLines,
        ],
      ])(
        'passes the pinned rules with a 381 over %s',
        async (_label, credited, lines) => {
          const { xml } = serializeCreditNote(
            creditNoteInput(profile, credited, { lines }),
          );
          await expect(ruleIds(profile, xml.toString('utf8'))).resolves.toEqual(
            { decision: 'ACCEPT', rules: [] },
          );
        },
        60_000,
      );
    },
  );

  it('accepts the largest collective invoice and prints the time (AUT-4542)', async () => {
    const { xml } = serializeStandardInvoice(
      invoiceInput(xrechnung, { lines: largestCollectiveLines() }),
    );
    const text = xml.toString('utf8');
    await ruleIds(xrechnung, text);
    const startedAt = performance.now();
    await expect(ruleIds(xrechnung, text)).resolves.toEqual({
      decision: 'ACCEPT',
      rules: [],
    });
    // Not asserted: this machine is not the production validator.
    process.stdout.write(
      `KoSIT check of 1,000 lines, warm: ${(performance.now() - startedAt).toFixed(0)} ms\n`,
    );
  }, 300_000);

  it('rejects an unknown unit code in the Factur-X code list', async () => {
    const result = await ruleIds(
      zugferd,
      change(invoice(zugferd), 'unitCode="H87"', 'unitCode="XXX"'),
    );
    expect(result.decision).toBe('REJECT');
    // Factur-X reports its BT-130 code list violation under its own rule ID.
    expect(result.rules).toContain('FX-SCH-A-000613');
  }, 60_000);

  it('reports Schematron warnings raised by successful reports', async () => {
    // The gross fixture without its gross amount: valid, so that amount is its only violation.
    const evidence = await validate(
      zugferd,
      grossAllowance(invoice(zugferd), ''),
    );
    expect(evidence.decision).toBe('ACCEPT');
    expect(evidence.findings).toContainEqual({
      ruleId: 'FX-SCH-R-001737',
      severity: 'warning',
    });
  }, 60_000);

  it('reports the severity KoSIT assigns, not the raw rule flag', async () => {
    const evidence = await validate(
      xrechnung,
      change(invoice(xrechnung), 'unitCode="H87"', 'unitCode="XXX"'),
    );
    expect(evidence.decision).toBe('ACCEPT');
    expect(evidence.findings).toContainEqual({
      ruleId: 'BR-CL-23',
      severity: 'warning',
    });
  }, 60_000);

  it('does not fetch a DTD that a candidate points at', async () => {
    const requests: string[] = [];
    const dtd = createServer((request, response) => {
      requests.push(request.url ?? '');
      response.end('');
    });
    await new Promise<void>((done) => dtd.listen(0, '127.0.0.1', done));
    const { port } = dtd.address() as AddressInfo;
    const result = await ruleIds(
      zugferd,
      change(
        invoice(zugferd),
        '?>\n',
        `?>\n<!DOCTYPE rsm:CrossIndustryInvoice SYSTEM "http://127.0.0.1:${port}/x.dtd">\n`,
      ),
    );
    dtd.close();
    expect(result.decision).toBe('REJECT');
    expect(requests).toEqual([]);
  }, 60_000);

  it('does not let one profile accept the other profile document', async () => {
    const result = await ruleIds(zugferd, invoice(xrechnung));
    expect(result).toEqual({ decision: 'REJECT', rules: ['NO_SCENARIO'] });
  }, 60_000);

  it('answers 422 for an unknown version', async () => {
    const response = await fetch(
      `${validator.url}/validate?profileCode=ZUGFERD_EN16931&profileVersion=2.5`,
      { method: 'POST', body: '<x/>' },
    );
    expect(response.status).toBe(422);
    await expect(response.json()).resolves.toEqual({ code: 'UNKNOWN_PROFILE' });
  });

  it('refuses evidence from a bundle other than the pinned one', async () => {
    await expect(
      validate({ ...zugferd, bundleSha256: 'f'.repeat(64) }, invoice(zugferd)),
    ).rejects.toMatchObject({ reason: 'EVIDENCE_MISMATCH' });
  }, 60_000);
});

describe('validator start-up fails closed (AUT-4290)', () => {
  it.each<[string, (bundles: string) => void, RegExp]>([
    [
      'a missing package',
      (bundles) =>
        rmSync(join(bundles, 'xrechnung-cii-3.0.2'), { recursive: true }),
      /do not match required/,
    ],
    [
      'a changed code list',
      (bundles) =>
        appendFileSync(
          join(
            bundles,
            'facturx-en16931-1.10.0/xsl/FACTUR-X_EN16931_codedb.xml',
          ),
          '\n',
        ),
      /Missing or changed rule file/,
    ],
    [
      'an unlisted file',
      (bundles) =>
        writeFileSync(join(bundles, 'xrechnung-cii-3.0.2/extra.xsl'), ''),
      /Manifest does not cover/,
    ],
  ])(
    'does not become ready with %s',
    async (_label, damage, reason) => {
      const copy = mkdtempSync(join(tmpdir(), 'einvoice-bundles-'));
      cpSync(join(validatorDirectory, 'bundles'), copy, { recursive: true });
      damage(copy);
      await expect(startValidator({ bundles: copy })).rejects.toThrow(reason);
      rmSync(copy, { recursive: true });
    },
    60_000,
  );

  it('answers 503 and exits when a validation exceeds its deadline', async () => {
    const stuck = await startValidator({ timeoutMs: 0 });
    await expect(
      validateEInvoiceCandidate(
        {
          serviceUrl: stuck.url,
          fetchIdToken: async () => 't',
          deadlineMs: 30_000,
        },
        zugferd,
        Buffer.from(invoice(zugferd)),
      ),
    ).rejects.toMatchObject({ reason: 'VALIDATOR_UNAVAILABLE' });
    await expect(stuck.exitCode).resolves.toBe(70);
  }, 180_000);
});

describe('validator client deadline and identity (AUT-4290)', () => {
  it.each<[string, () => Promise<string>, string[]]>([
    [
      'a validator that never answers',
      async () => 'id-token',
      ['Bearer id-token'],
    ],
    [
      'an identity token that never arrives',
      () => new Promise<string>(() => {}),
      [],
    ],
  ])('gives up once on %s', async (_label, fetchIdToken, expected) => {
    const seen: IncomingHttpHeaders[] = [];
    const silent = createServer((request) => seen.push(request.headers));
    await new Promise<void>((done) => silent.listen(0, '127.0.0.1', done));
    const { port } = silent.address() as AddressInfo;
    await expect(
      validateEInvoiceCandidate(
        {
          serviceUrl: `http://127.0.0.1:${port}`,
          fetchIdToken,
          deadlineMs: 1_000,
        },
        zugferd,
        Buffer.from('<x/>'),
      ),
    ).rejects.toMatchObject({ reason: 'VALIDATOR_UNAVAILABLE' });
    expect(seen.map((headers) => headers.authorization)).toEqual(expected);
    silent.closeAllConnections();
    silent.close();
  });
});
