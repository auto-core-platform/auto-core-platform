/**
 * Findings and the resulting status of a received invoice (AUT-4301, EI18). Pure: no database,
 * network or clock.
 */
import type { SupplierEInvoiceStatus } from '@prisma/client';
import {
  type InboundEInvoiceProfile,
  resolveInboundEInvoiceProfile,
} from '../../finance/einvoice/einvoice-profile.registry.js';
import type { EInvoiceValidationEvidence } from '../../finance/einvoice/einvoice-validator.client.js';
import { normalizeVatId } from '../../invoices/tax-case/eu-vat-id.js';
import {
  parseSupplierEInvoice,
  type SupplierEInvoiceFacts,
} from './supplier-e-invoice-parser.js';
import {
  type EInvoiceSyntax,
  SupplierXmlRejectedError,
} from './supplier-e-invoice-xml.js';

export const SUPPLIER_E_INVOICE_FINDING_CODES = [
  'AMBIGUOUS_PAYLOAD',
  'INVOICE_NUMBER_MISSING',
  'PDF_UNREADABLE',
  'RECIPIENT_MISMATCH',
  'REFERENCE_CONFLICT',
  'RULE_FAILED',
  'UNSUPPORTED_PROFILE',
  'XML_DECLARATION_FORBIDDEN',
  'XML_ENCODING_UNSUPPORTED',
  'XML_MALFORMED',
  'XML_TOO_LARGE',
] as const;

type SupplierEInvoiceFindingCode =
  (typeof SUPPLIER_E_INVOICE_FINDING_CODES)[number];

export type SupplierEInvoiceFinding = {
  code: SupplierEInvoiceFindingCode;
  severity: 'error' | 'warning';
  /** The rule of the validator, for RULE_FAILED. */
  ruleId?: string;
  /** The earlier receipt, for REFERENCE_CONFLICT. */
  receiptId?: string;
};

export type ReceivingCompany = { name: string; vat_id: string | null };

export type SupplierSeller = Pick<
  SupplierEInvoiceFacts,
  'sellerName' | 'sellerVatId' | 'sellerTaxNumber'
>;

export type ReadSupplierInvoice = {
  syntax: EInvoiceSyntax | null;
  profile: InboundEInvoiceProfile | null;
  facts: SupplierEInvoiceFacts | null;
  findings: SupplierEInvoiceFinding[];
};

export const errorFinding = (
  code: SupplierEInvoiceFindingCode,
  detail: Pick<SupplierEInvoiceFinding, 'ruleId' | 'receiptId'> = {},
): SupplierEInvoiceFinding => ({ code, severity: 'error', ...detail });

/** Everything that can be said about the XML without the validator and other receipts. */
export function readSupplierInvoice(
  xml: Uint8Array,
  company: ReceivingCompany,
): ReadSupplierInvoice {
  let parsed: ReturnType<typeof parseSupplierEInvoice>;
  try {
    parsed = parseSupplierEInvoice(xml);
  } catch (error) {
    if (!(error instanceof SupplierXmlRejectedError)) throw error;
    return {
      syntax: null,
      profile: null,
      facts: null,
      findings: [errorFinding(error.code)],
    };
  }
  const { syntax, facts } = parsed;
  const profile = resolveInboundEInvoiceProfile(syntax, facts.guidelineId);
  const findings: SupplierEInvoiceFinding[] = [];
  if (!profile) findings.push(errorFinding('UNSUPPORTED_PROFILE'));
  if (!facts.number) findings.push(errorFinding('INVOICE_NUMBER_MISSING'));
  if (!isAddressedTo(facts, company)) {
    findings.push(errorFinding('RECIPIENT_MISMATCH'));
  }
  return { syntax, profile, facts, findings };
}

/** VAT IDs decide when both sides have one, otherwise the names. */
export function isAddressedTo(
  facts: Pick<SupplierEInvoiceFacts, 'buyerName' | 'buyerVatId'>,
  company: ReceivingCompany,
): boolean {
  const claimed = normalizeVatId(facts.buyerVatId);
  const own = normalizeVatId(company.vat_id);
  if (claimed && own) return claimed === own;
  return sameText(facts.buyerName, company.name);
}

/** The same supplier by VAT ID, tax number or name. */
export function isSameSeller(a: SupplierSeller, b: SupplierSeller): boolean {
  const vatId = normalizeVatId(a.sellerVatId);
  return (
    (vatId !== '' && vatId === normalizeVatId(b.sellerVatId)) ||
    sameText(a.sellerTaxNumber, b.sellerTaxNumber) ||
    sameText(a.sellerName, b.sellerName)
  );
}

/** What the validator reported. A rejection always leaves an error behind. */
export function validatorFindings(
  evidence: EInvoiceValidationEvidence,
): SupplierEInvoiceFinding[] {
  const findings = evidence.findings.map(
    ({ ruleId, severity }): SupplierEInvoiceFinding => ({
      ...errorFinding('RULE_FAILED', { ruleId }),
      severity: /^(?:warn|info)/i.test(severity) ? 'warning' : 'error',
    }),
  );
  const rejected = evidence.decision !== 'ACCEPT';
  return rejected && !hasError(findings)
    ? [...findings, errorFinding('RULE_FAILED')]
    : findings;
}

/**
 * The status of an invoice whose XML was found. Without the answer of the validator it stays
 * pending: an outage never makes an invoice valid or invalid.
 */
export function resolveInvoiceStatus(
  findings: readonly SupplierEInvoiceFinding[],
  needsValidator: boolean,
  evidence: EInvoiceValidationEvidence | null,
): SupplierEInvoiceStatus {
  if (needsValidator && !evidence) return 'VALIDATION_PENDING';
  return hasError(findings) ? 'NEEDS_REVIEW' : 'VALID';
}

function hasError(findings: readonly SupplierEInvoiceFinding[]): boolean {
  return findings.some((finding) => finding.severity === 'error');
}

/** Letters and digits only, so that case, spacing and punctuation make no difference. */
function comparable(value: string | null): string {
  return (value ?? '')
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, '');
}

function sameText(a: string | null, b: string | null): boolean {
  const text = comparable(a);
  return text !== '' && text === comparable(b);
}
