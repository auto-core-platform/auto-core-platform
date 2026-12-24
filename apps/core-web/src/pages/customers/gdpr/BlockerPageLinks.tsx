import { useRef } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'

import { useAuthSession } from '@/api/auth-session'
import { useMySites, useSetActiveSite } from '@/api/sites'
import { shellSwitchSiteFailedMessage } from '@/lib/shell-session-toasts'

export type BlockerPage = { id: string; number: string; href: string; siteId: string; siteName: string }

const ITEM_CLASS = 'inline-flex min-h-11 min-w-11 items-center text-left'

/**
 * Blockers that are cleared on a page of their site: stored tyre sets and open loaner costs. One at another site
 * switches the active site first; without access to that site it is named without a link.
 */
export function BlockerPageLinks({ pages }: { pages: BlockerPage[] }) {
  const navigate = useNavigate()
  const activeSiteId = useAuthSession().data?.activeSiteId ?? null
  const mySites = useMySites().data
  const target = useRef<string | null>(null)
  // The page is set before the app remounts for the new site (AUT-3823).
  const setActiveSite = useSetActiveSite({
    beforeRescope: () => {
      if (target.current) void navigate(target.current)
    },
  })

  const openAtItsSite = (page: BlockerPage) => {
    target.current = page.href
    setActiveSite.mutateAsync(page.siteId).catch((error: unknown) => {
      toast.error(shellSwitchSiteFailedMessage(error))
    })
  }

  const item = (page: BlockerPage) => {
    if (!activeSiteId || page.siteId === activeSiteId) {
      return <Link to={page.href} className={`${ITEM_CLASS} underline`}>{page.number}</Link>
    }
    const label = `${page.number} · ${page.siteName}`
    if (!mySites?.some((site) => site.id === page.siteId)) return <span className={ITEM_CLASS}>{label}</span>
    // A button, not a link: opened in a new tab the page would still be at the wrong site.
    return (
      <button type='button' className={`${ITEM_CLASS} underline`} disabled={setActiveSite.isPending} onClick={() => openAtItsSite(page)}>
        {label}
      </button>
    )
  }

  return (
    <ul className='flex max-h-40 flex-wrap gap-x-4 overflow-y-auto text-sm'>
      {pages.map((page) => (
        <li key={page.id}>{item(page)}</li>
      ))}
    </ul>
  )
}
