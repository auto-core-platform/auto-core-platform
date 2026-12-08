import { useId, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import type { LegacyOpenItem } from '@/api/useLegacyOpenItems'
import { formatDateShort } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'

/** Overdue part of an item with instalments, e.g. "1/2 Raten überfällig: 300,00 €". */
export function InstalmentOverdueSummary({ item }: { item: LegacyOpenItem }) {
  const { t } = useTranslation('finance')
  if (item.overdue_instalment_count === 0) return null
  return (
    <span className='block text-xs font-medium text-destructive' data-testid='legacy-open-item-overdue-part'>
      {t('legacyOpenItems.instalments.overdueSummary', {
        count: item.overdue_instalment_count,
        total: item.instalments.length,
        amount: formatCurrency(item.overdue_amount, item.currency),
      })}
    </span>
  )
}

/** Expandable instalment list; renders nothing for items without instalments. */
export function InstalmentList({ item }: { item: LegacyOpenItem }) {
  const { t } = useTranslation('finance')
  const [open, setOpen] = useState(false)
  const listId = useId()
  if (item.instalments.length === 0) return null
  return (
    <div>
      <Button
        type='button'
        variant='ghost'
        size='sm'
        className='-ml-3 gap-1'
        aria-expanded={open}
        aria-controls={listId}
        onClick={() => setOpen((value) => !value)}
      >
        <ChevronDown className={open ? 'h-4 w-4 rotate-180' : 'h-4 w-4'} aria-hidden />
        {t('legacyOpenItems.instalments.toggle', { count: item.instalments.length })}
      </Button>
      <ul id={listId} hidden={!open} className='space-y-1 text-sm' data-testid='legacy-open-item-instalments'>
        {item.instalments.map((entry, index) => (
          <li key={entry.due_date} className='flex flex-wrap items-center gap-2'>
            <span className='text-muted-foreground'>{t('legacyOpenItems.instalments.number', { n: index + 1 })}</span>
            <span>{formatDateShort(entry.due_date)}</span>
            <span className='font-medium'>{formatCurrency(entry.remaining_amount, item.currency)}</span>
            {entry.overdue ? <Badge variant='destructive'>{t('legacyOpenItems.overdue')}</Badge> : null}
          </li>
        ))}
      </ul>
    </div>
  )
}
