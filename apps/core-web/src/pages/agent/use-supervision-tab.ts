import { useCallback, useEffect, useRef } from 'react'
import { useSearchParams } from 'react-router-dom'
import { can } from '@/access/access'
import { useActionAccess } from '@/features/actions/use-action-access'

const SUPERVISION_TABS = ['approvals', 'activity', 'decision-shadow'] as const
export type SupervisionTab = (typeof SUPERVISION_TABS)[number]

/** Reads `?tab=`; unknown or missing values fall back to the approvals tab. */
export function parseSupervisionTab(value: string | null): SupervisionTab {
  return SUPERVISION_TABS.find((tab) => tab === value) ?? 'approvals'
}

/** Selected supervision tab, kept in the URL. A tab change adds a history entry so Back returns to the previous tab. */
export function useSupervisionTab() {
  const [params, setParams] = useSearchParams()
  const tab = parseSupervisionTab(params.get('tab'))
  // Radix reports mousedown and focus before the next render; the ref stops a repeat from adding a second entry.
  const latestTab = useRef(tab)
  const latestParams = useRef(params)
  useEffect(() => {
    latestTab.current = tab
    latestParams.current = params
  }, [tab, params])
  const setTab = useCallback(
    (value: string) => {
      const target = parseSupervisionTab(value)
      if (target === latestTab.current) return
      latestTab.current = target
      const next = new URLSearchParams(latestParams.current)
      if (target === 'approvals') next.delete('tab')
      else next.set('tab', target)
      latestParams.current = next
      setParams(next)
    },
    [setParams],
  )
  return { tab, setTab }
}

/**
 * The activity trail and the shadow log stay with OWNER and ADMIN; the service advisor (SALES) only
 * decides proposals (AUT-2792). A tab the role may not open falls back to the approvals tab.
 */
export function useVisibleSupervisionTab() {
  const access = useActionAccess()
  const showActivity = can(access, 'agent.action.read')
  const showDecisionShadow = can(access, 'decision_shadow_log.read')
  const { tab, setTab } = useSupervisionTab()
  const hidden = (tab === 'activity' && !showActivity) || (tab === 'decision-shadow' && !showDecisionShadow)
  return { tab: hidden ? ('approvals' as const) : tab, setTab, showActivity, showDecisionShadow }
}
