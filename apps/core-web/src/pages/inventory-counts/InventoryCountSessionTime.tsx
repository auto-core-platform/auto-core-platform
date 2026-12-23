import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'

/** Converts a `datetime-local` input value to an ISO 8601 string, or undefined when empty/invalid. */
export function parseSessionCountedAt(value: string): string | undefined {
  if (value.trim() === '') return undefined
  const parsed = new Date(value)
  return Number.isNaN(parsed.getTime()) ? undefined : parsed.toISOString()
}

/** True when a non-empty `datetime-local` input lies before `openedAt` or in the future. */
export function isSessionCountedAtOutOfRange(
  value: string,
  openedAt: string | null | undefined,
  now: Date = new Date(),
): boolean {
  if (value.trim() === '') return false
  const parsed = new Date(value)
  if (Number.isNaN(parsed.getTime())) return true
  if (parsed.getTime() > now.getTime()) return true
  if (openedAt && parsed.getTime() < new Date(openedAt).getTime()) return true
  return false
}

export function InventoryCountSessionTime({
  value,
  onChange,
  openedAt,
}: {
  value: string
  onChange: (next: string) => void
  openedAt: string | null | undefined
}) {
  const { t } = useTranslation('inventory')
  const inputId = useId()
  const invalid = isSessionCountedAtOutOfRange(value, openedAt)
  return (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-muted/30 p-3">
      <div className="flex items-center gap-1.5">
        <label htmlFor={inputId} className="text-sm font-medium">
          {t('inventoryCounts.detail.countedAtLabel')}
        </label>
        <InfoHint label={t('inventoryCounts.detail.countedAtHintLabel')}>
          {t('inventoryCounts.detail.countedAtHint')}
        </InfoHint>
      </div>
      <div className="flex flex-wrap items-center gap-2 sm:ml-auto">
        <Input
          id={inputId}
          type="datetime-local"
          className="min-h-11 w-full sm:w-56"
          value={value}
          onChange={(event) => onChange(event.target.value)}
          data-testid="inventory-count-counted-at"
          aria-invalid={invalid || undefined}
        />
        {value ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="min-h-11"
            onClick={() => onChange('')}
            data-action-exempt="ui-state"
            data-testid="inventory-count-counted-at-reset"
          >
            {t('inventoryCounts.detail.countedAtReset')}
          </Button>
        ) : null}
      </div>
      {invalid ? (
        <p className="w-full text-sm text-destructive" role="alert" data-testid="inventory-count-counted-at-error">
          {t('inventoryCounts.detail.countedAtInvalid')}
        </p>
      ) : null}
    </div>
  )
}
