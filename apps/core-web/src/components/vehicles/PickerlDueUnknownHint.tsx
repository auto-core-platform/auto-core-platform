import type { ColumnFiltersState } from '@tanstack/react-table'
import { useInspectionTranslation } from '@/lib/i18n/inspection-wording'
import { Button } from '@/components/ui/button'

type PickerlDueUnknownHintProps = {
  count: number
  setColumnFilters: React.Dispatch<React.SetStateAction<ColumnFiltersState>>
  resetPage: () => void
}

/** Vehicles without Pickerl data are a data-maintenance task, not a call list: linked via the status filter. */
export function PickerlDueUnknownHint({ count, setColumnFilters, resetPage }: PickerlDueUnknownHintProps) {
  const { t } = useInspectionTranslation('vehicles')
  if (count <= 0) return null
  return (
    <div className="flex flex-wrap items-center gap-3 text-sm text-muted-foreground" data-testid="pickerl-unknown-hint">
      <span>{t('pickerlDue.unknownHint', { count })}</span>
      <Button
        type="button"
        variant="link"
        className="min-h-11 px-0"
        onClick={() => {
          setColumnFilters((current) => [
            ...current.filter((filter) => filter.id !== 'status' && filter.id !== 'window'),
            { id: 'status', value: 'UNKNOWN' },
          ])
          resetPage()
        }}
      >
        {t('pickerlDue.unknownHintAction')}
      </Button>
    </div>
  )
}
