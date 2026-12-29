import { useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { usePartSuccessors, type PartSuccessor } from '@/api/workshop-part-successors'
import type { WorkshopOrder } from '@/api/types'
import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import { publishSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import { createWorkshopPartLineReplaceSuccessorAction } from '@/features/actions/workshop-part-request-actions'
import { partBlockerLabel } from './part-blockers'
import { canReplaceWithSuccessor, supersededLines } from './replace-with-successor'
import { useReplaceWithSuccessor } from './use-replace-with-successor'

interface SuccessorPaletteProps {
  order: Pick<WorkshopOrder, 'id' | 'tasks'> | null | undefined
  enabled: boolean
  /** Its own palette section, so it does not overwrite another publisher. */
  paletteKey: string
}

function Publisher({ order, successors, paletteKey }: { order: Pick<WorkshopOrder, 'id' | 'tasks'>; successors: ReadonlyMap<string, PartSuccessor>; paletteKey: string }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const { replace } = useReplaceWithSuccessor(order.id)
  const lines = useMemo(
    () => supersededLines(order, successors).filter(({ line }) => canReplaceWithSuccessor(line)),
    [order, successors],
  )

  useEffect(() => {
    const entries = lines.map(({ line }) => ({ lineItemId: line.id, label: partBlockerLabel({ ...line, qty: line.qty ?? 0 }) }))
    const items = mapRegistryActionsToPalette(
      [createWorkshopPartLineReplaceSuccessorAction({ label: t('partSuccessor.replace'), entries })],
      access,
      {},
      {
        replaceWithSuccessor: (lineId: string) => {
          const found = lines.find(({ line }) => line.id === lineId)
          if (found) void replace(lineId, found.successor)
        },
      },
      () => '',
    )
    publishSelectionPaletteSection(items.length > 0 ? { heading: t('partSuccessor.paletteHeading'), items } : null, paletteKey)
    return () => publishSelectionPaletteSection(null, paletteKey)
  }, [access, lines, paletteKey, replace, t])

  return null
}

/** Cmd+K: "Durch Nachfolger ersetzen", one entry per superseded part line of the order (AUT-4058). */
export function SuccessorPalette({ order, enabled, paletteKey }: SuccessorPaletteProps) {
  const hasStockPart = order?.tasks?.some((task) => task.lineItems?.some((line) => line.type === 'PART' && line.catalogItemId))
  const successors = usePartSuccessors(order?.id, enabled && !!hasStockPart)
  if (!enabled || !order || successors.size === 0) return null
  return <Publisher order={order} successors={successors} paletteKey={paletteKey} />
}
