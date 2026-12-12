import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { GewaehrleistungDueWindow } from '@/api/vehicle-stock'
import type { MeSite } from '@/api/sites'
import { FollowUpDialog } from '@/components/follow-up/FollowUpDialog'
import type { DueRow } from './gewaehrleistung-due-rows'

export const DUE_WINDOWS: readonly GewaehrleistungDueWindow[] = [30, 60, 90, 'expired']
export type DueWindow = GewaehrleistungDueWindow

function parseWindow(value: string): DueWindow {
  return value === 'expired' ? 'expired' : (Number(value) as 30 | 60 | 90)
}

function windowOptionLabel(t: TFunction<'vehicles'>, window: DueWindow) {
  return window === 'expired' ? t('gewaehrleistungDue.windowExpired') : t('gewaehrleistungDue.windowDays', { count: window })
}

/** Empty-state text of the chosen window. */
export function dueEmptyKey(window: DueWindow) {
  return window === 'expired' ? 'gewaehrleistungDue.emptyExpired' : 'gewaehrleistungDue.empty'
}

export function WindowSelect({ value, onChange }: { value: DueWindow; onChange: (value: DueWindow) => void }) {
  const { t } = useTranslation('vehicles')
  return (
    <label className="block max-w-xs space-y-1 text-sm">
      <span>{t('gewaehrleistungDue.windowLabel')}</span>
      <select
        aria-label={t('gewaehrleistungDue.windowAria')}
        className="h-10 w-full rounded-md border bg-background px-3 text-base md:text-sm"
        value={value}
        onChange={(event) => onChange(parseWindow(event.target.value))}
      >
        {DUE_WINDOWS.map((days) => (
          <option key={days} value={days}>
            {windowOptionLabel(t, days)}
          </option>
        ))}
      </select>
    </label>
  )
}

/** Follow-up dialog of the chosen row; nothing is rendered without one. */
export function FollowUpRowDialog({ row, onClose }: { row: DueRow | null; onClose: () => void }) {
  if (!row) return null
  return (
    <FollowUpDialog
      subjectType="GEWAEHRLEISTUNG_SALE"
      subjectId={row.id}
      caseLabel={`${row.vehicle} · ${row.vehicleDetail}`}
      open
      onOpenChange={(open) => {
        if (!open) onClose()
      }}
    />
  )
}

/** Value of the site filter for "all sites the user may use" (the API value `ALL`). */
export const ALL_SITES = 'ALL'

/** Name of the shown scope: the chosen site, or "all sites". Empty while the site list is not loaded. */
export function dueScopeName(t: TFunction<'vehicles'>, sites: MeSite[], siteFilter: string, activeSiteId: string | undefined) {
  if (siteFilter === ALL_SITES) return t('gewaehrleistungDue.allSites')
  return sites.find((site) => site.id === (siteFilter || activeSiteId))?.name ?? ''
}

/**
 * Site filter of the list: each site the user may use, plus "all sites" when there is more than one.
 * `value` is empty for the active site (the API default).
 */
export function SiteFilter({
  sites,
  activeSiteId,
  value,
  onChange,
}: {
  sites: MeSite[]
  activeSiteId: string | undefined
  value: string
  onChange: (value: string) => void
}) {
  const { t } = useTranslation('vehicles')
  if (sites.length < 2) return null
  return (
    <label className="block max-w-xs space-y-1 text-sm">
      <span>{t('gewaehrleistungDue.siteLabel')}</span>
      <select
        aria-label={t('gewaehrleistungDue.siteAria')}
        className="h-10 w-full rounded-md border bg-background px-3 text-base max-sm:min-h-11 md:text-sm"
        value={value || activeSiteId || ''}
        onChange={(event) => onChange(event.target.value === activeSiteId ? '' : event.target.value)}
      >
        {sites.map((site) => (
          <option key={site.id} value={site.id}>
            {site.name}
          </option>
        ))}
        <option value={ALL_SITES}>{t('gewaehrleistungDue.allSites')}</option>
      </select>
    </label>
  )
}
