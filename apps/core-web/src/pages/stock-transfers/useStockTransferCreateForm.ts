import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAuthSession } from '@/api/auth-session'
import { useInventory } from '@/api/inventory'
import { useLocations } from '@/api/locations'
import { registerUnsavedGuard } from '@/lib/unsaved-input'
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
  /** Workshop order the transfer is for, with the date the part is needed by. */
  context?: TransferContextDraft
  workshopOrder?: { id: string; number: string }
}

/** What the user entered in the dialog: kept with a create request so "Bearbeiten" can put it back. */
export type StockTransferCreateDraft = {
  fromSiteId: string
  toSiteId: string
  lines: DraftLine[]
  context: TransferContextDraft
}

function initialDraft(prefill?: StockTransferCreatePrefill): Omit<StockTransferCreateDraft, 'toSiteId'> {
  if (!prefill) return { fromSiteId: '', lines: [], context: EMPTY_TRANSFER_CONTEXT }
  const { part, quantity } = prefill
  return {
    fromSiteId: prefill.fromSiteId,
    context: prefill.context ?? EMPTY_TRANSFER_CONTEXT,
    lines: [{ catalogItemId: part.id, sku: part.sku, name: part.name, unit: part.unit, requestedQty: quantity }],
  }
}

/** From/to site state: destination follows the default, a two-site setup preselects the other site as source. */
function useTransferSiteState(open: boolean, initialFromSiteId: string, defaultToSiteId: string, directoryIds: string[]) {
  const [fromSiteId, setFromSiteId] = useState(initialFromSiteId)
  const [toSiteId, setToSiteId] = useState(defaultToSiteId)
  /** A reopened draft keeps its destination; the late-loading default must not replace it. */
  const keepDestination = useRef(false)
  const otherSiteId = defaultToSiteId && directoryIds.length === 2 ? directoryIds.find((id) => id !== defaultToSiteId) : undefined

  useEffect(() => {
    if (open && !keepDestination.current) setToSiteId(defaultToSiteId)
  }, [open, defaultToSiteId])

  useEffect(() => {
    if (open && !fromSiteId && otherSiteId) setFromSiteId(otherSiteId)
  }, [open, fromSiteId, otherSiteId])

  const swapSites = () => {
    setFromSiteId(toSiteId)
    setToSiteId(fromSiteId)
  }

  const restoreSites = useCallback((from: string, to: string) => {
    keepDestination.current = true
    setFromSiteId(from)
    setToSiteId(to)
  }, [])
  const forgetRestoredSites = () => {
    keepDestination.current = false
  }

  return { fromSiteId, setFromSiteId, toSiteId, setToSiteId, swapSites, restoreSites, forgetRestoredSites }
}

function useRestoreTransferDraft(
  restoreSites: (from: string, to: string) => void,
  setSearchQuery: (query: string) => void,
  setLines: (lines: DraftLine[]) => void,
  setContext: (context: TransferContextDraft) => void,
) {
  return useCallback(
    (draft: StockTransferCreateDraft) => {
      restoreSites(draft.fromSiteId, draft.toSiteId)
      setSearchQuery('')
      setLines(draft.lines)
      setContext(draft.context)
    },
    [restoreSites, setSearchQuery, setLines, setContext],
  )
}

/** The draft lines of the dialog and the line whose quantity gets the focus after adding a part. */
function useTransferDraftLines(initialLines: DraftLine[], setSearchQuery: (query: string) => void) {
  const { t } = useTranslation(['inventory'])
  const [focusLineId, setFocusLineId] = useState<string | null>(null)
  const [lines, setLines] = useState<DraftLine[]>(() => initialLines)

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

  return { lines, setLines, focusLineId, clearFocusLine: () => setFocusLineId(null), addLine, updateLine }
}

/** AUT-3221: picked parts live in state, not in a typed field, so the open dialog reports them itself. */
function useUnsavedDraftGuard(open: boolean, lineCount: number) {
  const hasDraft = open && lineCount > 0
  useEffect(() => {
    if (hasDraft) return registerUnsavedGuard(() => true)
  }, [hasDraft])
}

/** Sites, part search and draft lines of the new stock transfer dialog. */
export function useStockTransferCreateForm(open: boolean, prefill?: StockTransferCreatePrefill) {
  const sessionQuery = useAuthSession()
  const { data: mySites = [] } = useMySites(open)
  const { data: siteDirectory = [] } = useSiteDirectory(open)

  const memberSiteIds = useMemo(() => buildMemberSiteIdSet(mySites.map((site) => site.id)), [mySites])
  const defaultToSiteId = resolveDefaultToSiteId(
    siteDirectory.map((site) => site.id),
    sessionQuery.data?.activeSiteId,
    mySites.map((site) => site.id),
  )

  const { fromSiteId, setFromSiteId, toSiteId, setToSiteId, swapSites, restoreSites, forgetRestoredSites } = useTransferSiteState(
    open,
    initialDraft(prefill).fromSiteId,
    defaultToSiteId,
    siteDirectory.map((site) => site.id),
  )
  const [searchQuery, setSearchQuery] = useState('')
  const { lines, setLines, focusLineId, clearFocusLine, addLine, updateLine } = useTransferDraftLines(initialDraft(prefill).lines, setSearchQuery)
  const [context, setContext] = useState<TransferContextDraft>(() => initialDraft(prefill).context)
  useUnsavedDraftGuard(open, lines.length)

  const showSourceBin = canSuggestSourceBin(fromSiteId, memberSiteIds)
  const { data: locations = [] } = useLocations({ enabled: open && showSourceBin })
  const { data: inventoryResponse, isFetching: isSearchingInventory } = useInventory(
    { search: searchQuery, pageSize: 8 },
    { enabled: open && searchQuery.trim().length > 0 },
  )

  const partStock = useTransferPartStock(open, fromSiteId, toSiteId, inventoryResponse?.data, lines)

  const reset = () => {
    forgetRestoredSites()
    const initial = initialDraft(prefill)
    setFromSiteId(initial.fromSiteId)
    setToSiteId(defaultToSiteId)
    setSearchQuery('')
    setLines(initial.lines)
    setContext(initial.context)
  }

  /** Takes a refused request back: sites, lines and context as entered. */
  const restore = useRestoreTransferDraft(restoreSites, setSearchQuery, setLines, setContext)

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
    clearFocusLine,
    addLine,
    updateLine,
    reset,
    restore,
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
