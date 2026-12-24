import { useTranslation } from 'react-i18next'
import type { AccountingExportBlockerCode } from '@/api/useAccountingExportReadiness'
import { useLazyNamespaceBundleReady } from '@/lib/i18n'
import { FILTERABLE_REASON_CODES } from '@/pages/finance/accounting-export-readiness-parts'

// The reason labels live in the finance bundle, which the settings route does not load by itself.
const REASON_LABEL_NAMESPACES = ['finance'] as const

/** Readiness filter value and short label of a document reason; nothing for period and profile codes. */
export function useExportReason(code: string): { reason?: AccountingExportBlockerCode; label?: string } {
  const { t } = useTranslation('finance')
  const { status } = useLazyNamespaceBundleReady(REASON_LABEL_NAMESPACES)
  const reason = FILTERABLE_REASON_CODES.find((candidate) => candidate === code)
  const label = reason && status === 'ready' ? t(`accountingExportReadiness.blockers.${reason}`) : undefined
  return { reason, label }
}
