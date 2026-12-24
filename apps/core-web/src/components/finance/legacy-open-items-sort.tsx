import { ArrowDown, ArrowUp, ArrowUpDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TableHead } from '@/components/ui/table'
import {
  LEGACY_OPEN_ITEM_SORT_CHOICES,
  legacyOpenItemSortChoice,
  nextLegacyOpenItemSort,
  type LegacyOpenItemSort,
  type LegacyOpenItemSortChoice,
  type LegacyOpenItemSortField,
} from '@/lib/legacy-open-items-view'
import { cn } from '@/lib/utils'

const DEFAULT_CHOICE = 'default'

function ariaSort(sort: LegacyOpenItemSort | undefined, field: LegacyOpenItemSortField) {
  if (sort?.field !== field) return 'none'
  return sort.direction === 'asc' ? 'ascending' : 'descending'
}

const ICONS = { none: ArrowUpDown, ascending: ArrowUp, descending: ArrowDown } as const

export type LegacyOpenItemSortProps = {
  sort: LegacyOpenItemSort | undefined
  onSortChange: (sort: LegacyOpenItemSort | undefined) => void
}

/** Column head that sorts the whole list on the server. */
export function SortableHead({
  field,
  label,
  sort,
  onSortChange,
  className,
}: LegacyOpenItemSortProps & { field: LegacyOpenItemSortField; label: string; className?: string }) {
  const state = ariaSort(sort, field)
  const Icon = ICONS[state]
  return (
    <TableHead aria-sort={state} className={className}>
      <Button
        variant='ghost'
        className={cn('-mx-2 min-h-11 gap-1 px-2 font-medium')}
        data-action-exempt='ui-state'
        onClick={() => onSortChange(nextLegacyOpenItemSort(sort, field))}
      >
        {label}
        <Icon aria-hidden='true' className='size-4' />
      </Button>
    </TableHead>
  )
}

/** Sort picker for phone and tablet, where the cards have no column heads. */
export function LegacyOpenItemSortSelect({ sort, onSortChange }: LegacyOpenItemSortProps) {
  const { t } = useTranslation('finance')
  return (
    <Select
      value={legacyOpenItemSortChoice(sort) ?? DEFAULT_CHOICE}
      onValueChange={(value) =>
        onSortChange(value === DEFAULT_CHOICE ? undefined : LEGACY_OPEN_ITEM_SORT_CHOICES[value as LegacyOpenItemSortChoice])
      }
    >
      <SelectTrigger className='min-h-11 w-full sm:w-52 lg:hidden' aria-label={t('legacyOpenItems.sort.label')}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={DEFAULT_CHOICE}>{t('legacyOpenItems.sort.default')}</SelectItem>
        {(Object.keys(LEGACY_OPEN_ITEM_SORT_CHOICES) as LegacyOpenItemSortChoice[]).map((choice) => (
          <SelectItem key={choice} value={choice}>
            {t(`legacyOpenItems.sort.${choice}`)}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}
