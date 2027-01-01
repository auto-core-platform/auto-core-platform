import { useCallback } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import type { GewaehrleistungDueWindow, GewaehrleistungFollowUpStand } from '@/api/vehicle-stock'
import { useMySites, type MeSite } from '@/api/sites'
import { useAuthSession } from '@/api/auth-session'
import { CustomerContactHintBadges } from '@/components/customers/CustomerContactHintBadges'
import { DueCaseSummary } from '@/components/follow-up/DueCaseSummary'
import { FollowUpDialog } from '@/components/follow-up/FollowUpDialog'
import type { DueRow } from './gewaehrleistung-due-rows'
import {
  DEFAULT_DUE_STAND,
  DEFAULT_DUE_WINDOW,
  DUE_WINDOWS,
  parseDueStand,
  parseDueWindow,
} from './gewaehrleistung-due-params'

export type DueWindow = GewaehrleistungDueWindow

/** A list filter kept in the URL, so Back, reload, shared links and dashboard widgets keep it; the default stays out. */
function useDueUrlParam(key: string, fallback: string): [string | null, (value: string) => void] {
  const [searchParams, setSearchParams] = useSearchParams()
  const setValue = useCallback(
    (value: string) =>
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          if (value === fallback) next.delete(key)
          else next.set(key, value)
          return next
        },
        { replace: true },
      ),
    [fallback, key, setSearchParams],
  )
  return [searchParams.get(key), setValue]
}

export function useDueWindowParam(): [DueWindow, (value: DueWindow) => void] {
  const [value, setValue] = useDueUrlParam('days', String(DEFAULT_DUE_WINDOW))
  const setWindowDays = useCallback((window: DueWindow) => setValue(String(window)), [setValue])
  return [parseDueWindow(value), setWindowDays]
}

export function useDueStandParam(): [GewaehrleistungFollowUpStand, (value: GewaehrleistungFollowUpStand) => void] {
  const [value, setValue] = useDueUrlParam('stand', DEFAULT_DUE_STAND)
  return [parseDueStand(value), setValue]
}

function windowOptionLabel(t: TFunction<'vehicles'>, window: DueWindow) {
  return window === 'expired' ? t('gewaehrleistungDue.windowExpired') : t('gewaehrleistungDue.windowDays', { count: window })
}

/** Empty-state text of the chosen window, or of the due resubmissions. */
export function dueEmptyKey(window: DueWindow, stand?: GewaehrleistungFollowUpStand) {
  if (stand === 'FOLLOW_UP_DUE') return 'gewaehrleistungDue.emptyFollowUpDue'
  return window === 'expired' ? 'gewaehrleistungDue.emptyExpired' : 'gewaehrleistungDue.empty'
}

/** Period of the list. Due resubmissions are listed whatever their end day, so it does not apply to them. */
export function WindowSelect({
  value,
  stand,
  onChange,
}: {
  value: DueWindow
  stand: GewaehrleistungFollowUpStand
  onChange: (value: DueWindow) => void
}) {
  const { t } = useTranslation('vehicles')
  if (stand === 'FOLLOW_UP_DUE') return null
  return (
    <label className="block max-w-xs space-y-1 text-sm">
      <span>{t('gewaehrleistungDue.windowLabel')}</span>
      <select data-list-filter
        aria-label={t('gewaehrleistungDue.windowAria')}
        className="h-10 w-full rounded-md border bg-background px-3 text-base md:text-sm"
        value={value}
        onChange={(event) => onChange(parseDueWindow(event.target.value))}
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
  const { t } = useTranslation('vehicles')
  if (!row) return null
  return (
    <FollowUpDialog
      subjectType="GEWAEHRLEISTUNG_SALE"
      subjectId={row.id}
      caseLabel={`${row.vehicle} · ${row.vehicleDetail}`}
      phoneConsentAllowed={row.phoneConsentAllowed}
      contactBanned={row.customerHint?.do_not_contact}
      summary={
        <>
          <CustomerContactHintBadges hint={row.customerHint} />
          <DueCaseSummary
            customer={row.customer}
            contactPerson={row.contactPerson}
            phone={row.phone}
            furtherPhones={row.furtherPhones}
            phoneConsentAllowed={row.phoneConsentAllowed}
            phoneContact={row.phoneContact}
            doNotContact={row.customerHint?.do_not_contact}
            deadlines={[{ label: t('gewaehrleistungDue.columns.warrantyEnds'), value: row.warrantyEndsLabel }]}
          />
        </>
      }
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

const NO_SITES: MeSite[] = []

/** Site filter state of the list and what depends on it: the sites to offer, the shown scope and whether the site column shows. */
export function useDueSiteScope() {
  const { t } = useTranslation('vehicles')
  const [siteParam, setSiteFilter] = useDueUrlParam('siteId', '')
  const siteFilter = siteParam ?? ''
  const sites = useMySites().data ?? NO_SITES
  const activeSiteId = useAuthSession().data?.activeSiteId ?? undefined
  return {
    siteFilter,
    setSiteFilter,
    sites,
    activeSiteId,
    siteParam: siteFilter || undefined,
    scopeName: dueScopeName(t, sites, siteFilter, activeSiteId),
    showSiteColumn: siteFilter === ALL_SITES,
  }
}

/** Header line naming the shown site(s); nothing while the site list is not loaded. */
export function DueScopeLine({ name }: { name: string }) {
  const { t } = useTranslation('vehicles')
  return name ? <p className="text-sm font-medium">{t('gewaehrleistungDue.scope', { site: name })}</p> : null
}
