import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { SupplierEInvoiceFinding, SupplierEInvoiceFindingCode } from '@/api/supplier-e-invoices'
import { getErrorMessage } from '@/lib/error-utils'

const FINDING_KEYS = {
  AMBIGUOUS_PAYLOAD: 'purchaseBills.eInvoice.finding.AMBIGUOUS_PAYLOAD',
  CONTENT_UNSUPPORTED: 'purchaseBills.eInvoice.finding.CONTENT_UNSUPPORTED',
  CREDIT_NOTE: 'purchaseBills.eInvoice.finding.CREDIT_NOTE',
  DOCUMENT_TYPE_UNSUPPORTED: 'purchaseBills.eInvoice.finding.DOCUMENT_TYPE_UNSUPPORTED',
  FOREIGN_CURRENCY: 'purchaseBills.eInvoice.finding.FOREIGN_CURRENCY',
  INVOICE_NUMBER_MISSING: 'purchaseBills.eInvoice.finding.INVOICE_NUMBER_MISSING',
  PDF_UNREADABLE: 'purchaseBills.eInvoice.finding.PDF_UNREADABLE',
  PREPAID_AMOUNT: 'purchaseBills.eInvoice.finding.PREPAID_AMOUNT',
  RECIPIENT_MISMATCH: 'purchaseBills.eInvoice.finding.RECIPIENT_MISMATCH',
  REFERENCE_CONFLICT: 'purchaseBills.eInvoice.finding.REFERENCE_CONFLICT',
  RULE_FAILED: 'purchaseBills.eInvoice.finding.RULE_FAILED',
  TAX_UNSUPPORTED: 'purchaseBills.eInvoice.finding.TAX_UNSUPPORTED',
  UNSUPPORTED_PROFILE: 'purchaseBills.eInvoice.finding.UNSUPPORTED_PROFILE',
  XML_DECLARATION_FORBIDDEN: 'purchaseBills.eInvoice.finding.XML_DECLARATION_FORBIDDEN',
  XML_ENCODING_UNSUPPORTED: 'purchaseBills.eInvoice.finding.XML_ENCODING_UNSUPPORTED',
  XML_MALFORMED: 'purchaseBills.eInvoice.finding.XML_MALFORMED',
  XML_TOO_LARGE: 'purchaseBills.eInvoice.finding.XML_TOO_LARGE',
} as const satisfies Record<SupplierEInvoiceFindingCode, string>

/** Reasons of the e-invoice check itself; every other reason is an error code of the bill. */
const CONTENT_REASON_KEYS = {
  ISSUE_DATE_MISSING: 'purchaseBills.eInvoice.contentReason.ISSUE_DATE_MISSING',
  LINE_AMOUNT: 'purchaseBills.eInvoice.contentReason.LINE_AMOUNT',
  LINES_MISSING: 'purchaseBills.eInvoice.contentReason.LINES_MISSING',
  NUMBER_TOO_LONG: 'purchaseBills.eInvoice.contentReason.NUMBER_TOO_LONG',
  TOO_MANY_LINES: 'purchaseBills.eInvoice.contentReason.TOO_MANY_LINES',
} as const

const isContentReason = (code: string): code is keyof typeof CONTENT_REASON_KEYS =>
  Object.hasOwn(CONTENT_REASON_KEYS, code)

/** The rule id of the validator, or in words why no draft can be made. */
function findingDetail({ code, ruleId }: SupplierEInvoiceFinding, t: TFunction<'finance'>): string | null {
  if (!ruleId) return null
  if (code !== 'CONTENT_UNSUPPORTED') return ruleId
  return isContentReason(ruleId) ? t(CONTENT_REASON_KEYS[ruleId]) : getErrorMessage({ data: { code: ruleId } }, ruleId)
}

export function EInvoiceFindings({ findings }: { findings: SupplierEInvoiceFinding[] }) {
  const { t } = useTranslation('finance')
  if (findings.length === 0) return null
  return (
    <section className="space-y-1">
      <h3 className="text-sm font-medium">{t('purchaseBills.eInvoice.review.findings')}</h3>
      <ul className="list-disc space-y-1 pl-5 text-sm">
        {findings.map((finding) => {
          const detail = findingDetail(finding, t)
          return (
            <li key={`${finding.code}-${finding.ruleId ?? ''}`}>
              {t(FINDING_KEYS[finding.code] ?? 'purchaseBills.eInvoice.status.NEEDS_REVIEW')}
              {detail && <span className="break-words text-muted-foreground"> ({detail})</span>}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

/** Short text of a finding code in the list. */
export function useFindingText() {
  const { t } = useTranslation('finance')
  return (code: string) => {
    const key = FINDING_KEYS[code as SupplierEInvoiceFindingCode]
    return key ? t(key) : null
  }
}
