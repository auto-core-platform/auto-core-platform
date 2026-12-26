import { useTranslation } from 'react-i18next'

import type { CashRegisterRecord } from '@/api/cash-registers'
import { formatDateTime } from '@/lib/format'

type Duties = NonNullable<CashRegisterRecord['duties']>

/** '2026-05' as '05.2026'. */
const monthLabel = (month: string) => month.split('-').reverse().join('.')

function useWarnings(duties: Duties): string[] {
  const { t } = useTranslation('settings')
  const { annualReceipt, missingMonths, receiptFailure, receiptFailedAt, exportFailure, exportFailedAt } = duties
  const warnings: string[] = []
  if (annualReceipt?.overdue) {
    warnings.push(t(`cashRegisters.duties.annual.${annualReceipt.check}`, { year: annualReceipt.year }))
  }
  if (missingMonths.length) {
    warnings.push(t('cashRegisters.duties.missingMonths', { months: missingMonths.map(monthLabel).join(', ') }))
  }
  if (receiptFailure) {
    warnings.push(
      t('cashRegisters.duties.receiptFailed', {
        reason: t(`cashRegisters.duties.reason.${receiptFailure}`),
        date: formatDateTime(receiptFailedAt!),
      }),
    )
  }
  if (exportFailure) {
    warnings.push(
      t('cashRegisters.duties.exportFailed', {
        reason: t(`cashRegisters.duties.reason.${exportFailure}`),
        date: formatDateTime(exportFailedAt!),
      }),
    )
  }
  return warnings
}

/** What a register in use still owes: annual and monthly receipt, monthly archive (AUT-4500). */
export function RegisterDutyWarnings({ duties }: { duties: Duties }) {
  const warnings = useWarnings(duties)
  if (!warnings.length) return null
  return (
    <ul role="alert" className="space-y-1 text-sm text-destructive">
      {warnings.map((warning) => (
        <li key={warning}>{warning}</li>
      ))}
    </ul>
  )
}
