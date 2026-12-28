import { useCallback, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { VehicleStockFilterId } from '@/api/vehicle-stock-filters'
import { Input } from '@/components/ui/input'
import { useDebouncedSearchDraft } from '@/hooks/useDebouncedSearchDraft'

type FilterFieldsProps = {
  values: ReadonlyArray<{ field: string; value: string }>
  onChange: (id: VehicleStockFilterId, value: string) => void
}

const FIELDS = [
  { id: 'brand', labelKey: 'stockList.filters.make', numeric: false, width: 'w-[150px]' },
  { id: 'price_max', labelKey: 'stockList.filters.priceMax', numeric: true, width: 'w-[150px]' },
  { id: 'standing_days_over', labelKey: 'stockList.filters.standingOver', numeric: true, width: 'w-[160px]' },
] as const

/** The whole number of "15.000", "15.000,00" or "€ 15,000.50": cents are cut off, not appended. */
function wholeNumber(text: string) {
  return text.replace(/\s/g, '').replace(/[.,]\d{0,2}$/, '').replace(/\D/g, '')
}

function FilterField({
  id,
  label,
  numeric,
  width,
  value,
  onChange,
}: {
  id: VehicleStockFilterId
  label: string
  numeric: boolean
  width: string
  value: string
  onChange: FilterFieldsProps['onChange']
}) {
  const commit = useCallback((next: string) => onChange(id, next), [id, onChange])
  const [draft, setDraft] = useDebouncedSearchDraft(value, commit)
  // A number box shows what was typed while it still stands for the committed number; Back and reset replace it.
  const [typed, setTyped] = useState(value)
  const shown = numeric && wholeNumber(typed) === draft ? typed : draft
  return (
    <Input
      aria-label={label}
      placeholder={label}
      inputMode={numeric ? 'numeric' : undefined}
      value={shown}
      onChange={(event) => {
        const text = numeric ? event.target.value.replace(/[^\d.,\s]/g, '') : event.target.value
        setTyped(text)
        setDraft(numeric ? wholeNumber(text) : text)
      }}
      className={`h-11 md:h-8 ${width} max-sm:w-full`}
    />
  )
}

/** Make, highest price and minimum standing days of the stock list, next to the status filter. */
export function VehicleStockFilterFields({ values, onChange }: FilterFieldsProps) {
  const { t } = useTranslation('vehicleStock')
  return FIELDS.map(({ id, labelKey, numeric, width }) => (
    <FilterField
      key={id}
      id={id}
      label={t(labelKey)}
      numeric={numeric}
      width={width}
      value={values.find((filter) => filter.field === id)?.value ?? ''}
      onChange={onChange}
    />
  ))
}
