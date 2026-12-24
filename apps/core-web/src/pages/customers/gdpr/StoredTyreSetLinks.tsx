import { useRef } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'

import { useAuthSession } from '@/api/auth-session'
import { useMySites, useSetActiveSite } from '@/api/sites'
import { shellSwitchSiteFailedMessage } from '@/lib/shell-session-toasts'

export type StoredTyreSet = { id: string; number: string; href: string; siteId: string; siteName: string }

const ITEM_CLASS = 'inline-flex min-h-11 min-w-11 items-center text-left'

/**
 * The stored sets that block an erasure. A set page only opens at its own site, so a set elsewhere switches the
 * active site first; without access to that site it is named without a link.
 */
export function StoredTyreSetLinks({ sets }: { sets: StoredTyreSet[] }) {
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

  const openAtItsSite = (set: StoredTyreSet) => {
    target.current = set.href
    setActiveSite.mutateAsync(set.siteId).catch((error: unknown) => {
      toast.error(shellSwitchSiteFailedMessage(error))
    })
  }

  const item = (set: StoredTyreSet) => {
    if (!activeSiteId || set.siteId === activeSiteId) {
      return <Link to={set.href} className={`${ITEM_CLASS} underline`}>{set.number}</Link>
    }
    const label = `${set.number} · ${set.siteName}`
    if (!mySites?.some((site) => site.id === set.siteId)) return <span className={ITEM_CLASS}>{label}</span>
    // A button, not a link: opened in a new tab the page would still be at the wrong site.
    return (
      <button type='button' className={`${ITEM_CLASS} underline`} disabled={setActiveSite.isPending} onClick={() => openAtItsSite(set)}>
        {label}
      </button>
    )
  }

  return (
    <ul className='flex max-h-40 flex-wrap gap-x-4 overflow-y-auto text-sm'>
      {sets.map((set) => (
        <li key={set.id}>{item(set)}</li>
      ))}
    </ul>
  )
}
