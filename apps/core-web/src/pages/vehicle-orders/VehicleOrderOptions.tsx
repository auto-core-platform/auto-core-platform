import { Plus, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Input } from '@/components/ui/input'
import { NumberField } from '@/components/vehicle-stock/NumberField'
import { isMissingOptionText, type VehicleOrderOptionForm } from './vehicle-order-form'

/** The API takes at most this many options per order. */
const MAX_OPTIONS = 200

export function VehicleOrderOptions({
  options,
  onChange,
  disabled,
}: {
  options: VehicleOrderOptionForm[]
  onChange: (options: VehicleOrderOptionForm[]) => void
  disabled: boolean
}) {
  const { t } = useTranslation('vehicleStock')
  const set = (key: string, patch: Partial<VehicleOrderOptionForm>) =>
    onChange(options.map((option) => (option.key === key ? { ...option, ...patch } : option)))
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t('orders.options.title')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {options.length === 0 ? <p className="text-sm text-muted-foreground">{t('orders.options.empty')}</p> : null}
        {options.map((option, index) => {
          const number = index + 1
          return (
            <div key={option.key} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_2.75rem] gap-2 sm:grid-cols-[8rem_minmax(0,1fr)_9rem_2.5rem]">
              <Input
                className="max-sm:order-2 max-sm:min-h-11"
                aria-label={t('orders.options.code', { number })}
                placeholder={t('orders.options.codeShort')}
                maxLength={50}
                disabled={disabled}
                value={option.code}
                onChange={(event) => set(option.key, { code: event.target.value })}
              />
              <Input
                className="max-sm:order-first max-sm:col-span-2 max-sm:min-h-11"
                aria-label={t('orders.options.text', { number })}
                placeholder={`${t('orders.options.textShort')} *`}
                aria-required
                aria-invalid={isMissingOptionText(option) || undefined}
                maxLength={200}
                disabled={disabled}
                value={option.text}
                onChange={(event) => set(option.key, { text: event.target.value })}
              />
              <div className="min-w-0 max-sm:order-3">
                <NumberField
                  kind="amount"
                  className="max-sm:min-h-11"
                  aria-label={t('orders.options.price', { number })}
                  placeholder={t('orders.options.priceShort')}
                  disabled={disabled}
                  value={option.listPrice}
                  onValueChange={(listPrice) => set(option.key, { listPrice })}
                />
              </div>
              {disabled ? null : (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="max-sm:order-1 max-sm:h-11 max-sm:w-11"
                  data-action-exempt="ui-state"
                  aria-label={t('orders.options.remove', { number })}
                  onClick={() => onChange(options.filter((entry) => entry.key !== option.key))}
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </Button>
              )}
            </div>
          )
        })}
        {disabled || options.length >= MAX_OPTIONS ? null : (
          <Button
            type="button"
            variant="outline"
            className="max-sm:min-h-11"
            data-action-exempt="ui-state"
            onClick={() => onChange([...options, { key: crypto.randomUUID(), code: '', text: '', listPrice: '' }])}
          >
            <Plus className="mr-2 h-4 w-4" aria-hidden="true" />
            {t('orders.options.add')}
          </Button>
        )}
      </CardContent>
    </Card>
  )
}
