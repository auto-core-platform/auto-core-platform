import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useRevenueGroups } from '@/api/useFinance'
import { selectableRevenueGroups } from '@/components/settings/selectable-revenue-groups'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

const NONE = 'none'

/**
 * Revenue group of an item. `undefined` = untouched: a new item then takes the tenant's default group,
 * `null` = explicitly no group.
 */
export function useRevenueGroupChoice(enabled: boolean, initial?: number | null) {
  const groups = useRevenueGroups({ enabled })
  const [chosen, setChosen] = React.useState<number | null | undefined>(initial)
  const defaultId = groups.data?.find((group) => group.is_default)?.id
  return {
    groups,
    value: chosen === undefined ? (defaultId ?? null) : chosen,
    setChosen,
    reset: setChosen,
  }
}

type RevenueGroupSelectProps = {
  id: string
  value: number | null
  onChange: (groupId: number | null) => void
  groups: ReturnType<typeof useRevenueGroups>
}

export function RevenueGroupSelect({ id, value, onChange, groups }: RevenueGroupSelectProps) {
  const { t } = useTranslation('inventory')
  const list = selectableRevenueGroups(groups.data ?? [], value)
  return (
    <div className="grid min-w-0 gap-2">
      <Label htmlFor={id}>{t('revenueGroup.label')}</Label>
      <Select
        value={value === null ? NONE : String(value)}
        onValueChange={(next) => onChange(next === NONE ? null : Number(next))}
        disabled={groups.isLoading}
      >
        <SelectTrigger id={id} data-testid="inventory-revenue-group-select">
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={NONE}>{t('revenueGroup.none')}</SelectItem>
          {list.map((group) => (
            <SelectItem key={group.id} value={String(group.id)}>
              {t('revenueGroup.option', { name: group.name, rate: group.tax_rate })}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {groups.isError ? (
        <p role="status" className="text-sm text-destructive">
          {t('revenueGroup.loadFailed')}
        </p>
      ) : null}
    </div>
  )
}
