/**
 * Findings and the resulting status of a received invoice (AUT-4301, EI18). Pure: no database,
 * network or clock.
 */
import type {
  LegalEntityCountry,
  SupplierEInvoiceStatus,
} from '@prisma/client';
import {
  type InboundEInvoiceProfile,
  resolveInboundEInvoiceProfile,
} from '../../finance/einvoice/einvoice-profile.registry.js';
import type { EInvoiceValidationEvidence } from '../../finance/einvoice/einvoice-validator.client.js';
import { normalizeVatId } from '../../invoices/tax-case/eu-vat-id.js';
import {
  purchaseTaxOf,
  type SupplierEInvoiceContent,
} from './supplier-e-invoice-content.js';
import { findContentProblem } from './supplier-e-invoice-draft.js';
import type {
  ParsedSupplierEInvoice,
  SupplierEInvoiceFacts,
} from './supplier-e-invoice-parser.js';
import type { SupplierXmlReading } from './supplier-e-invoice-pdf.js';
import type { EInvoiceSyntax } from './supplier-e-invoice-xml.js';

export const SUPPLIER_E_INVOICE_FINDING_CODES = [
  'AMBIGUOUS_PAYLOAD',
  'CONTENT_UNSUPPORTED',
  'CREDIT_NOTE',
  'DOCUMENT_TYPE_UNSUPPORTED',
  'FOREIGN_CURRENCY',
  'INVOICE_NUMBER_MISSING',
  'PDF_UNREADABLE',
  'PREPAID_AMOUNT',
  'RECIPIENT_MISMATCH',
  'REFERENCE_CONFLICT',
  'RULE_FAILED',
  'TAX_UNSUPPORTED',
  'UNSUPPORTED_PROFILE',
  'XML_DECLARATION_FORBIDDEN',
  'XML_ENCODING_UNSUPPORTED',
  'XML_MALFORMED',
  'XML_TOO_LARGE',
] as const;

/** UNTDID 1001 codes that EN 16931 lists as credit notes. */
const CREDIT_NOTE_TYPE_CODES: ReadonlySet<string> = new Set([
  '81',
  '83',
  '261',
  '262',
  '296',
  '308',
  '381',
  '396',
  '420',
  '458',
  '532',
]);
const COMMERCIAL_INVOICE = '380';
const BILL_CURRENCY = 'EUR';

export type SupplierEInvoiceFindingCode =
  (typeof SUPPLIER_E_INVOICE_FINDING_CODES)[number];

export type SupplierEInvoiceFinding = {
  code: SupplierEInvoiceFindingCode;
  severity: 'error' | 'warning';
  /** The rule of the validator for RULE_FAILED, the reason for CONTENT_UNSUPPORTED. */
  ruleId?: string;
  /** The earlier receipt, for REFERENCE_CONFLICT. */
  receiptId?: string;
};

export type ReceivingCompany = {
  name: string;
  vat_id: string | null;
  country_iso: LegalEntityCountry;
};

export type SupplierSeller = Pick<
  SupplierEInvoiceFacts,
  'sellerName' | 'sellerVatId' | 'sellerTaxNumber'
>;

export type ReadSupplierInvoice = {
  syntax: EInvoiceSyntax | null;
  profile: InboundEInvoiceProfile | null;
  facts: SupplierEInvoiceFacts | null;
  content: SupplierEInvoiceContent | null;
  findings: SupplierEInvoiceFinding[];
};

export const errorFinding = (
  code: SupplierEInvoiceFindingCode,
  detail: Pick<SupplierEInvoiceFinding, 'ruleId' | 'receiptId'> = {},
): SupplierEInvoiceFinding => ({ code, severity: 'error', ...detail });

/**
 * Everything that can be said about the XML without the validator and other receipts. `today` is
 * YYYY-MM-DD.
 */
