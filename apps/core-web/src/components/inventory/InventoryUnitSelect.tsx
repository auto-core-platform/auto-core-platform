import { useTranslation } from 'react-i18next'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { INVENTORY_UNITS } from '@/lib/inventory-unit'

type InventoryUnitSelectProps = {
  id: string
  /** A stored unit outside the fixed list (legacy or imported) is shown as-is and stays selectable. */
  value: string
  onChange: (unit: string) => void
}

export function InventoryUnitSelect({ id, value, onChange }: InventoryUnitSelectProps) {
  const { t } = useTranslation('inventory')
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={id}>{t('unit.label')}</Label>
      <Select
        value={value}
        onValueChange={onChange}
      >
        <SelectTrigger id={id} data-testid="inventory-unit-select">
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
    </div>
  )
}
