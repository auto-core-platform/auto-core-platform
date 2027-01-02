import { useTranslation } from 'react-i18next'

import type { RepairOrderDraft, RepairOrderPriceMode } from '@/api/workshop-repair-order'
import { DateField } from '@/components/ui/date-field'
import { Label } from '@/components/ui/label'
import { MoneyInput } from '@/components/ui/money-input'
import { formatCurrency } from '@/lib/format'
import type { RepairOrderForm, RepairOrderLocale } from './repair-order-form'

type Change = (change: Partial<RepairOrderForm>) => void

function Choice({
  name,
  checked,
  disabled = false,
  onSelect,
  children,
}: {
  name: string
  checked: boolean
  disabled?: boolean
  onSelect: () => void
  children: React.ReactNode
}) {
  return (
    <label className="flex min-h-11 items-center gap-3 text-sm has-[:disabled]:text-muted-foreground">
      <input type="radio" name={name} className="size-5 shrink-0" checked={checked} disabled={disabled} onChange={onSelect} />
      <span>{children}</span>
    </label>
  )
}

function PriceChoice({ draft, form, set }: { draft: RepairOrderDraft; form: RepairOrderForm; set: Change }) {
  const { t } = useTranslation('workshop')
  const total = draft.linesTotalGrossCents
  const choose = (priceMode: RepairOrderPriceMode) => () => set({ priceMode })
  const props = (mode: RepairOrderPriceMode) => ({ name: 'repair-order-price', checked: form.priceMode === mode, onSelect: choose(mode) })
  return (
    <fieldset aria-required="true">
      <legend className="text-sm font-medium">{t('repairOrder.price.title')} *</legend>
      <Choice {...props('LINES')} disabled={total === null}>
        {total === null ? t('repairOrder.price.noLines') : t('repairOrder.price.lines', { amount: formatCurrency(total / 100) })}
      </Choice>
      <Choice {...props('UPPER_LIMIT')}>{t('repairOrder.price.upperLimit')}</Choice>
      {form.priceMode === 'UPPER_LIMIT' ? (
        <div className="mb-2 ml-8 space-y-1">
          <Label htmlFor="repair-order-limit">{t('repairOrder.price.limit')} *</Label>
          <MoneyInput
            id="repair-order-limit"
            className="min-h-11"
            aria-required="true"
            value={form.limit}
            onValueChange={(limit) => set({ limit })}
          />
        </div>
      ) : null}
      <Choice {...props('BY_EFFORT')}>{t('repairOrder.price.byEffort')}</Choice>
    </fieldset>
  )
}

function Terms({ terms, locale }: { terms: RepairOrderDraft['terms']; locale: RepairOrderLocale }) {
  const { t } = useTranslation('workshop')
  const text = terms?.[locale].trim()
  if (!terms || !text) return null
  return (
    <section className="space-y-1">
      <h3 className="text-sm font-medium">{t('repairOrder.terms', { version: terms.version })}</h3>
      <div
        className="max-h-48 overflow-y-auto whitespace-pre-wrap break-words rounded-md border p-3 text-sm"
        data-testid="repair-order-terms"
        lang={locale}
      >
        {text}
      </div>
    </section>
  )
}

/** Price information, wished date, document language and the terms in that language. */
export function RepairOrderFields({ draft, form, set }: { draft: RepairOrderDraft; form: RepairOrderForm; set: Change }) {
  const { t } = useTranslation('workshop')
  return (
    <>
      <PriceChoice draft={draft} form={form} set={set} />
      <div className="space-y-1">
        <Label htmlFor="repair-order-wished-date">{t('repairOrder.wishedDate')}</Label>
        <DateField id="repair-order-wished-date" value={form.wishedDate} onChange={(wishedDate) => set({ wishedDate })} />
      </div>
      <fieldset>
        <legend className="text-sm font-medium">{t('repairOrder.language')}</legend>
        <div className="flex flex-wrap gap-x-6">
          {(['de', 'en'] as const).map((locale) => (
            <Choice key={locale} name="repair-order-locale" checked={form.locale === locale} onSelect={() => set({ locale })}>
              {t(`repairOrder.languages.${locale}`)}
            </Choice>
          ))}
        </div>
      </fieldset>
      <Terms terms={draft.terms} locale={form.locale} />
    </>
  )
}