export function readSupplierInvoice(
  reading: SupplierXmlReading,
  company: ReceivingCompany,
  today: string,
): ReadSupplierInvoice {
  if ('rejection' in reading) {
    return {
      syntax: null,
      profile: null,
      facts: null,
      content: null,
      findings: [errorFinding(reading.rejection)],
    };
  }
  const { parsed } = reading;
  const { syntax, facts, content } = parsed;
  const profile = resolveInboundEInvoiceProfile(syntax, facts.guidelineId);
  const findings: SupplierEInvoiceFinding[] = [];
  if (!profile) findings.push(errorFinding('UNSUPPORTED_PROFILE'));
  if (!facts.number) findings.push(errorFinding('INVOICE_NUMBER_MISSING'));
  if (!isAddressedTo(facts, company)) {
    findings.push(errorFinding('RECIPIENT_MISMATCH'));
  }
  findings.push(...billFindings(parsed, company, today));
  return { syntax, profile, facts, content, findings };
}

/** Why the invoice cannot become a purchase bill, and what a person must know first (AUT-4302). */
function billFindings(
  parsed: ParsedSupplierEInvoice,
  company: ReceivingCompany,
  today: string,
): SupplierEInvoiceFinding[] {
  const { facts, content } = parsed;
  const findings = kindFindings(parsed);
  if (facts.currency !== BILL_CURRENCY) {
    findings.push(errorFinding('FOREIGN_CURRENCY'));
  }
  // The lines of a credit note or in another currency are not judged: it never becomes a bill.
  if (findings.length === 0) {
    findings.push(...contentFindings(parsed, company, today));
  }
  if (Number(content.prepaidAmount ?? 0) !== 0) {
    findings.push({ ...errorFinding('PREPAID_AMOUNT'), severity: 'warning' });
  }
  return findings;
}

function kindFindings({
  isCreditNoteRoot,
  facts,
}: ParsedSupplierEInvoice): SupplierEInvoiceFinding[] {
  const { typeCode, grandTotal } = facts;
  const isCreditNote =
    isCreditNoteRoot ||
    (typeCode !== null && CREDIT_NOTE_TYPE_CODES.has(typeCode)) ||
    (grandTotal !== null && Number(grandTotal) <= 0);
  if (isCreditNote) return [errorFinding('CREDIT_NOTE')];
  return typeCode === COMMERCIAL_INVOICE
    ? []
    : [errorFinding('DOCUMENT_TYPE_UNSUPPORTED')];
}

function contentFindings(
  { facts, content }: ParsedSupplierEInvoice,
  company: ReceivingCompany,
  today: string,
): SupplierEInvoiceFinding[] {
  if (hasForeignVat(facts, content, company)) {
    return [errorFinding('TAX_UNSUPPORTED')];
  }
  const problem = findContentProblem({
    // A missing number has its own finding.
    number: facts.number ?? '-',
    issueDate: facts.issueDate,
    content,
    country: company.country_iso,
    today,
  });
  return problem
    ? [
        errorFinding(
          problem.finding,
          problem.code ? { ruleId: problem.code } : {},
        ),
      ]
    : [];
}

/** VAT of another country is no input tax of the company, even when the rates are the same. */
function hasForeignVat(
  facts: SupplierEInvoiceFacts,
  content: SupplierEInvoiceContent,
  company: ReceivingCompany,
): boolean {
  const chargesVat = content.lines.some(
    (line) => Number(purchaseTaxOf(line)?.taxRate ?? 0) > 0,
  );
  const country =
    /^[A-Z]{2}/.exec(normalizeVatId(facts.sellerVatId))?.[0] ??
    content.sellerCountry;
  return chargesVat && country !== company.country_iso;
}

/** VAT IDs decide when both sides have one, otherwise the names. */
export function isAddressedTo(
  facts: Pick<SupplierEInvoiceFacts, 'buyerName' | 'buyerVatId'>,
  company: Pick<ReceivingCompany, 'name' | 'vat_id'>,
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
