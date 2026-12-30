import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import type { TyrePrepareItem, TyreShelfReturn } from '@/api/tyre-prepare'
import { useAccess } from '@/access/use-access'
import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { createTyreOutboundAssignAction } from '@/features/actions/tyre-set-row-actions'
import { publishSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import { createTyrePrepareActions } from '@/features/actions/workshop-command-actions'

/** Cmd+K offers "Als bereitgestellt markieren" / "Bereitstellung zurücknehmen" for the selected row, with the row button's own toggle. */
export function useTyrePrepareSelectionPalette(
  selected: TyrePrepareItem | null,
  toggle: (item: TyrePrepareItem) => void | Promise<void>,
  assign: (item: TyrePrepareItem) => void,
  /** AUT-4198: the selected "Zurück ins Regal" row and its "Erledigt". */
  selectedReturn: TyreShelfReturn | null,
  done: (entry: TyreShelfReturn) => void,
) {
  const { t } = useTranslation('inventory')
  const access = useAccess()
  const navigate = useNavigate()
  // The toggle is rebuilt on every render; the palette entries always call the latest one.
  const toggleRef = useRef(toggle)
  const assignRef = useRef(assign)
  const doneRef = useRef(done)
  useEffect(() => {
    doneRef.current = done
    toggleRef.current = toggle
    assignRef.current = assign
  })

  useEffect(() => {
    if (selectedReturn) {
      const returnItems = mapRegistryActionsToPalette(
        createTyrePrepareActions(t).filter((action) => action.id === ENTITY_ACTION_IDS.workshopTyrePrepareReturned),
        access,
        { prepared: true, returnDue: true },
        { toggle: () => doneRef.current(selectedReturn) },
        () => `${selectedReturn.plate ?? selectedReturn.orderNumber} · ${selectedReturn.setLabel}`,
      )
      publishSelectionPaletteSection(returnItems.length > 0 ? { heading: t('tyreStorage.prepare.title'), items: returnItems } : null)
      return () => publishSelectionPaletteSection(null)
    }
    if (!selected) {
      publishSelectionPaletteSection(null)
      return
    }
    const items = mapRegistryActionsToPalette(
      createTyrePrepareActions(t).filter((action) => action.id !== ENTITY_ACTION_IDS.workshopTyrePreparePrint),
      access,
      { prepared: selected.prepared },
      { toggle: () => toggleRef.current(selected) },
      () => `${selected.plate ?? selected.orderNumber} · ${selected.setLabel}`,
    )
    if (selected.needsSetChoice) {
      items.push(
        ...mapRegistryActionsToPalette(
          [createTyreOutboundAssignAction(t('tyreStorage.prepare.chooseSet'))],
          access,
          { orderId: selected.workshopOrderId, bookable: selected.setAssignable },
          { navigate, page: { run: () => assignRef.current(selected) } },
          () => `${selected.plate ?? selected.orderNumber} · ${selected.setLabel}`,
        ),
      )
    }
    publishSelectionPaletteSection(items.length > 0 ? { heading: t('tyreStorage.prepare.title'), items } : null)
    return () => publishSelectionPaletteSection(null)
  }, [selected, selectedReturn, access, t, navigate])
}
