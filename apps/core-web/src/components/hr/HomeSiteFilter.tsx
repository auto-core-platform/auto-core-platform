import { useTranslation } from 'react-i18next'

import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

import { ALL_SITES } from './home-site'
import type { useHomeSiteFilter } from './useHomeSiteFilter'

/** Shown only for companies with more than one site. */
export function HomeSiteFilter({ filter }: { filter: ReturnType<typeof useHomeSiteFilter> }) {
  const { t } = useTranslation('hr')
  if (!filter.multiSite) return null
  return (
    <div className='flex items-center gap-2'>
      <span className='text-sm font-medium' aria-hidden='true'>{t('clock.site.label')}</span>
      <Select value={filter.value} onValueChange={filter.onChange}>
        <SelectTrigger aria-label={t('clock.site.label')} className='h-11 min-w-40 data-[size=default]:h-11' data-testid='attendance-site-filter'>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL_SITES}>{t('clock.site.all')}</SelectItem>
          {filter.sites.map((site) => (
            <SelectItem key={site.id} value={site.id}>{site.name}</SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  )
}
