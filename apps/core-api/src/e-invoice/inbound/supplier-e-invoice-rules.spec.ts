import { describe, expect, it } from '@jest/globals';
import type { EInvoiceValidationEvidence } from '../../finance/einvoice/einvoice-validator.client.js';
import {
  ciiInvoice,
  SAMPLE_ISSUE_DATE,
  type SampleInvoice,
  ublInvoice,
} from '../../../test/support/supplier-e-invoice-samples.js';
import { parseSupplierEInvoice } from './supplier-e-invoice-parser.js';
import {
  errorFinding,
  isAddressedTo,
  isSameSeller,
  readSupplierInvoice,
  resolveInvoiceStatus,
  validatorFindings,
} from './supplier-e-invoice-rules.js';

const COMPANY = {
  name: 'Autohaus Muster GmbH',
  vat_id: 'DE987654321',
  country_iso: 'AT' as const,
};

const readXml = (xml: Buffer, today = SAMPLE_ISSUE_DATE) =>
  readSupplierInvoice({ parsed: parseSupplierEInvoice(xml) }, COMPANY, today);

const read = (sample: SampleInvoice, today?: string) =>
  readXml(ciiInvoice(sample), today);

const codesOf = (sample: SampleInvoice) =>
  read(sample).findings.map((finding) => finding.code);

function evidence(
  decision: 'ACCEPT' | 'REJECT',
  findings: EInvoiceValidationEvidence['findings'] = [],
): EInvoiceValidationEvidence {
  const digest = 'a'.repeat(64);
  return {
    decision,
    findings,
    xmlSha256: digest,
    profileCode: 'ZUGFERD_EN16931',
    profileVersion: '2.6',
    validatorVersion: '1.6.3',
    bundleVersion: '1.10.0',
    bundleSha256: digest,
    reportSha256: digest,
  };
}

