import { useTranslation } from 'react-i18next'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { INVENTORY_UNITS } from '@/lib/inventory-unit'

type InventoryUnitSelectProps = {
  id: string
  /** A stored unit outside the fixed list (legacy or imported) is shown as-is and stays selectable. */
  value: string
  onChange: (unit: string) => void
  /** Locked after the first booking (AUT-2554): the field is disabled and the reason shows below it. */
  locked?: boolean
}

export function InventoryUnitSelect({ id, value, onChange, locked = false }: InventoryUnitSelectProps) {
  const { t } = useTranslation('inventory')
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={id}>{t('unit.label')}</Label>
      <Select
        value={value}
        onValueChange={onChange}
        disabled={locked}
      >
        <SelectTrigger
          id={id}
          data-testid="inventory-unit-select"
          aria-describedby={locked ? `${id}-locked` : undefined}
        >
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {(INVENTORY_UNITS as readonly string[]).includes(value) ? null : (
            <SelectItem value={value}>{value}</SelectItem>
          )}
          {INVENTORY_UNITS.map((unit) => (
            <SelectItem key={unit} value={unit}>
              {t(`unit.option.${unit}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <DisabledReason id={`${id}-locked`} reason={locked ? t('unit.locked') : null} />
    </div>
  )
}
