import type { ColumnFiltersState, OnChangeFn } from '@tanstack/react-table'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'

/** AUT-3142: only parts below their minimum stock at the active site (`filter_belowMin` in the URL). */
export function InventoryBelowMinFilter({ active, setColumnFilters }: { active: boolean; setColumnFilters: OnChangeFn<ColumnFiltersState> }) {
  const { t } = useTranslation('inventory')
  const toggle = () =>
    setColumnFilters((previous) => {
      const without = previous.filter((filter) => filter.id !== 'belowMin')
      return active ? without : [...without, { id: 'belowMin', value: '1' }]
    })
  return (
    <div className="mb-4">
      <Button type="button" variant={active ? 'default' : 'outline'} size="sm" aria-pressed={active} onClick={toggle} className="h-11 md:h-8" data-action-exempt="ui-state">
        {t('partsList.belowMin')}
      </Button>
    </div>
  )
}