describe('supplier e-invoice rules (AUT-4301)', () => {
  it('compares VAT IDs when both sides have one, otherwise names', () => {
    const buyer = (buyerName: string | null, buyerVatId: string | null) => ({
      buyerName,
      buyerVatId,
    });
    expect(isAddressedTo(buyer('Anders', 'DE 987 654 321'), COMPANY)).toBe(
      true,
    );
    expect(isAddressedTo(buyer(COMPANY.name, 'DE111111111'), COMPANY)).toBe(
      false,
    );
    expect(isAddressedTo(buyer('AUTOHAUS  Muster GmbH.', null), COMPANY)).toBe(
      true,
    );
    expect(isAddressedTo(buyer(null, null), COMPANY)).toBe(false);
  });

  it('recognises a seller by VAT ID, tax number or name, not by missing values', () => {
    const seller = (name?: string, vat?: string, tax?: string) => ({
      sellerName: name ?? null,
      sellerVatId: vat ?? null,
      sellerTaxNumber: tax ?? null,
    });
    expect(isSameSeller(seller('A', 'DE1'), seller('B', 'de 1'))).toBe(true);
    expect(isSameSeller(seller('A', '', '12/3'), seller('B', '', '12 3'))).toBe(
      true,
    );
    expect(isSameSeller(seller('A GmbH'), seller('a gmbh'))).toBe(true);
    expect(isSameSeller(seller(), seller())).toBe(false);
    expect(isSameSeller(seller('A', 'DE1'), seller('B', 'DE2'))).toBe(false);
  });

  it('collects every reason that can be read from the file', () => {
    const invoice = read({
      number: '',
      guideline: 'urn:other',
      buyerName: 'Fremd',
    });
    expect(invoice.profile).toBeNull();
    expect(invoice.findings.map((finding) => finding.code)).toEqual([
      'UNSUPPORTED_PROFILE',
      'INVOICE_NUMBER_MISSING',
      'RECIPIENT_MISMATCH',
    ]);
  });

  it('keeps the reason of an XML that was not read', () => {
    expect(
      readSupplierInvoice(
        { rejection: 'XML_MALFORMED' },
        COMPANY,
        SAMPLE_ISSUE_DATE,
      ),
    ).toMatchObject({
      content: null,
      findings: [{ code: 'XML_MALFORMED', severity: 'error' }],
    });
  });

  describe('what cannot become a purchase bill (AUT-4302)', () => {
    it.each<[string, SampleInvoice, string[]]>([
      ['an ordinary invoice', {}, []],
      ['a credit note', { typeCode: '381' }, ['CREDIT_NOTE']],
      ['a total of zero', { lines: [{ net: '0.00' }] }, ['CREDIT_NOTE']],
      [
        'a corrected invoice',
        { typeCode: '384' },
        ['DOCUMENT_TYPE_UNSUPPORTED'],
      ],
      ['another currency', { currency: 'CHF' }, ['FOREIGN_CURRENCY']],
      ['a prepayment', { prepaid: '19.00' }, ['PREPAID_AMOUNT']],
      [
        'VAT of another country, also at a rate we know',
        { sellerVatId: 'FR12345678901' },
        ['TAX_UNSUPPORTED'],
      ],
      [
        'a rate that the country does not have',
        { lines: [{ net: '100.00', taxRate: '19' }] },
        ['TAX_UNSUPPORTED'],
      ],
      [
        'a tax category without a code of ours',
        { lines: [{ net: '100.00', taxCategory: 'L', taxRate: '7' }] },
        ['TAX_UNSUPPORTED'],
      ],
      [
        'reverse charge from abroad',
        {
          sellerVatId: 'DE123456789',
          lines: [{ net: '100.00', taxCategory: 'AE', taxRate: '0' }],
        },
        [],
      ],
    ])('judges %s', (_name, sample, expected) => {
      expect(codesOf({ buyerVatId: COMPANY.vat_id, ...sample })).toEqual(
        expected,
      );
    });

    it('knows a credit note by its root element too', () => {
      const xml = ublInvoice({ typeCode: '380' }, 'CreditNote');
      expect(readXml(xml).findings.map(({ code }) => code)).toEqual([
        'CREDIT_NOTE',
      ]);
    });

    it.each<[string, SampleInvoice, string]>([
      ['2040-01-01', {}, 'PURCHASE_INVOICE_DATE_OUT_OF_RANGE'],
      [SAMPLE_ISSUE_DATE, { number: 'R'.repeat(65) }, 'NUMBER_TOO_LONG'],
      [
        SAMPLE_ISSUE_DATE,
        { lines: [{ net: '1.00', name: 'x' }, { net: '' }] },
        'LINE_AMOUNT',
      ],
    ])(
      'names why the content cannot be used (%s, %j)',
      (today, sample, ruleId) => {
        expect(read(sample, today).findings).toContainEqual({
          code: 'CONTENT_UNSUPPORTED',
          severity: 'error',
          ruleId,
        });
      },
    );
  });

  it('keeps warnings apart from failed rules', () => {
    expect(
      validatorFindings(
        evidence('REJECT', [
          { ruleId: 'BR-CO-15', severity: 'fatal' },
          { ruleId: 'BR-DE-15', severity: 'warning' },
        ]),
      ),
    ).toEqual([
      errorFinding('RULE_FAILED', { ruleId: 'BR-CO-15' }),
      {
        ...errorFinding('RULE_FAILED', { ruleId: 'BR-DE-15' }),
        severity: 'warning',
      },
    ]);
    expect(validatorFindings(evidence('REJECT'))).toHaveLength(1);
  });

  it('decides the status', () => {
    const accepted = evidence('ACCEPT');
    const warning = [
      { ...errorFinding('RULE_FAILED'), severity: 'warning' as const },
    ];
    const mismatch = [errorFinding('RECIPIENT_MISMATCH')];
    expect(resolveInvoiceStatus([], true, accepted)).toBe('VALID');
    expect(resolveInvoiceStatus(warning, true, accepted)).toBe('VALID');
    expect(resolveInvoiceStatus(mismatch, true, accepted)).toBe('NEEDS_REVIEW');
    expect(resolveInvoiceStatus(mismatch, false, null)).toBe('NEEDS_REVIEW');
    // An outage decides nothing.
    expect(resolveInvoiceStatus([], true, null)).toBe('VALIDATION_PENDING');
    expect(resolveInvoiceStatus(mismatch, true, null)).toBe(
      'VALIDATION_PENDING',
    );
  });
});
