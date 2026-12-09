import { useState } from 'react'
import { useAuthSession } from '@/api/auth-session'
import { useMySites } from '@/api/sites'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'

/** `siteId` query value for every site the user may use. */
export const ALL_REPORT_SITES = 'ALL'

/**
 * Site scope of a report: the active site by default, one authorized site, or all of them.
 * The choice is local to the page and never switches the active site.
 */
export function useReportSiteScope(onScopeChange?: () => void) {
  const session = useAuthSession()
  const sites = useMySites().data ?? []
  const [choice, setChoice] = useState<string | null>(null)
  const activeSiteId = session.data?.activeSiteId ?? null
  const value = choice ?? activeSiteId ?? ALL_REPORT_SITES
  const siteName = (siteId: string | null | undefined) => sites.find((site) => site.id === siteId)?.name ?? null
  return {
    sites,
    value,
    /** `ALL` is always sent, so the request matches the picker; otherwise the API defaults to the active site. */
    siteId: value === ALL_REPORT_SITES ? ALL_REPORT_SITES : (choice ?? undefined),
    isAll: value === ALL_REPORT_SITES,
    select: (next: string) => {
      setChoice(next)
      onScopeChange?.()
    },
    /** Name of the selected site, or null for all sites. */
    selectedName: value === ALL_REPORT_SITES ? null : siteName(value),
    /** Extra table column naming each row's site; empty unless all sites are shown. */
    columnHeader: (label: string) => (value === ALL_REPORT_SITES ? [label] : []),
    columnCell: (siteId: string | null | undefined, fallback: string) =>
      value === ALL_REPORT_SITES ? [siteName(siteId) ?? fallback] : [],
  }
}

/** Header line naming the site scope of a report. */
export function ReportSiteScopeLabel({ isAll, name, allLabel, siteLabel }: { isAll: boolean; name: string | null; allLabel: string; siteLabel: string }) {
  // While the site names load there is nothing true to say yet, so show nothing.
  if (!isAll && !name) return null
  return (
    <p className="text-sm font-medium" data-testid="reports-site-scope">
      {isAll ? allLabel : siteLabel}
    </p>
  )
}

/** Site picker for reports; hidden when the user has only one site. */
export function ReportSiteSelect({ sites, value, onChange, label, allLabel }: {
  sites: { id: string; name: string }[]
  value: string
  onChange: (value: string) => void
  label: string
  allLabel: string
}) {
  if (sites.length < 2) return null
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger className="w-52" aria-label={label}><SelectValue placeholder={label} /></SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL_REPORT_SITES}>{allLabel}</SelectItem>
        {sites.map((site) => <SelectItem key={site.id} value={site.id}>{site.name}</SelectItem>)}
      </SelectContent>
    </Select>
  )
}
