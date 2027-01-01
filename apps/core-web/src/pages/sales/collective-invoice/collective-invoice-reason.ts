import type { CollectivePreviewPart } from '@/api/collective-invoice'

/** Short names of the problems for the line under the button; the card shows each one in full. */
const PROBLEM_REASON = {
  CUSTOMER_IDENTITY_INCOMPLETE: 'customer',
  AT_RECIPIENT_UID_REQUIRED: 'recipientVatId',
  SELLER_IDENTITY_INCOMPLETE: 'seller',
  INVOICE_PAYMENT_TERMS_MISSING: 'paymentTerms',
  ACCOUNTING_MAPPING_INCOMPLETE: 'accounting',
  E_INVOICE_FACTS_INCOMPLETE: 'eInvoice',
  E_INVOICE_SELLER_DATA_INCOMPLETE: 'eInvoice',
  E_INVOICE_PROFILE_INACTIVE: 'eInvoice',
  E_INVOICE_PROFILE_UNSUPPORTED: 'eInvoice',
  E_INVOICE_REVIEW_REQUIRED: 'eInvoice',
  FISCAL_PERIOD_LOCKED: 'periodLocked',
  FISCAL_PERIOD_IN_CLOSING: 'periodLocked',
} as const

type ProblemReason = (typeof PROBLEM_REASON)[keyof typeof PROBLEM_REASON]
export type IssueReason = ProblemReason | 'other' | 'blockedOwnerOnly' | 'resendFirst'

const isKnownProblem = (code: string): code is keyof typeof PROBLEM_REASON => code in PROBLEM_REASON

/** Why a part cannot be issued now, or null. An owner overrides a customer block in the dialog. */
export function issueReasonOf(
  { problems: [problem], blocked_customers: blocked }: Pick<CollectivePreviewPart, 'problems' | 'blocked_customers'>,
  { isOwner, isUnclear }: { isOwner: boolean; isUnclear: boolean },
): IssueReason | null {
  if (isUnclear) return 'resendFirst'
  if (problem) return isKnownProblem(problem.code) ? PROBLEM_REASON[problem.code] : 'other'
  return blocked.length > 0 && !isOwner ? 'blockedOwnerOnly' : null
}

/** Whether a row can be issued together with others. A blocked customer never: the owner gives the reason on its own page. */
export const isTickable = (row: Pick<CollectivePreviewPart, 'problems' | 'blocked_customers'>) =>
  issueReasonOf(row, { isOwner: false, isUnclear: false }) === null
