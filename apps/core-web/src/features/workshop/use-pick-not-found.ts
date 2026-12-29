import { useCallback, useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { WorkshopPickAvailabilityBin, WorkshopPickAvailabilityLine } from '@/api/workshop'
import { mapRegistryActionsToPalette } from '@/components/global-search/global-search-context-actions'
import { publishSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import { createWorkshopPartLineNotFoundAction } from '@/features/actions/workshop-part-request-actions'
import { findChosenBin } from './pick-bins'
import { formatPickLocation } from './pick-availability'

type PickLineRef = { workshopTaskLineItemId: string; itemNo: string; openQuantity: number }

export interface PickNotFoundTarget {
  lineId: string
  itemNo: string
  openQuantity: number
  locationId: string
  bin: string
}

/** The bin the line is picked from: the chosen one, else the suggested one. */
function findSourceBin(
  entry: WorkshopPickAvailabilityLine | undefined,
  chosenId: string | undefined,
): WorkshopPickAvailabilityBin | WorkshopPickAvailabilityLine['location'] | undefined {
  const bins = entry?.bins ?? []
  return findChosenBin(bins, chosenId) ?? bins[0] ?? entry?.location
}

function toTargets(
  lines: readonly PickLineRef[],
  availability: ReadonlyMap<string, WorkshopPickAvailabilityLine>,
  chosen: Readonly<Record<string, string>>,
): PickNotFoundTarget[] {
  return lines.flatMap((line) => {
    const lineId = line.workshopTaskLineItemId
    const bin = findSourceBin(availability.get(lineId), chosen[lineId])
    if (line.openQuantity <= 0 || !bin) return []
    return [
      {
        lineId,
        itemNo: line.itemNo,
        openQuantity: line.openQuantity,
        locationId: bin.id,
        bin: formatPickLocation(bin) as string,
      },
    ]
  })
}

/**
 * "Nicht gefunden" (AUT-4108): which lines offer it, and the one whose report is open. Also published to Cmd+K while
 * the drawer is open.
 */
export function usePickNotFound(
  isOpen: boolean,
  isPickEligible: boolean,
  lines: readonly PickLineRef[],
  availability: ReadonlyMap<string, WorkshopPickAvailabilityLine>,
  chosen: Readonly<Record<string, string>>,
) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const [target, setTarget] = useState<PickNotFoundTarget | null>(null)
  const targets = useMemo(
    () => (isPickEligible ? toTargets(lines, availability, chosen) : []),
    [isPickEligible, lines, availability, chosen],
  )
  const report = useCallback(
    (lineId: string) => setTarget(targets.find((entry) => entry.lineId === lineId) ?? null),
    [targets],
  )

  useEffect(() => {
    if (!isOpen) return
    const entries = targets.map((entry) => ({ lineItemId: entry.lineId, label: entry.itemNo }))
    const items = mapRegistryActionsToPalette(
      [createWorkshopPartLineNotFoundAction({ label: t('pick.notFound.action'), entries })],
      access,
      {},
      { reportNotFound: report },
      () => '',
    )
    const heading = t('pick.drawer.paletteHeading')
    publishSelectionPaletteSection(items.length > 0 ? { heading, items } : null, 'pick-not-found')
    return () => publishSelectionPaletteSection(null, 'pick-not-found')
  }, [access, isOpen, report, t, targets])

  return {
    target,
    close: () => setTarget(null),
    /** Undefined for lines that offer no report. */
    reportFor: (lineId: string) =>
      targets.some((entry) => entry.lineId === lineId) ? () => report(lineId) : undefined,
  }
}
