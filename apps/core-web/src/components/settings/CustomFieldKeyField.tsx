import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'

type CustomFieldKeyFieldProps = {
  value: string
  onChange: (value: string) => void
  error: string | null
}

/** The technical key: optional, collapsed, and only opened by the user or by its own error. */
export function CustomFieldKeyField({ value, onChange, error }: CustomFieldKeyFieldProps) {
  const { t } = useTranslation('settings')
  const [expanded, setExpanded] = React.useState(false)

  return (
    <details open={expanded || error !== null} onToggle={(e) => setExpanded(e.currentTarget.open)}>
      <summary className="flex min-h-11 cursor-pointer items-center gap-1 text-sm text-muted-foreground">
        {t('customFields.dialog.interfaces')}
      </summary>
      <div className="space-y-1.5 pt-1">
        <Label htmlFor="cf-key">{t('customFields.dialog.key')}</Label>
        <Input
          id="cf-key"
          value={value}
          onChange={(e) => onChange(e.target.value)}
          maxLength={64}
          placeholder={t('customFields.dialog.keyPlaceholder')}
          aria-invalid={error !== null}
          aria-describedby={error !== null ? 'cf-key-error' : undefined}
        />
        {error !== null && (
          <p id="cf-key-error" className="text-sm text-destructive" role="alert">
            {error}
          </p>
        )}
      </div>
    </details>
  )
}
