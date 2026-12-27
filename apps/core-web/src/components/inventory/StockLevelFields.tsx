import { useTranslation } from 'react-i18next'

import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import type { StockLevelDraft, StockLevelError, StockLevelErrors } from './stock-level'

function QuantityField({ id, label, value, error, onChange }: { id: string; label: string; value: string; error: StockLevelError | undefined; onChange: (next: string) => void }) {
  const { t } = useTranslation('inventory')
  return (
    <div className="grid min-w-0 content-start gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        className="max-sm:min-h-11"
        inputMode="decimal"
        value={value}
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

/** AUT-3142: minimum stock and refill quantity of the article at the active site. Both are optional. */
export function StockLevelFields({ idPrefix, draft, errors, onChange }: {
  idPrefix: 'add' | 'edit'
  draft: StockLevelDraft
  errors: StockLevelErrors
  onChange: (field: keyof StockLevelDraft, value: string) => void
}) {
  const { t } = useTranslation('inventory')
  return (
    <div className="grid min-w-0 gap-1">
      <div className="flex items-center gap-2">
        <p className="text-sm font-medium">{t('stockLevel.title')}</p>
        <InfoHint label={t('stockLevel.infoLabel')}>{t('stockLevel.info')}</InfoHint>
      </div>
      <div className="grid min-w-0 grid-cols-2 gap-4">
        <QuantityField id={`${idPrefix}-min-stock`} label={t('stockLevel.minStock')} value={draft.minStock} error={errors.minStock} onChange={(next) => onChange('minStock', next)} />
        <QuantityField id={`${idPrefix}-refill-to`} label={t('stockLevel.refillTo')} value={draft.refillTo} error={errors.refillTo} onChange={(next) => onChange('refillTo', next)} />
      </div>
    </div>
  )
}
