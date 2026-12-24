import * as React from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Input } from '@/components/ui/input'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

type DashboardWidgetNameFieldProps = {
  value: string
  invalid: boolean
  inputRef: React.Ref<HTMLInputElement>
  onChange: (value: string) => void
}

const NAME_ERROR_ID = 'dashboard-widget-name-error'

/** Name input with its required-field error at the field (red border, text below, `aria-invalid`). */
export function DashboardWidgetNameField({ value, invalid, inputRef, onChange }: DashboardWidgetNameFieldProps) {
  const { t } = useTranslation('common')
  return (
    <div className="space-y-2">
      <label htmlFor="dashboard-widget-name" className="text-sm font-medium">{t('dashboard.widgetName')}</label>
      <Input
        id="dashboard-widget-name"
        ref={inputRef}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={t('dashboard.widgetNamePlaceholder')}
        aria-invalid={invalid || undefined}
        aria-describedby={invalid ? NAME_ERROR_ID : undefined}
        className="aria-invalid:border-destructive aria-invalid:focus-visible:ring-destructive"
      />
      {invalid ? (
        <p id={NAME_ERROR_ID} role="alert" className="text-sm text-destructive">
          {t('dashboard.widgetNameRequired')}
        </p>
      ) : null}
    </div>
  )
}

/** Notice (not a blocker) that an identical widget is already on the dashboard, with a link to it. */
export function DuplicateWidgetHint({ visible, onFollow }: { visible: boolean, onFollow?: () => void }) {
  const { t } = useTranslation('common')
  if (!visible) return null
  return (
    <p role="status" className="text-sm text-muted-foreground">
      {t('dashboard.widgetDuplicateHint')}{' '}
      <Link to={APP_ROUTE_PATHS.dashboard} onClick={onFollow} className="inline-flex min-h-11 items-center font-medium text-foreground underline underline-offset-2">
        {t('dashboard.widgetDuplicateLink')}
      </Link>
    </p>
  )
}
