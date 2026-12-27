import { useTranslation } from 'react-i18next'
import type { DataTableEmptyState } from '@/components/data-table/data-table-states'
import { Button } from '@/components/ui/button'

type CustomFilterList = {
  filters: URLSearchParams
  apply: (filters: URLSearchParams) => void
}

function CustomFilterReset({ onReset }: { onReset: () => void }) {
  const { t } = useTranslation('common')
  return (
    <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={onReset}>
      {t('dataTable.resetFilters')}
    </Button>
  )
}

/** Empty state of a list: with a custom field filter it names the filter and offers a reset, else `fallback`. */
export function listEmptyState(
  { filters, apply }: CustomFilterList,
  filteredMessage: string,
  fallback: DataTableEmptyState | undefined,
): DataTableEmptyState | undefined {
  if (filters.size === 0) return fallback
  return {
    message: filteredMessage,
    action: <CustomFilterReset onReset={() => apply(new URLSearchParams())} />,
    whenFiltered: true,
  }
}
