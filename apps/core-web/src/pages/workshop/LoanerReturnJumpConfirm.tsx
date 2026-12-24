import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { formatNumber } from '@/lib/format'
import type { useLoanerReturnJump } from './use-loaner-return-jump'

/** "91.000 km in 1 day, is that right?" with the confirming checkbox. */
export function LoanerReturnJumpConfirm({ state }: { state: ReturnType<typeof useLoanerReturnJump> }) {
  const { t } = useTranslation('workshop')
  if (!state.needed) return null
  const question = state.jump
    ? t('loaner.returnJump', { km: formatNumber(state.jump.km), count: state.jump.days })
    : state.serverMessage
  return (
    <div className='space-y-1'>
      <Alert role='status'>
        <AlertDescription className='flex items-center gap-3'>
          <Checkbox
            id='return-odometer-jump'
            checked={state.confirmed}
            aria-required
            aria-invalid={state.error}
            aria-describedby={state.error ? 'return-odometer-jump-error' : undefined}
            onCheckedChange={(checked) => state.setConfirmed(checked === true)}
          />
          <Label htmlFor='return-odometer-jump' className='flex min-h-11 items-center text-sm'>
            {question}
          </Label>
        </AlertDescription>
      </Alert>
      {state.error ? (
        <p id='return-odometer-jump-error' role='alert' className='text-sm text-destructive'>
          {t('loaner.returnJumpUnconfirmed')}
        </p>
      ) : null}
    </div>
  )
}
