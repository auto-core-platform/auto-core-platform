import { ArrowDown, ArrowUp, ChevronsUpDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { SortingState } from '@tanstack/react-table'
import { Button } from '@/components/ui/button'

const COLUMN = 'skonto_deadline'

type Props = {
  sorting: SortingState
  onChange: (sorting: SortingState) => void
}

/** Phone cards have no column headers, so the Skonto deadline sort gets its own switch below md. */
export function PayablesSkontoSortButton({ sorting, onChange }: Props) {
  const { t } = useTranslation('finance')
  const active = sorting[0]?.id === COLUMN ? sorting[0] : undefined
  const Icon = !active ? ChevronsUpDown : active.desc ? ArrowDown : ArrowUp
  return (
    <Button
      type='button'
      size='sm'
      variant={active ? 'secondary' : 'outline'}
      aria-pressed={Boolean(active)}
      // Same cycle as the column header: ascending, descending, default order.
      onClick={() => onChange(active?.desc ? [] : [{ id: COLUMN, desc: Boolean(active) }])}
      className='h-11 px-3 md:hidden'
      data-testid='payables-sort-skonto'
      data-action-exempt='ui-state'
    >
      {t('payables.sortSkonto')}
      <Icon className='ml-2 h-4 w-4' aria-hidden='true' />
    </Button>
  )
}
