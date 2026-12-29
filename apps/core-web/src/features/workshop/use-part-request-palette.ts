import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { WorkshopPartRequest } from '@/api/types'
import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import { publishSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import {
  createWorkshopPartRequestAssignAction,
  createWorkshopPartRequestCancelAction,
  createWorkshopPartRequestExcludeAction,
} from '@/features/actions/workshop-part-request-actions'
import { partRequestLabel } from './components/part-request-label'

interface PartRequestPaletteOptions {
  allowed: boolean
  requests: WorkshopPartRequest[]
  onAssign: (actionId: string) => void
  onCancel: (lineItemId: string) => Promise<void>
  onExclude: (lineItemId: string) => void
}

function toEntry(request: WorkshopPartRequest) {
  return {
    lineItemId: request.lineItemId,
    label: `${partRequestLabel(request.itemNo, request.description)} (${request.orderNumber})`,
  }
}

/**
 * Cmd+K: one child per open request (its own section key, the pick queue publishes next to it). Advisor lines are
 * excluded from picking, mechanic requests are cancelled (AUT-4089).
 */
export function usePartRequestPalette({ allowed, requests, onAssign, onCancel, onExclude }: PartRequestPaletteOptions) {
  const { t } = useTranslation('workshop')
  const access = useAccess()

  useEffect(() => {
    const open = allowed ? requests : []
    const advisor = open.filter((request) => request.source === 'SERVICE_ADVISOR')
    const mechanic = open.filter((request) => request.source !== 'SERVICE_ADVISOR')
    const actions = [
      createWorkshopPartRequestAssignAction({ label: t('pick.requests.assign'), entries: open.map(toEntry) }),
      createWorkshopPartRequestCancelAction({ label: t('partBlockers.cancel'), entries: mechanic.map(toEntry) }),
      createWorkshopPartRequestExcludeAction({ label: t('pick.requests.exclude'), entries: advisor.map(toEntry) }),
    ]
    const context = { open: onAssign, cancel: (id: string) => void onCancel(id), exclude: onExclude }
    const items = mapRegistryActionsToPalette(actions, access, {}, context, () => '')
    publishSelectionPaletteSection(items.length > 0 ? { heading: t('pick.requests.title'), items } : null, 'part-requests')
    return () => publishSelectionPaletteSection(null, 'part-requests')
  }, [access, allowed, onAssign, onCancel, onExclude, requests, t])
}
