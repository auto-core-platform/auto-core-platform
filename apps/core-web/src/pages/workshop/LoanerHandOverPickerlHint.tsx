import { useTranslation } from 'react-i18next'

import { formatDate } from '@/lib/format/display'
import { formatStickerMonth } from './loaner-due-dates'
import type { useLoanerHandOverPickerl } from './use-loaner-handover-pickerl'

export function LoanerHandOverPickerlHint({ sticker }: { sticker: ReturnType<typeof useLoanerHandOverPickerl> }) {
  const { t } = useTranslation('workshop')
  const { pickerl, state } = sticker
  if (!pickerl || (state !== 'expired' && state !== 'blocked')) return null
  const until = t('loaner.pickerl.handOverUntil', { date: formatDate(pickerl.latestValidUntil) })
  return (
    <p role='alert' data-testid='loaner-handover-pickerl' className='text-base font-medium text-destructive md:text-sm'>
      {t('loaner.pickerl.expired', { month: formatStickerMonth(pickerl.dueMonth) })} · {until}
    </p>
  )
}
