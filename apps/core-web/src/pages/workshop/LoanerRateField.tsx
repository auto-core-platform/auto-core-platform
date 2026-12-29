import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type Props = { value: string; error: string | undefined; onChange: (value: string) => void }

/** Daily rate of a loaner vehicle with the server's refusal below the field. */
export function LoanerRateField({ value, error, onChange }: Props) {
  const { t } = useTranslation('workshop')
  return (
    <div className='space-y-2'>
      <Label htmlFor='loaner-edit-rate'>{t('loaner.cost.dailyRate')}</Label>
      <Input
        id='loaner-edit-rate'
        className='h-11'
        inputMode='decimal'
        value={value}
        placeholder={t('loaner.cost.noRate')}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? 'loaner-edit-rate-error' : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {error ? (
        <p id='loaner-edit-rate-error' role='alert' className='text-sm text-destructive'>
          {error}
        </p>
      ) : null}
    </div>
  )
}
