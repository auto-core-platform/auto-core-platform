import { useTranslation } from 'react-i18next'

import { useLeavePreview } from '@/api/hr'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Checkbox } from '@/components/ui/checkbox'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import type { SickInterruptionState } from './useSickInterruption'

/** Shown in the booking dialog when the sick days fall into booked vacation (AUT-3088). */
export function SickInterruptionOffer({ state }: { state: SickInterruptionState }) {
  return state.vacation ? <Offer state={state} vacation={state.vacation} /> : null
}

function Offer({ state, vacation }: { state: SickInterruptionState; vacation: NonNullable<SickInterruptionState['vacation']> }) {
  const { t } = useTranslation('hr')
  // Chargeable days of the sick range that are vacation: what a credit gives back.
  const workdays = useLeavePreview({ employeeId: state.employeeId, ...vacation }, true).data?.workdays
  return (
    <Alert data-testid='sick-interruption'>
      <AlertDescription className='space-y-1'>
        <div className='flex items-center gap-2'>
          <p className='font-medium'>{t('leave.sick.title')}</p>
          <InfoHint label={t('leave.sick.ruleHintLabel')}>{t('leave.sick.ruleHint')}</InfoHint>
        </div>
        <Label htmlFor='sick-credit' className='flex min-h-11 cursor-pointer items-center gap-3'>
          <Checkbox
            id='sick-credit'
            checked={state.credit}
            onCheckedChange={(checked) => state.setCredit(checked === true)}
          />
          {workdays === undefined ? t('leave.sick.credit') : t('leave.sick.creditDays', { count: workdays })}
        </Label>
        {state.credit ? null : <p className='text-muted-foreground'>{t('leave.sick.notCredited')}</p>}
      </AlertDescription>
    </Alert>
  )
}
