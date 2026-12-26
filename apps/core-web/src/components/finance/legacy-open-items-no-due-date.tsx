import { useTranslation } from 'react-i18next'
import type { LegacyOpenItemList } from '@/api/useLegacyOpenItems'
import { Button } from '@/components/ui/button'

/**
 * Receivables without a due date never count as overdue, so they get their own count and filter.
 * Shown only when there are any, or while the filter is on so it can be removed.
 */
export function LegacyOpenItemNoDueDate({
  list,
  active,
  onToggle,
}: {
  list: { data: Pick<LegacyOpenItemList, 'no_due_date_count'> | undefined; isError: boolean }
  active: boolean
  onToggle: () => void
}) {
  const { t } = useTranslation('finance')
  const count = list.data?.no_due_date_count ?? 0
  if (list.isError || !list.data || (count === 0 && !active)) return null
  return (
    <Button
      variant={active ? 'default' : 'outline'}
      aria-pressed={active}
      data-testid='legacy-open-items-no-due-date'
      data-action-exempt='ui-state'
      className='min-h-11'
      onClick={onToggle}
    >
      {t('legacyOpenItems.noDueDate', { count })}
    </Button>
  )
}
