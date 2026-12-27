import * as React from 'react'
import { useTranslation } from 'react-i18next'
import type { StorageLocation } from '@/api/locations'
import { publishSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import { createStorageLocationPrintLabelAction } from '@/features/actions/storage-location-actions'
import { hasBinLabel } from './location-row-actions'

function labelledBins(locations: readonly StorageLocation[]): StorageLocation[] {
  return locations.flatMap((location) => [
    ...(hasBinLabel(location) ? [location] : []),
    ...labelledBins(location.children ?? []),
  ])
}

/** Cmd+K parity of the bin label button: one entry that lists every bin, also found by typing a bin code. */
export function useBinLabelPalette(tree: readonly StorageLocation[] | undefined, printLabel: (bin: StorageLocation) => void) {
  const { t } = useTranslation('settings')
  React.useEffect(() => {
    const bins = labelledBins(tree ?? [])
    if (bins.length === 0) return
    const action = createStorageLocationPrintLabelAction(t)
    const description = t('tabs.locations')
    const item = {
      id: action.id,
      label: action.label,
      icon: action.icon,
      description,
      keywords: bins.map((bin) => `${bin.code} ${bin.name}`).join(' '),
      onSelect: () => undefined,
      children: bins.map((bin) => ({
        id: `${action.id}:${bin.id}`,
        label: `${bin.code} — ${bin.name}`,
        description,
        onSelect: () => void action.run(bin, { printLabel }),
      })),
    }
    publishSelectionPaletteSection({ heading: description, items: [item] }, 'storage-locations')
    return () => publishSelectionPaletteSection(null, 'storage-locations')
  }, [tree, printLabel, t])
}
