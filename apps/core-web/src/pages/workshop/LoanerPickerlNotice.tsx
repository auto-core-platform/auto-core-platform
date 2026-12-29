import { useTranslation } from 'react-i18next'

import { formatDate } from '@/lib/format/display'
import { formatStickerMonth, loanPickerlWarning, type LoanerPickerl } from './loaner-due-dates'

/** Warning of a booking; it never blocks. `handedOver` drops the hand-over hint of a running loan. */
export function LoanerPickerlNotice({
  pickerl,
  from,
  to,
  handedOver = false,
}: {
  pickerl: LoanerPickerl | null | undefined
  from: string
  to: string
  handedOver?: boolean
}) {
  const { t } = useTranslation('workshop')
  const warning = loanPickerlWarning(pickerl, from, to)
  if (!pickerl || !warning) return null
  const month = formatStickerMonth(pickerl.dueMonth)
  return (
    <p role='status' data-testid='loaner-pickerl-notice' className='text-base font-medium text-destructive md:text-sm'>
      {warning.expiredAtStart ? t('loaner.pickerl.expired', { month }) : t('loaner.pickerl.expiresDuringLoan', { month })}
      {!handedOver && warning.handOver === 'closed' ? ` · ${t('loaner.pickerl.handOverClosed')}` : null}
      {!handedOver && warning.handOver === 'ends'
        ? ` · ${t('loaner.pickerl.handOverUntil', { date: formatDate(pickerl.latestValidUntil) })}`
        : null}
    </p>
  )
}
