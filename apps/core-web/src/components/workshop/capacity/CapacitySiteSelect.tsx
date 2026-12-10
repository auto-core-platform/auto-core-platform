import { useTranslation } from 'react-i18next'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select'
import type { CapacitySiteView } from '@/features/workshop/capacity/use-capacity-site-view'

export function CapacitySiteSelect({ view }: { view: CapacitySiteView }) {
  const { t } = useTranslation('workshop')
  const { siteList, activeSiteId, activeSite, viewSite, selectViewSite } = view
  if (siteList.length <= 1) {
    return activeSite ? <p className="text-sm font-medium text-foreground">{activeSite.name}</p> : null
  }
  return (
    <Select value={viewSite?.id ?? activeSiteId ?? undefined} onValueChange={selectViewSite}>
      <SelectTrigger aria-label={t('capacity.page.switchSite')} className="w-56 max-md:min-h-11">
        <SelectValue placeholder={t('capacity.page.selectSite')} />
      </SelectTrigger>
      <SelectContent>
        {siteList.map((site) => (
          <SelectItem key={site.id} value={site.id}>
            {site.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

export function CapacitySiteNote({ view }: { view: CapacitySiteView }) {
  const { t } = useTranslation('workshop')
  if (!view.viewSite || !view.activeSite) return null
  return (
    <p data-testid="capacity-view-site-note" className="text-sm text-muted-foreground">
      {t('capacity.page.viewingOtherSite', { site: view.viewSite.name, active: view.activeSite.name })}
    </p>
  )
}
