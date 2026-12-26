import { useTranslation } from 'react-i18next'

import type { LoanerBooking } from '@/api/loaner-vehicles'
import { Button } from '@/components/ui/button'
import { DialogClose, DialogFooter } from '@/components/ui/dialog'
import { formatCurrency } from '@/lib/format'

export type LoanerFeeCorrection = NonNullable<LoanerBooking['feeCorrection']>

/** A billed or typed amount stays: what it would be now, and the difference (AUT-4628). */
export function LoanerFeeCorrectionNotice({ fee }: { fee: LoanerFeeCorrection }) {
  const { t } = useTranslation('workshop')
  return (
    <div className='space-y-4'>
      <div className='space-y-1 rounded-md border border-border p-3 text-sm' role='status' data-testid='loaner-fee-difference'>
        <p className='font-medium'>{t(fee.outcome === 'BILLED' ? 'loaner.correction.fee.billed' : 'loaner.correction.fee.manual')}</p>
        <p className='tabular-nums'>
          {t('loaner.correction.fee.line', {
            oldDays: fee.oldDays,
            oldAmount: formatCurrency(fee.oldCents / 100),
            newDays: fee.newDays,
            newAmount: formatCurrency(fee.newCents / 100),
          })}
        </p>
        <p className='font-medium tabular-nums'>
          {t('loaner.correction.fee.difference', { amount: formatCurrency((fee.newCents - fee.oldCents) / 100) })}
        </p>
      </div>
      <DialogFooter>
        <DialogClose asChild>
          <Button type='button' className='h-11'>
            {t('loaner.correction.fee.close')}
          </Button>
        </DialogClose>
      </DialogFooter>
    </div>
  )
}
