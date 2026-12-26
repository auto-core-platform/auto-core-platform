import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useLeaveYearEnd } from '@/api/hr-leave-year-end'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { InfoHint } from '@/components/ui/info-hint'
import { PageLoader } from '@/components/ui/PageLoader'
import { getErrorMessage } from '@/lib/error-utils'
import { LeaveYearEndCarryover } from './LeaveYearEndCarryover'
import { LeaveYearEndOpenLeave } from './LeaveYearEndOpenLeave'

/** Carry-over of all open leave, expiry hints, reminders and strikes (AUT-3093). */
export function LeaveYearEndDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const access = useAccess()
  // `?action=` can ask for the dialog without the right to see it.
  if (!open || !can(access, 'hr.leave_balance.update')) return null
  return <YearEnd onClose={onClose} />
}

function YearEnd({ onClose }: { onClose: () => void }) {
  const { t } = useTranslation('hr')
  const [chosenYear, setChosenYear] = useState<number | null>(null)
  const { data, error } = useLeaveYearEnd(chosenYear)

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className='max-w-2xl'>
        <DialogHeader>
          <div className='flex items-center gap-1'>
            <DialogTitle>{t('leave.yearEnd.title')}</DialogTitle>
            <InfoHint label={t('leave.yearEnd.lawLabel')}>
              {data?.country === 'DE' ? t('leave.yearEnd.lawDe') : t('leave.yearEnd.lawAt')}
            </InfoHint>
          </div>
          <DialogDescription>{t('leave.yearEnd.description')}</DialogDescription>
        </DialogHeader>
        {error ? (
          <Alert variant='destructive'>
            <AlertDescription>{getErrorMessage(error, t('leave.yearEnd.loadFailed'))}</AlertDescription>
          </Alert>
        ) : null}
        {!data && !error ? <PageLoader /> : null}
        {data ? (
          <div className='space-y-6'>
            <div className='flex gap-2' role='group' aria-label={t('leave.yearEnd.yearAria')}>
              {[data.currentYear - 1, data.currentYear].map((year) => (
                <Button
                  key={year}
                  type='button'
                  variant={year === data.fromYear ? 'default' : 'outline'}
                  aria-pressed={year === data.fromYear}
                  className='min-h-11'
                  data-action-exempt='ui-state'
                  onClick={() => setChosenYear(year)}
                >
                  {year} → {year + 1}
                </Button>
              ))}
            </div>
            <LeaveYearEndCarryover key={data.fromYear} data={data} />
            <LeaveYearEndOpenLeave data={data} />
          </div>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}
