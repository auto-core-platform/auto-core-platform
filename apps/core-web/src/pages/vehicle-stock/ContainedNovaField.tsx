import { useTranslation } from 'react-i18next'
import { CapabilityGate } from '@/components/CapabilityGate'
import { NumberField } from '@/components/vehicle-stock/NumberField'

/** AUT-4568 "enthaltene NoVA": optional, Austrian companies only; changes neither price nor margin VAT. */
export function ContainedNovaField({
  value,
  disabled,
  onChange,
}: {
  value: string
  disabled: boolean
  onChange: (value: string) => void
}) {
  const { t } = useTranslation('vehicleStock')
  return (
    <CapabilityGate capability="nova">
      <label className="space-y-1 text-sm">
        <span className="text-muted-foreground">{t('purchase.containedNova')}</span>
        <NumberField kind="amount" className="max-sm:min-h-11" disabled={disabled} value={value} onValueChange={onChange} />
      </label>
    </CapabilityGate>
  )
}
