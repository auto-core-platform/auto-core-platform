import { useState } from 'react'
import { useAuthSession } from '@/api/auth-session'
import { useMySites } from '@/api/sites'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

/** `siteId` query value for every site the user may use. */
export const ALL_REPORT_SITES = 'ALL'

const COMPANY_VALUE_PREFIX = 'company:'

type ScopeSite = { legalEntityId?: string; legalEntityName?: string }

/** The companies the user's sites belong to; empty when there is only one (AUT-3623). */
function siteCompanies(sites: ScopeSite[]) {
  const names = new Map(sites.flatMap((site): [string, string][] => (site.legalEntityId && site.legalEntityName ? [[site.legalEntityId, site.legalEntityName]] : [])))
  if (names.size < 2) return []
  return [...names].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, 'de'))
}

/**
 * Site scope of a report: the active site by default, one authorized site, all sites of one
 * company, or all of them.
 * The choice is local to the page and never switches the active site.
 */
export function useReportSiteScope(onScopeChange?: () => void) {
  const session = useAuthSession()
  const sites = useMySites().data ?? []
  const [choice, setChoice] = useState<string | null>(null)
  const activeSiteId = session.data?.activeSiteId ?? null
  const value = choice ?? activeSiteId ?? ALL_REPORT_SITES
  const siteName = (siteId: string | null | undefined) => sites.find((site) => site.id === siteId)?.name ?? null
  const companies = siteCompanies(sites)
  const companyId = value.startsWith(COMPANY_VALUE_PREFIX) ? value.slice(COMPANY_VALUE_PREFIX.length) : null
  const severalSites = value === ALL_REPORT_SITES || companyId !== null
  return {
    sites,
    companies,
    value,
    /** `ALL` is always sent, so the request matches the picker; otherwise the API defaults to the active site. */
    siteId: severalSites ? ALL_REPORT_SITES : (choice ?? undefined),
    /** Set when the picker shows all sites of one company. */
    legalEntityId: companyId ?? undefined,
    selectedCompany: companies.find((company) => company.id === companyId)?.name ?? null,
    isAll: value === ALL_REPORT_SITES,
    select: (next: string) => {
      setChoice(next)
      onScopeChange?.()
    },
    /** Name of the selected site, or null for all sites. */
    selectedName: severalSites ? null : siteName(value),
    /** Extra table column naming each row's site; empty when one site is shown. */
    columnHeader: (label: string) => (severalSites ? [label] : []),
    columnCell: (siteId: string | null | undefined, fallback: string) =>
      severalSites ? [siteName(siteId) ?? fallback] : [],
  }
}

/** Header line naming the site scope of a report. */
export function ReportSiteScopeLabel({ isAll, name, allLabel, siteLabel, company, companyLabel }: { isAll: boolean; name: string | null; allLabel: string; siteLabel: string; company?: string | null; companyLabel?: (name: string) => string }) {
  // While the site names load there is nothing true to say yet, so show nothing.
  if (!isAll && !name && !company) return null
  return (
    <p className="text-sm font-medium" data-testid="reports-site-scope">
      {company ? companyLabel?.(company) : isAll ? allLabel : siteLabel}
    </p>
  )
}

/** Site picker for reports; hidden when the user has only one site. */
export function ReportSiteSelect({ sites, value, onChange, label, allLabel, companies = [], companyOptionLabel }: {
  sites: { id: string; name: string }[]
  value: string
  onChange: (value: string) => void
  label: string
  allLabel: string
  /** With several companies each one is offered as "all its sites". */
  companies?: { id: string; name: string }[]
  companyOptionLabel?: (name: string) => string
}) {
  if (sites.length < 2) return null
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className={companies.length > 0 ? 'w-72 max-w-full max-sm:min-h-11' : 'w-52'} aria-label={label}><SelectValue placeholder={label} /></SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_REPORT_SITES}>{allLabel}</SelectItem>
        {companies.map((company) => <SelectItem key={company.id} value={`${COMPANY_VALUE_PREFIX}${company.id}`}>{companyOptionLabel?.(company.name) ?? company.name}</SelectItem>)}
        {sites.map((site) => <SelectItem key={site.id} value={site.id}>{site.name}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}
