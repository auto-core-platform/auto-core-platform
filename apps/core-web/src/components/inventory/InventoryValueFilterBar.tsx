import { useTranslation } from 'react-i18next'
import type { InventoryValueFilter, InventoryValueReport } from '@/api/inventory-value'
import { DateField } from '@/components/ui/date-field'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { viennaToday } from '@/lib/remaining-days'

const ALL = 'all'

type Props = {
  filter: InventoryValueFilter
  report: InventoryValueReport | undefined
  onChange: (filter: InventoryValueFilter) => void
}

export function InventoryValueFilterBar({ filter, report, onChange }: Props) {
  const { t } = useTranslation('inventory')
  const entities = report?.legalEntities ?? []
  const sites = report?.sites ?? []
  return (
    <div role='group' aria-label={t('value.filters.region')} className='flex flex-wrap items-end gap-2'>
      <div className='w-full sm:w-44'>
        <span className='text-xs text-muted-foreground'>{t('value.filters.date')}</span>
        <DateField
          value={filter.date ?? report?.today ?? ''}
          maxDate={report?.today ?? viennaToday()}
          onChange={(date) => onChange({ ...filter, date: date || undefined })}
          aria-label={t('value.filters.date')}
        />
      </div>
      {entities.length > 1 ? (
        <Select
          value={report?.legalEntityId}
          // A site belongs to one legal entity, so switching the entity drops it.
          onValueChange={(legalEntityId) => onChange({ date: filter.date, legalEntityId })}
        >
          <SelectTrigger className='min-h-11 w-full sm:w-64' aria-label={t('value.filters.legalEntity')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {entities.map((entity) => (
              <SelectItem key={entity.id} value={entity.id}>
                {entity.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
      {sites.length > 1 || filter.siteId ? (
        <Select value={filter.siteId ?? ALL} onValueChange={(value) => onChange({ ...filter, siteId: value === ALL ? undefined : value })}>
          <SelectTrigger className='min-h-11 w-full sm:w-52' aria-label={t('value.filters.site')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            <SelectItem value={ALL}>{t('value.filters.allSites')}</SelectItem>
            {sites.map((site) => (
              <SelectItem key={site.id} value={site.id}>
                {site.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      ) : null}
    </div>
  )
}
