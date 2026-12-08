import { useTranslation } from 'react-i18next'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { INVENTORY_UNITS, type InventoryUnit } from '@/lib/inventory-unit'

type InventoryUnitSelectProps = {
  id: string
  value: InventoryUnit
  onChange: (unit: InventoryUnit) => void
}

function isInventoryUnit(value: string): value is InventoryUnit {
  return (INVENTORY_UNITS as readonly string[]).includes(value)
}

export function InventoryUnitSelect({ id, value, onChange }: InventoryUnitSelectProps) {
  const { t } = useTranslation('inventory')
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={id}>{t('unit.label')}</Label>
      <Select
        value={value}
        onValueChange={(next) => {
          if (isInventoryUnit(next)) onChange(next)
        }}
      >
        <SelectTrigger id={id} data-testid="inventory-unit-select">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {INVENTORY_UNITS.map((unit) => (
            <SelectItem key={unit} value={unit}>
              {t(`unit.option.${unit}`)}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
