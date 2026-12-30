import { describe, expect, it } from '@jest/globals';
import type { EInvoiceValidationEvidence } from '../../finance/einvoice/einvoice-validator.client.js';
import { ciiInvoice } from '../../../test/support/supplier-e-invoice-samples.js';
import {
  errorFinding,
  isAddressedTo,
  isSameSeller,
  readSupplierInvoice,
  resolveInvoiceStatus,
  validatorFindings,
} from './supplier-e-invoice-rules.js';

const COMPANY = { name: 'Autohaus Muster GmbH', vat_id: 'DE987654321' };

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
    const read = readSupplierInvoice(
      ciiInvoice({ number: '', guideline: 'urn:other', buyerName: 'Fremd' }),
      COMPANY,
    );
    expect(read.profile).toBeNull();
    expect(read.findings.map((finding) => finding.code)).toEqual([
      'UNSUPPORTED_PROFILE',
      'INVOICE_NUMBER_MISSING',
      'RECIPIENT_MISMATCH',
    ]);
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
