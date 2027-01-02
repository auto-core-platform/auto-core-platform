import { useTranslation } from 'react-i18next'
import { formatDate } from '@/lib/format'

/** AUT-4239: why the free slots of an order begin later than asked. Nothing without a date. */
export function WithdrawalStartNote({ date }: { date: string | undefined }) {
  const { t } = useTranslation('workshop')
  if (!date) return null
  return <p className="text-sm text-muted-foreground">{t('estimateWithdrawal.startOnlyFrom', { date: formatDate(date) })}</p>
}
