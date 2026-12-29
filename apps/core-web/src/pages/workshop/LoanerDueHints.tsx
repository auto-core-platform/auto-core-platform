import { useTranslation } from 'react-i18next'

import { Badge } from '@/components/ui/badge'
import { formatDate } from '@/lib/format/display'
import { formatStickerMonth, insuranceState, loanerDay, pickerlState, type LoanerPickerl } from './loaner-due-dates'

/** Due Pickerl and insurance of one loaner vehicle; nothing while both are fine. */
export function LoanerDueHints({
  pickerl,
  insuranceValidUntil,
}: {
  pickerl: LoanerPickerl | null | undefined
  insuranceValidUntil: string | null | undefined
}) {
  const { t } = useTranslation('workshop')
  const today = loanerDay(new Date())
  const sticker = pickerlState(pickerl, today)
  const insurance = insuranceState(insuranceValidUntil, today)
  if (!sticker && !insurance) return null
  return (
    <span className='flex flex-wrap gap-1'>
      {sticker && pickerl ? (
        <Badge variant={sticker === 'due' ? 'outline' : 'destructive'}>
          {t(sticker === 'due' ? 'loaner.pickerl.due' : 'loaner.pickerl.expired', { month: formatStickerMonth(pickerl.dueMonth) })}
        </Badge>
      ) : null}
      {insurance && insuranceValidUntil ? (
        <Badge variant={insurance === 'soon' ? 'outline' : 'destructive'}>
          {t(insurance === 'soon' ? 'loaner.insurance.until' : 'loaner.insurance.expired', { date: formatDate(insuranceValidUntil) })}
        </Badge>
      ) : null}
    </span>
  )
}
