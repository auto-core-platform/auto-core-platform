import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { DUNNING_FILTER_LEVELS, type ReceivablesFilter } from '@/lib/receivables-filter'

const ALL = 'all'

/** Level and block filter of the open items (only rendered while dunning is visible). */
export function ReceivablesDunningFilters({
  filter,
  onPatch,
}: {
  filter: ReceivablesFilter
  onPatch: (next: Partial<ReceivablesFilter>) => void
}) {
  const { t } = useTranslation('finance')
  return (
    <>
      <Select
        value={filter.dunningLevel ? String(filter.dunningLevel) : ALL}
        onValueChange={(value) => onPatch({ dunningLevel: value === ALL ? undefined : Number(value) })}
      >
        <SelectTrigger className='min-h-11 w-full sm:w-40' aria-label={t('receivables.filters.dunningLevel')}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{t('receivables.filters.allLevels')}</SelectItem>
          {DUNNING_FILTER_LEVELS.map((level) => (
            <SelectItem key={level} value={String(level)}>
              {t('dunning.level', { level })}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      <Button
        type='button'
        variant={filter.dunningBlocked ? 'default' : 'outline'}
        className='min-h-11'
        aria-pressed={Boolean(filter.dunningBlocked)}
        data-action-exempt='ui-state'
        onClick={() => onPatch({ dunningBlocked: filter.dunningBlocked ? undefined : true })}
      >
        {t('receivables.filters.dunningBlocked')}
      </Button>
    </>
  )
}
