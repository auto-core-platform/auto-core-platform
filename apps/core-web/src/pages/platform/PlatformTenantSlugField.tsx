import { useTranslation } from 'react-i18next'

import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type SlugFieldProps = {
  id: string
  value: string
  error: string | null
  placeholder?: string
  onValueChange: (slug: string) => void
  onClearError: () => void
}

export function SlugField({ id, value, error, placeholder, onValueChange, onClearError }: SlugFieldProps) {
  const { t } = useTranslation('platform')
  const errorId = `${id}-error`
  return (
    <div className='space-y-2'>
      <Label htmlFor={id}>{t('tenants.form.slug')}</Label>
      <Input
        id={id}
        value={value}
        onChange={(event) => {
          onClearError()
          onValueChange(event.target.value)
        }}
        placeholder={placeholder}
        aria-invalid={error !== null}
        aria-describedby={error ? errorId : undefined}
        required
      />
      {error && (
        <p id={errorId} role='alert' className='text-xs text-destructive'>
          {error}
        </p>
      )}
    </div>
  )
}
