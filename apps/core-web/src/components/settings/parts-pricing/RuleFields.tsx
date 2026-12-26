import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, Trash2 } from 'lucide-react'

import type { NamedCode } from '@/api/parts-pricing'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import type { RuleForm } from './rule-form'

export type RuleChoices = {
  brands: { id: number; name: string }[]
  partGroups: NamedCode[]
  priceLists: NamedCode[]
}

function Field({ label, children }: { label: string; children: (id: string) => React.ReactNode }) {
  const id = useId()
  return (
    <div className="space-y-1">
      <Label htmlFor={id}>{label}</Label>
      {children(id)}
    </div>
  )
}

function SelectField({
  label,
  value,
  options,
  emptyLabel,
  onChange,
}: {
  label: string
  value: string
  options: [string, string][]
  emptyLabel?: string
  onChange: (value: string) => void
}) {
  return (
    <Field label={label}>
      {(id) => (
        <select id={id} className={`${mobileNativeSelectClass} w-full min-h-11 sm:min-h-9`} value={value} onChange={(event) => onChange(event.target.value)}>
          {emptyLabel ? <option value="">{emptyLabel}</option> : null}
          {options.map(([optionValue, text]) => (
            <option key={optionValue} value={optionValue}>
              {text}
            </option>
          ))}
        </select>
      )}
    </Field>
  )
}

function TextField({
  label,
  value,
  onChange,
}: {
  label: string
  value: string
  onChange: (value: string) => void
}) {
  return (
    <Field label={label}>
      {(id) => (
        <Input id={id} value={value} className="h-11 sm:h-9" onChange={(event) => onChange(event.target.value)} />
      )}
    </Field>
  )
}

function ValidityField({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  return <Field label={label}>{(id) => <DateField id={id} value={value} onChange={onChange} />}</Field>
}

/** One rule of a price group: its conditions and how it calculates. */
export function RuleFields({
  rule,
  position,
  choices,
  onChange,
  onMove,
  onRemove,
}: {
  rule: RuleForm
  position: number
  choices: RuleChoices
  onChange: (patch: Partial<RuleForm>) => void
  onMove: (step: -1 | 1) => void
  onRemove: () => void
}) {
  const { t } = useTranslation('settings')
  const codes = (rows: NamedCode[]): [string, string][] => rows.map((row) => [row.id, `${row.code} · ${row.name}`])
  const icons = [
    { key: 'up', label: t('partsPricing.rule.up', { position }), icon: ArrowUp, run: () => onMove(-1) },
    { key: 'down', label: t('partsPricing.rule.down', { position }), icon: ArrowDown, run: () => onMove(1) },
    { key: 'remove', label: t('partsPricing.rule.remove', { position }), icon: Trash2, run: onRemove },
  ]
  return (
    <fieldset className="space-y-3 rounded-md border p-3" data-testid="parts-price-rule">
      <legend className="px-1 text-sm font-medium">{t('partsPricing.rule.title', { position })}</legend>
      <div className="flex justify-end gap-1">
        {icons.map(({ key, label, icon: Icon, run }) => (
          <Button key={key} type="button" variant="ghost" size="icon" className="h-11 w-11" aria-label={label} onClick={run}>
            <Icon className="h-4 w-4" aria-hidden />
          </Button>
        ))}
      </div>
      <div className="grid gap-3 sm:grid-cols-3">
        <TextField label={t('partsPricing.rule.name')} value={rule.name} onChange={(name) => onChange({ name })} />
        <SelectField
          label={t('partsPricing.rule.brand')}
          value={rule.brandId}
          emptyLabel={t('partsPricing.rule.any')}
          options={choices.brands.map((brand) => [String(brand.id), brand.name])}
          onChange={(brandId) => onChange({ brandId })}
        />
        <SelectField
          label={t('partsPricing.rule.partGroup')}
          value={rule.partsGroupId}
          emptyLabel={t('partsPricing.rule.any')}
          options={codes(choices.partGroups)}
          onChange={(partsGroupId) => onChange({ partsGroupId })}
        />
        <SelectField
          label={t('partsPricing.rule.basis')}
          value={rule.basis}
          options={[
            ['SALES_PRICE', t('partsPricing.rule.basisSales')],
            ['COST', t('partsPricing.rule.basisCost')],
            ['PRICE_LIST', t('partsPricing.rule.basisList')],
          ]}
          onChange={(basis) => onChange({ basis: basis as RuleForm['basis'] })}
        />
        {rule.basis === 'PRICE_LIST' ? (
          <SelectField
            label={t('partsPricing.rule.priceList')}
            value={rule.priceListId}
            emptyLabel={t('partsPricing.rule.choose')}
            options={codes(choices.priceLists)}
            onChange={(priceListId) => onChange({ priceListId })}
          />
        ) : null}
        <TextField label={t('partsPricing.rule.markup')} value={rule.markup} onChange={(markup) => onChange({ markup })} />
        <TextField label={t('partsPricing.rule.discount')} value={rule.discount} onChange={(discount) => onChange({ discount })} />
        <SelectField
          label={t('partsPricing.rule.range')}
          value={rule.rangeBasis}
          emptyLabel={t('partsPricing.rule.noRange')}
          options={[
            ['SALES_PRICE', t('partsPricing.rule.basisSales')],
            ['COST', t('partsPricing.rule.basisCost')],
          ]}
          onChange={(rangeBasis) => onChange({ rangeBasis: rangeBasis as RuleForm['rangeBasis'] })}
        />
        {rule.rangeBasis ? (
          <>
            <TextField label={t('partsPricing.rule.rangeMin')} value={rule.rangeMin} onChange={(rangeMin) => onChange({ rangeMin })} />
            <TextField label={t('partsPricing.rule.rangeMax')} value={rule.rangeMax} onChange={(rangeMax) => onChange({ rangeMax })} />
          </>
        ) : null}
        <ValidityField label={t('partsPricing.rule.validFrom')} value={rule.validFrom} onChange={(validFrom) => onChange({ validFrom })} />
        <ValidityField label={t('partsPricing.rule.validTo')} value={rule.validTo} onChange={(validTo) => onChange({ validTo })} />
      </div>
    </fieldset>
  )
}
