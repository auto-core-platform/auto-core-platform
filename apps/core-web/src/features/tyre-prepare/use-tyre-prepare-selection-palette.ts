import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'

import type { TyrePrepareItem } from '@/api/tyre-prepare'
import { useAccess } from '@/access/use-access'
import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { publishSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import { createTyrePrepareActions } from '@/features/actions/workshop-command-actions'

/** Cmd+K offers "Als bereitgestellt markieren" / "Bereitstellung zurücknehmen" for the selected row, with the row button's own toggle. */
export function useTyrePrepareSelectionPalette(selected: TyrePrepareItem | null, toggle: (item: TyrePrepareItem) => void | Promise<void>) {
  const { t } = useTranslation('inventory')
  const access = useAccess()
  // The toggle is rebuilt on every render; the palette entries always call the latest one.
  const toggleRef = useRef(toggle)
  useEffect(() => {
    toggleRef.current = toggle
  })

  useEffect(() => {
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
    publishSelectionPaletteSection(items.length > 0 ? { heading: t('tyreStorage.prepare.title'), items } : null)
    return () => publishSelectionPaletteSection(null)
  }, [selected, access, t])
}
