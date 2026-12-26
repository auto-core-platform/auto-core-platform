import type {
  CustomerType,
  EInvoiceClassification,
  EInvoiceCustomerType,
} from '@prisma/client';

/** ADR-0054 §2: the default profile of a covered German B2B sale. */
const DEFAULT_PROFILE = 'ZUGFERD_EN16931';

/** § 27(38) UStG: the total turnover limit of the 2027 window. */
const TURNOVER_LIMIT_EUR = 800_000;

export type EInvoiceApprovalFacts = {
  version: number;
  classification: EInvoiceClassification;
  valid_from: Date;
  valid_until: Date;
  prior_year_turnover: { greaterThan(value: number): boolean } | null;
  turnover_year: number | null;
};

export type EInvoiceRecipientFacts = {
  customer_type: EInvoiceCustomerType;
  established_in_germany: boolean | null;
  required_profile: string | null;
  pdf_consent_at: Date | null;
};

export type EInvoiceFacts = {
  sellerCountry: string;
  /** Entitlement and activation together. */
  active: boolean;
  approvals: EInvoiceApprovalFacts[];
  recipient: EInvoiceRecipientFacts | null;
  buyer: { type: CustomerType; address_country: string | null };
  /** `YYYY-MM-DD` */
  supplyDay: string;
  /** `YYYY-MM-DD` */
  transmissionDay: string;
};

export type EInvoiceReviewReason =
  | 'APPROVAL_MISSING'
  | 'APPROVAL_EXPIRED'
  | 'RECIPIENT_UNCLASSIFIED'
  | 'PUBLIC_BUYER'
  | 'TURNOVER_UNKNOWN'
  | 'CONSENT_MISSING';

export type EInvoiceDecision =
  | { route: 'ORDINARY' }
  | { route: 'TRANSITIONAL_PDF' }
  | { route: 'STRUCTURED'; profile: string }
  | { route: 'REVIEW'; reason: EInvoiceReviewReason };

const ordinary: EInvoiceDecision = { route: 'ORDINARY' };

const structured = (profile = DEFAULT_PROFILE): EInvoiceDecision => ({
  route: 'STRUCTURED',
  profile,
});

const review = (reason: EInvoiceReviewReason): EInvoiceDecision => ({
  route: 'REVIEW',
  reason,
});

const day = (date: Date) => date.toISOString().slice(0, 10);

/**
 * The newest version that has started on the day, unless it has run out: an older version it
 * replaced never comes back.
 */
export function approvalOn(
  approvals: EInvoiceApprovalFacts[],
  onDay: string,
): EInvoiceApprovalFacts | undefined {
  const [latest] = approvals
    .filter((a) => day(a.valid_from) <= onDay)
    .sort((a, b) => b.version - a.version);
  return latest && onDay <= day(latest.valid_until) ? latest : undefined;
}

/** A CRM private customer without a record is a consumer; a CRM company stays unclassified. */
function customerTypeOf({ recipient, buyer }: EInvoiceFacts) {
  if (recipient) return recipient.customer_type;
  return buyer.type === 'PRIVATE' ? 'B2C' : null;
}

/** Without a recorded answer only a DE address counts; its absence does not prove a foreign buyer. */
function isEstablishedInGermany({ recipient, buyer }: EInvoiceFacts) {
  return recipient?.established_in_germany ?? buyer.address_country === 'DE';
}

/**
 * The outcome when the German obligation cannot apply or cannot be decided, null for a domestic
 * B2B sale.
 */
function outsideDomesticB2b(facts: EInvoiceFacts): EInvoiceDecision | null {
  const customerType = customerTypeOf(facts);
  if (customerType === 'B2C') return ordinary;
  if (facts.recipient?.established_in_germany === false) return ordinary;
  if (customerType === null) return review('RECIPIENT_UNCLASSIFIED');
  if (customerType === 'B2G') return review('PUBLIC_BUYER');
  return isEstablishedInGermany(facts)
    ? null
    : review('RECIPIENT_UNCLASSIFIED');
}

/** § 27(38) UStG: only the 2027 window depends on the prior calendar year's total turnover. */
function turnoverBar(
  supplyYear: number,
  approval: EInvoiceApprovalFacts,
): EInvoiceDecision | null {
  if (supplyYear !== 2027) return null;
  const { prior_year_turnover: turnover, turnover_year: year } = approval;
  if (!turnover || year !== supplyYear - 1) return review('TURNOVER_UNKNOWN');
  return turnover.greaterThan(TURNOVER_LIMIT_EUR) ? structured() : null;
}

/** § 27(38) UStG, checked against both the supply and the transmission date. */
function transitionalDecision(
  facts: EInvoiceFacts,
  approval: EInvoiceApprovalFacts,
): EInvoiceDecision {
  const supplyYear = Number(facts.supplyDay.slice(0, 4));
  const lastDay = supplyYear === 2027 ? '2027-12-31' : '2026-12-31';
  if (supplyYear > 2027 || facts.transmissionDay > lastDay) return structured();
  const bar = turnoverBar(supplyYear, approval);
  if (bar) return bar;
  return facts.recipient?.pdf_consent_at
    ? { route: 'TRANSITIONAL_PDF' }
    : review('CONSENT_MISSING');
}

/**
 * ADR-0054 §3: which way a document may be issued. Neither DE plus B2B nor an Austrian seller
 * establishes an obligation; only a recipient mandate or an approved classification does.
 */
export function decideEInvoiceRoute(facts: EInvoiceFacts): EInvoiceDecision {
  if (facts.recipient?.required_profile) {
    return structured(facts.recipient.required_profile);
  }
  if (facts.sellerCountry !== 'DE') return ordinary;
  const approval = approvalOn(facts.approvals, facts.transmissionDay);
  if (!approval) {
    if (facts.approvals.length > 0) return review('APPROVAL_EXPIRED');
    return facts.active ? review('APPROVAL_MISSING') : ordinary;
  }
  if (approval.classification === 'OUT_OF_SCOPE') return ordinary;
  // § 27(38) UStG: a supply before 2025 is under no obligation, whatever the classification.
  if (facts.supplyDay < '2025-01-01') return ordinary;
  const outside = outsideDomesticB2b(facts);
  if (outside) return outside;
  return approval.classification === 'MANDATORY_EN16931'
    ? structured()
    : transitionalDecision(facts, approval);
}
