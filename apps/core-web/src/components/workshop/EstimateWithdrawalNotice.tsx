import { useState } from 'react'
import { Ban } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { WorkshopEstimateVersionSummary } from '@/api/workshop-estimates'
import { formatDate, formatDateTime } from '@/lib/format'

const NOTE_CLASS = 'text-xs text-muted-foreground'

/** AUT-4239: what the withdrawal right of a remote order means for the workshop. */
export function EstimateWithdrawalNotice({ version }: { version: WorkshopEstimateVersionSummary }) {
  const { t } = useTranslation('workshop')
  const [now] = useState(() => Date.now())
  const contract = version.distance_contract
  if (!contract) return null

  if (contract.withdrawn_at) {
    return (
      <p
        className="flex items-center gap-2 rounded-md border border-destructive p-2 text-sm font-semibold text-destructive"
        data-testid={`estimate-withdrawal-${version.version}`}
      >
        <Ban className="h-4 w-4 shrink-0" aria-hidden="true" />
        {t('estimateWithdrawal.withdrawnOn', { date: formatDateTime(contract.withdrawn_at) })}
      </p>
    )
  }
  if (version.status !== 'APPROVED') return null
  if (contract.early_start_requested) {
    return <p className={NOTE_CLASS}>{t('estimateWithdrawal.earlyStartRequested')}</p>
  }
  if (Date.parse(contract.withdrawal_ends_at) <= now) return null
  return (
    <p className="text-sm font-medium" data-testid={`estimate-withdrawal-${version.version}`}>
      {t('estimateWithdrawal.startOnlyFrom', { date: formatDate(contract.withdrawal_ends_at) })}
    </p>
  )
}
