import { useTranslation } from 'react-i18next'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import type { VehicleKind } from '@/api/vehicles'

const KINDS: VehicleKind[] = ['customer', 'stock', 'all', 'decommissioned']

interface VehicleKindFilterProps {
  value: VehicleKind
  onChange: (kind: VehicleKind) => void
}

export function VehicleKindFilter({ value, onChange }: VehicleKindFilterProps) {
  const { t } = useTranslation('vehicles')
  const labels: Record<VehicleKind, string> = {
    customer: t('list.kind.customer'),
    stock: t('list.kind.stock'),
    all: t('list.kind.all'),
    decommissioned: t('list.kind.decommissioned'),
  }
  return (
    <ToggleGroup
      type="single"
      value={value}
      aria-label={t('list.kind.label')}
      onValueChange={(next) => {
        if (KINDS.includes(next as VehicleKind)) onChange(next as VehicleKind)
      }}
      className="max-w-full flex-wrap rounded-md border border-border bg-card p-0.5"
    >
      {KINDS.map((kind) => (
        <ToggleGroupItem
          key={kind}
          value={kind}
          className="max-sm:min-h-11 rounded-sm px-3 py-1.5 text-sm data-[state=on]:bg-foreground data-[state=on]:text-background"
        >
          {labels[kind]}
        </ToggleGroupItem>
      ))}
    </ToggleGroup>
  )
}
