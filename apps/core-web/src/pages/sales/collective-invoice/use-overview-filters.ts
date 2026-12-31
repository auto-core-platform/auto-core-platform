import { useMemo, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useAuthSession } from '@/api/auth-session'
import type { CollectiveOverviewSelection } from '@/api/collective-invoice'
import { useMySites, type MeSite } from '@/api/sites'
import { previousMonth } from '@/pages/finance/recapitulative-statement-month'

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/
const PAGE = /^[1-9]\d{0,2}$/
const NO_SITES: readonly MeSite[] = []

export type OverviewCompany = { id: string; name: string }

/** Only companies with an own site: the server knows no other ones for this page. */
function companiesOf(sites: readonly MeSite[]): OverviewCompany[] {
  const names = new Map(sites.map((site) => [site.legalEntityId, site.legalEntityName ?? site.name]))
  return [...names].map(([id, name]) => ({ id, name }))
}

/** The company of the link, else the one of the active site, else the first. */
function useCompany(wanted: string | null) {
  const activeSiteId = useAuthSession().data?.activeSiteId
  const { data: sites = NO_SITES, isError, isPending, refetch } = useMySites()
  const companies = useMemo(() => companiesOf(sites), [sites])
  const known = companies.find(({ id }) => id === wanted)?.id
  const ofActiveSite = sites.find(({ id }) => id === activeSiteId)?.legalEntityId
  return { companies, companyId: known ?? ofActiveSite ?? companies[0]?.id, sites: { isError, isPending, refetch } }
}

/** What stands in the month field: also an unfinished text, until the shown month changes. */
function useMonthText(month: string, showMonth: (month: string) => void) {
  const [draft, setDraft] = useState({ month, text: month })
  return {
    monthText: draft.month === month ? draft.text : month,
    setMonth: (text: string) => {
      const isMonth = MONTH.test(text)
      setDraft({ month: isMonth ? text : month, text })
      if (isMonth) showMonth(text)
    },
  }
}

/** Company, month and page, kept in the URL so that a link and "back" show the same list. */
export function useOverviewFilters() {
  const [params, setParams] = useSearchParams()
  const [defaultMonth] = useState(() => previousMonth(new Date()))
  const { companies, companyId, sites } = useCompany(params.get('company'))
  const wantedMonth = params.get('month') ?? ''
  const month = MONTH.test(wantedMonth) ? wantedMonth : defaultMonth
  const wantedPage = params.get('page') ?? ''
  const page = PAGE.test(wantedPage) ? Number(wantedPage) : 1
  const selection = useMemo<CollectiveOverviewSelection | null>(
    () => (companyId ? { legalEntityId: companyId, month, page } : null),
    [companyId, month, page],
  )

  // A new company or month starts on the first page.
  const write = (changed: Record<string, string>) =>
    setParams(
      (current) => {
        const next = new URLSearchParams(current)
        next.delete('page')
        for (const [name, value] of Object.entries(changed)) next.set(name, value)
        return next
      },
      { replace: true },
    )

  const { monthText, setMonth } = useMonthText(month, (next) => write({ month: next }))

  return {
    companies,
    companyId,
    monthText,
    selection,
    sites,
    setCompany: (company: string) => write({ company }),
    setMonth,
    setPage: (next: number) => {
      if (next !== page) write(next > 1 ? { page: String(next) } : {})
    },
  }
}

export type OverviewFilters = ReturnType<typeof useOverviewFilters>
