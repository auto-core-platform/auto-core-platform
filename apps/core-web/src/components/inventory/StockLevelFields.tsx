import { useTranslation } from 'react-i18next'

import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import type { StockLevelDraft, StockLevelError, StockLevelErrors } from './stock-level'

function QuantityField({ id, label, value, error, required, onChange }: {
  id: string
  label: string
  value: string
  error: StockLevelError | undefined
  required?: boolean
  onChange: (next: string) => void
}) {
  const { t } = useTranslation('inventory')
  return (
    <div className="grid min-w-0 content-start gap-2">
      <Label htmlFor={id} className={required ? REQUIRED_LABEL_CLASS : undefined}>{label}</Label>
      <Input
        id={id}
        className="max-sm:min-h-11"
        inputMode="decimal"
        value={value}
        aria-required={required || undefined}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
          {t(`stockLevel.errors.${error}`)}
        </p>
      ) : null}
    </div>
  )
}

/** AUT-3142: minimum stock and refill quantity, by default of one article at the active site and both optional. */
export function StockLevelFields({ idPrefix, info, minRequired, draft, errors, onChange }: {
  idPrefix: 'add' | 'edit' | 'bulk'
  /** Replaces the default hint, which speaks of the active site. */
  info?: string
  minRequired?: boolean
  draft: StockLevelDraft
  errors: StockLevelErrors
  onChange: (field: keyof StockLevelDraft, value: string) => void
}) {
  const { t } = useTranslation('inventory')
  return (
    <div className="grid min-w-0 gap-1">
      <div className="flex items-center gap-2">
        <p className="text-sm font-medium">{t('stockLevel.title')}</p>
        <InfoHint label={t('stockLevel.infoLabel')}>{info ?? t('stockLevel.info')}</InfoHint>
      </div>
      <div className="grid min-w-0 grid-cols-2 gap-4">
        <QuantityField id={`${idPrefix}-min-stock`} label={t('stockLevel.minStock')} value={draft.minStock} error={errors.minStock} required={minRequired} onChange={(next) => onChange('minStock', next)} />
        <QuantityField id={`${idPrefix}-refill-to`} label={t('stockLevel.refillTo')} value={draft.refillTo} error={errors.refillTo} onChange={(next) => onChange('refillTo', next)} />
      </div>
    </div>
  )
}
