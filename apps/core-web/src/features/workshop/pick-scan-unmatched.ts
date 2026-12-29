import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { lookupPickScanCode } from '@/api/workshop'
import { compactSearchText } from '@/lib/search-normalize'
import type { PickScanMessage, ResolveUnmatchedScan } from './pick-scan'

/** The totes of the drawer, so a scanned tote label selects one. */
export interface PickScanTotes {
  list: ReadonlyArray<{ id: string; code: string }>
  /** Holding order number per occupied tote id. */
  occupiedBy: ReadonlyMap<string, string>
  /** Tote the order is already linked to; it cannot be changed. */
  assignedId: string | null
  select: (toteId: string) => void
}

export type PickScanToteResult =
  | { kind: 'selected'; id: string; code: string }
  | { kind: 'occupied'; code: string; order: string }
  | { kind: 'assigned'; code: string }

/** Null when the code is no tote label. */
export function resolveToteScan(
  totes: Omit<PickScanTotes, 'select'>,
  code: string,
): PickScanToteResult | null {
  const compact = compactSearchText(code)
  const tote = totes.list.find((entry) => compact && compactSearchText(entry.code) === compact)
  if (!tote) return null
  if (totes.assignedId && totes.assignedId !== tote.id) {
    const assigned = totes.list.find((entry) => entry.id === totes.assignedId)
    return { kind: 'assigned', code: assigned?.code ?? '' }
  }
  const order = totes.occupiedBy.get(tote.id)
  if (order && !totes.assignedId) return { kind: 'occupied', code: tote.code, order }
  return { kind: 'selected', id: tote.id, code: tote.code }
}

/** A code no line matches: a tote label first, else the server says whether it is a foreign part or unknown. */
export function usePickScanUnmatched(orderId: string | null, totes: PickScanTotes): ResolveUnmatchedScan {
  const { t } = useTranslation('workshop')
  return useCallback(
    (code: string) => {
      const tote = resolveToteScan(totes, code)
      if (tote?.kind === 'selected') {
        totes.select(tote.id)
        return { ok: true, text: t('pick.drawer.scanToteSelected', { code: tote.code }) }
      }
      if (tote?.kind === 'occupied') {
        return { ok: false, text: t('pick.drawer.scanToteOccupied', { code: tote.code, order: tote.order }) }
      }
      if (tote) return { ok: false, text: t('pick.drawer.scanToteAssigned', { code: tote.code }) }
      if (!orderId) return { ok: false, text: t('pick.drawer.scanUnknown', { code }) }
      return lookupPickScanCode(orderId, code).then(
        ({ part }): PickScanMessage => ({
          ok: false,
          text: part
            ? t('pick.drawer.scanForeign', { part: [part.name, part.brand].filter(Boolean).join(' – ') })
            : t('pick.drawer.scanUnknown', { code }),
        }),
        (): PickScanMessage => ({ ok: false, text: t('pick.drawer.scanLookupFailed', { code }) }),
      )
    },
    [orderId, totes, t],
  )
}
