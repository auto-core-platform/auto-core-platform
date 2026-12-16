import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAuthSession } from '@/api/auth-session'
import { useInventory } from '@/api/inventory'
import { useLocations } from '@/api/locations'
import { useMySites, useSiteDirectory } from '@/api/sites'
import { buildMemberSiteIdSet, canSuggestSourceBin, resolveDefaultToSiteId } from './stock-transfer-permissions'
import { useTransferPartStock } from './useTransferPartStock'
import type { DraftLine } from './stock-transfer-create-parts'
import { EMPTY_TRANSFER_CONTEXT, type TransferContextDraft } from './stock-transfer-context-fields'

/** Optional start values, e.g. from the item detail: source site and one part with its quantity. */
export type StockTransferCreatePrefill = {
  fromSiteId: string
  part: { id: string; sku: string; name: string; unit?: string }
  quantity: string
}

function initialDraft(prefill?: StockTransferCreatePrefill): { fromSiteId: string; lines: DraftLine[] } {
  if (!prefill) return { fromSiteId: '', lines: [] }
  const { part, quantity } = prefill
  return {
    fromSiteId: prefill.fromSiteId,
    lines: [{ catalogItemId: part.id, sku: part.sku, name: part.name, unit: part.unit, requestedQty: quantity }],
  }
}

/** From/to site state: destination follows the default, a two-site setup preselects the other site as source. */
function useTransferSiteState(open: boolean, initialFromSiteId: string, defaultToSiteId: string, directoryIds: string[]) {
  const [fromSiteId, setFromSiteId] = useState(initialFromSiteId)
  const [toSiteId, setToSiteId] = useState(defaultToSiteId)
  const otherSiteId = defaultToSiteId && directoryIds.length === 2 ? directoryIds.find((id) => id !== defaultToSiteId) : undefined

  useEffect(() => {
    if (open) setToSiteId(defaultToSiteId)
  }, [open, defaultToSiteId])

  useEffect(() => {
    if (open && !fromSiteId && otherSiteId) setFromSiteId(otherSiteId)
  }, [open, fromSiteId, otherSiteId])

  const swapSites = () => {
    setFromSiteId(toSiteId)
    setToSiteId(fromSiteId)
  }

  return { fromSiteId, setFromSiteId, toSiteId, setToSiteId, swapSites }
}

/** Sites, part search and draft lines of the new stock transfer dialog. */
export function useStockTransferCreateForm(open: boolean, prefill?: StockTransferCreatePrefill) {
  const { t } = useTranslation(['inventory', 'common'])
  const sessionQuery = useAuthSession()
  const { data: mySites = [] } = useMySites(open)
  const { data: siteDirectory = [] } = useSiteDirectory(open)

  const memberSiteIds = useMemo(() => buildMemberSiteIdSet(mySites.map((site) => site.id)), [mySites])
  const defaultToSiteId = resolveDefaultToSiteId(
    siteDirectory.map((site) => site.id),
    sessionQuery.data?.activeSiteId,
    mySites.map((site) => site.id),
  )

  const { fromSiteId, setFromSiteId, toSiteId, setToSiteId, swapSites } = useTransferSiteState(
    open,
    initialDraft(prefill).fromSiteId,
    defaultToSiteId,
    siteDirectory.map((site) => site.id),
  )
  const [searchQuery, setSearchQuery] = useState('')
  const [focusLineId, setFocusLineId] = useState<string | null>(null)
  const [lines, setLines] = useState<DraftLine[]>(() => initialDraft(prefill).lines)
  const [context, setContext] = useState<TransferContextDraft>(EMPTY_TRANSFER_CONTEXT)

  const showSourceBin = canSuggestSourceBin(fromSiteId, memberSiteIds)
  const { data: locations = [] } = useLocations({ enabled: open && showSourceBin })
  const { data: inventoryResponse, isFetching: isSearchingInventory } = useInventory(
    { search: searchQuery, pageSize: 8 },
    { enabled: open && searchQuery.trim().length > 0 },
  )

  const partStock = useTransferPartStock(open, fromSiteId, toSiteId, inventoryResponse?.data, lines)

  const reset = () => {
    const initial = initialDraft(prefill)
    setFromSiteId(initial.fromSiteId)
    setToSiteId(defaultToSiteId)
    setSearchQuery('')
    setLines(initial.lines)
    setContext(EMPTY_TRANSFER_CONTEXT)
  }

  const addLine = (item: { id: string; sku: string; name: string; unit?: string }) => {
    if (lines.some((line) => line.catalogItemId === item.id)) {
      toast.error(t('inventory:stockTransfers.create.partAlreadyAdded'))
      setSearchQuery('')
      return
    }
    setLines((current) => [
      ...current,
      { catalogItemId: item.id, sku: item.sku, name: item.name, unit: item.unit, requestedQty: '1' },
    ])
    setSearchQuery('')
    setFocusLineId(item.id)
  }

  const updateLine = (catalogItemId: string, patch: Partial<DraftLine>) =>
    setLines((current) => current.map((entry) => (entry.catalogItemId === catalogItemId ? { ...entry, ...patch } : entry)))

  return {
    fromSiteId,
    setFromSiteId,
    toSiteId,
    setToSiteId,
    searchQuery,
    setSearchQuery,
    lines,
    context,
    updateContext: (patch: Partial<TransferContextDraft>) => setContext((current) => ({ ...current, ...patch })),
    focusLineId,
    clearFocusLine: () => setFocusLineId(null),
    addLine,
    updateLine,
    reset,
    swapSites,
    showSourceBin,
    sourceBins: locations.filter((location) => location.type === 'bin'),
    inventoryResults: partStock.sortedResults,
    sourceResultAvailable: partStock.sourceResultAvailable,
    destResultAvailable: partStock.destResultAvailable,
    sourceLineAvailable: partStock.sourceLineAvailable,
    isSearchingInventory,
    sites: siteDirectory,
  }
}
