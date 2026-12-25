import * as React from 'react'
import { X } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { useInventory } from '@/api/inventory'
import { useLaborCategories, useLaborOperations } from '@/api/labor'
import { useRevenueGroups } from '@/api/useFinance'
import type { StandardFeeTrigger, StandardFeeTriggerKind } from '@/api/standard-fees'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { useDebouncedValue } from '@/hooks/useDebouncedValue'

const KINDS: readonly StandardFeeTriggerKind[] = ['LABOR_OPERATION', 'LABOR_CATEGORY', 'PART', 'PART_REVENUE_GROUP']
const MAX_RESULTS = 8

type Option = { refId: string; label: string }

/** Choices of one trigger kind; labor operations and parts are searched on the server. */
function useTriggerOptions(kind: StandardFeeTriggerKind, search: string): Option[] {
  const term = useDebouncedValue(search.trim(), 300)
  const operations = useLaborOperations(
    { search: term, categoryId: '', includeInactive: false, page: 1 },
    kind === 'LABOR_OPERATION' && term.length >= 2,
  )
  const categories = useLaborCategories()
  const groups = useRevenueGroups({ enabled: kind === 'PART_REVENUE_GROUP' })
  const parts = useInventory({ search: term, pageSize: MAX_RESULTS }, { enabled: kind === 'PART' && term.length >= 2 })
  const needle = search.trim().toLowerCase()
  const matching = (options: Option[]) => options.filter((option) => option.label.toLowerCase().includes(needle))
  const byKind: Record<StandardFeeTriggerKind, () => Option[]> = {
    LABOR_OPERATION: () => toOptions(operations.data?.data, (row) => `${row.code} ${row.description}`),
    PART: () => toOptions(parts.data?.data, (row) => `${row.sku} ${row.name}`),
    LABOR_CATEGORY: () => matching(toOptions(categories.data?.data, (row) => row.name)),
    PART_REVENUE_GROUP: () => matching(toOptions(groups.data, (row) => row.name)),
  }
  return byKind[kind]()
}

function toOptions<T extends { id: string | number }>(rows: T[] | undefined, label: (row: T) => string): Option[] {
  return (rows ?? []).map((row) => ({ refId: String(row.id), label: label(row) }))
}

/** The things on an order that bring the fee along. */
export function StandardFeeTriggerPicker({
  value,
  onChange,
}: {
  value: StandardFeeTrigger[]
  onChange: (next: StandardFeeTrigger[]) => void
}) {
  const { t } = useTranslation('settings')
  const [kind, setKind] = React.useState<StandardFeeTriggerKind>('LABOR_OPERATION')
  const [search, setSearch] = React.useState('')
  const options = useTriggerOptions(kind, search)
    .filter((option) => !value.some((entry) => entry.kind === kind && entry.refId === option.refId))
    .slice(0, MAX_RESULTS)

  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium">{t('legalEntities.standardFees.triggers')}</legend>
      {value.length > 0 ? (
        <ul className="flex flex-wrap gap-2">
          {value.map((trigger) => (
            <li key={`${trigger.kind}:${trigger.refId}`} className="flex items-center rounded-md border pl-2 text-sm">
              <span>
                {t(`legalEntities.standardFees.kinds.${trigger.kind}`)}: {trigger.label}
              </span>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="h-11 w-11"
                data-action-exempt="ui-state"
                aria-label={t('legalEntities.standardFees.removeTrigger', { name: trigger.label })}
                onClick={() => onChange(value.filter((entry) => entry !== trigger))}
              >
                <X className="h-4 w-4" />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
      <div className="grid gap-2 sm:grid-cols-2">
        <Select value={kind} onValueChange={(next) => setKind(next as StandardFeeTriggerKind)}>
          <SelectTrigger className="min-h-11" aria-label={t('legalEntities.standardFees.triggerKind')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {KINDS.map((item) => (
              <SelectItem key={item} value={item}>
                {t(`legalEntities.standardFees.kinds.${item}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <div>
          <Label htmlFor="standard-fee-trigger-search" className="sr-only">
            {t('legalEntities.standardFees.searchTrigger')}
          </Label>
          <Input
            id="standard-fee-trigger-search"
            className="min-h-11"
            value={search}
            placeholder={t('legalEntities.standardFees.searchTrigger')}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
      </div>
      <ul className="flex flex-wrap gap-2">
        {options.map((option) => (
          <li key={option.refId}>
            <Button
              type="button"
              variant="outline"
              className="min-h-11 whitespace-normal text-left"
              data-action-exempt="ui-state"
              onClick={() => {
                onChange([...value, { kind, ...option }])
                setSearch('')
              }}
            >
              {option.label}
            </Button>
          </li>
        ))}
      </ul>
    </fieldset>
  )
}
