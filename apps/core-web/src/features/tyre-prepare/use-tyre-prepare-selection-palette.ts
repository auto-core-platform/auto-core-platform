import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'

import type { TyrePrepareItem } from '@/api/tyre-prepare'
import { useAccess } from '@/access/use-access'
import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import { publishSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { createTyrePrepareActions } from '@/features/actions/workshop-command-actions'

/** Cmd+K offers "Als bereitgestellt markieren" / "Bereitstellung zurücknehmen" for the selected row, with the row button's own toggle. */
export function useTyrePrepareSelectionPalette(selected: TyrePrepareItem | null, toggle: (item: TyrePrepareItem) => void | Promise<void>) {
  const { t } = useTranslation('inventory')
  const access = useAccess()

  useEffect(() => {
    if (!selected) {
      publishSelectionPaletteSection(null)
      return
    }
    const items = mapRegistryActionsToPalette(
      createTyrePrepareActions(t).filter((action) => action.id !== ENTITY_ACTION_IDS.workshopTyrePreparePrint),
      access,
      { prepared: selected.prepared },
      { toggle: () => toggle(selected) },
      () => `${selected.plate ?? selected.orderNumber} · ${selected.setLabel}`,
    )
    publishSelectionPaletteSection(items.length > 0 ? { heading: t('tyreStorage.prepare.title'), items } : null)
    return () => publishSelectionPaletteSection(null)
  })
}
