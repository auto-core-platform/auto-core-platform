import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Checkbox } from '@/components/ui/checkbox'
import { Label } from '@/components/ui/label'
import { formatDateTime } from '@/lib/format/display'
import type { LoanerEarlyHandover } from './use-loaner-early-handover'

/** Confirmation that a hand-over before the planned start moves the start to now. */
export function LoanerEarlyHandoverConfirm({ earlyHandover, error }: { earlyHandover: LoanerEarlyHandover; error: boolean }) {
  const { t } = useTranslation('workshop')
  if (!earlyHandover.early) return null
  return (
    <Alert role='status' data-testid='handover-early-confirm'>
      <AlertDescription className='space-y-1'>
        <div className='flex items-center gap-3'>
          <Checkbox
            id='handover-early'
            checked={earlyHandover.confirmed}
            aria-describedby={error ? 'handover-early-error' : undefined}
            onCheckedChange={(checked) => earlyHandover.setConfirmed(checked === true)}
          />
          <Label htmlFor='handover-early' className='min-h-11 flex items-center text-sm'>
            {t('loaner.earlyHandoverConfirm', { date: formatDateTime(earlyHandover.plannedFrom) })}
          </Label>
        </div>
        {error ? (
          <p id='handover-early-error' role='alert' className='text-sm text-destructive'>
            {t('loaner.fieldError.earlyHandoverUnconfirmed')}
          </p>
        ) : null}
      </AlertDescription>
    </Alert>
  )
}
