import { useEffect, useMemo, useRef, useState } from 'react'
import { getLegalEntityChoice, setLegalEntityChoice, useLegalEntityChoice } from '../legal-entity-choice'
import { usePostingLock } from '@/api/usePostingLock'
import { format } from 'date-fns'
import { toast } from 'sonner'
import { generateId } from '@/lib/id'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useInventory } from '@/api/inventory'
import { usePartsWithCosts } from '@/api/purchase-part-costs'
import type { CreatePurchaseInvoiceDto, InventoryItem, PurchaseInvoice } from '@/api/types'
import {
  useCreatePurchaseInvoice,
  useDeletePurchaseInvoiceLine,
  usePostPurchaseInvoice,
  useReturnPurchaseInvoice,
  type DifferenceChoice,
  useUpdatePurchaseInvoice,
} from '@/api/usePurchaseInvoices'
import { useVendor } from '@/api/vendors'
import { usePurchaseTaxPolicy } from './usePurchaseTaxPolicy'
import { getErrorCode, getErrorMessage, getLockAwareErrorMessage } from '@/lib/error-utils'
import { getSaveErrorMessage } from '@/lib/save-error-message'
import { i18n } from '@/lib/i18n'
import {
  appendFreeTextLine,
  applyBillLineUpdates,
  buildInvoiceItems,
  hasMissingUnitCost,
  hasUnreadableAmount,
  isUnreadableUnitCost,
  isDueBeforeInvoiceDate,
  purchaseCostOf,
  billTotals,
  taxDefaultsForVendor,
  type LineTaxDefaults,
  mapInvoiceLinesToBillLines,
  calculateTotalDifference,
  formatDocumentTotalInput,
  parseDocumentTotal,
  toLocalDateIsoString,
} from '../bill-utils'
import { invoiceDateIssue } from '../date-plausibility'
import { parseLineQuantity, signedLineErrorKey, type SignedLineErrorKey } from '../bill-line-signs'
import { billPostFlags, type BillPostFlags } from '../post-rounding'
import { useSimilarBillConfirm } from './useSimilarBillConfirm'
import { autoUploadPages } from '../document-file'
import { useBillDocumentDraft } from './useBillDocumentDraft'
import type { BillLine, PurchaseBillSnapshot, StagedBillItem } from '../types'
import { billFormSkonto, computeDueDate, type SavedBillSkonto, type VendorPaymentTerms } from '../payment-terms'
import { usePurchaseBillAutosave } from './usePurchaseBillAutosave'
import { uploadNewPurchaseInvoiceDocument } from '@/api/purchase-invoice-document'
import { deliveryOffer, type DeliveredGoods } from '../delivered-until'
import { useBillReceipts, useReceiptPicker } from './useBillReceipts'
import { useBillVersion } from './useBillVersion'
import { billConflictOf } from '../bill-conflict'
import { usePresetReceipt } from './usePresetReceipt'
import { useVendorTermsLoader, type LoadVendorTerms } from './useVendorTermsLoader'
import { useBillDueDate } from './useBillDueDate'

/** What follows the submit: open the post dialog of the new draft, or start the next bill (AUT-3261). */
export type PurchaseBillAfterSubmit = 'post' | 'next'

export type PurchaseBillFormProps = {
  initialData?: PurchaseInvoice
  /** Vendor preselected on a new bill (e.g. from the vendor detail page). */
  initialVendorId?: string
  /** Purchase order whose open receipts are preselected on a new bill. */
  initialReceiptId?: string
  /** Invoice date of a new bill, carried over by "post and next" (AUT-3261). */
  initialInvoiceDate?: string
  onSuccess: (invoice: PurchaseInvoice, after?: PurchaseBillAfterSubmit) => void
  onCancel: () => void
  /** AUT-3262: a complete new bill is saved as a draft by itself; without this the form never does that. */
  onDraftCreated?: (invoice: PurchaseInvoice) => void
  /** AUT-3259: mounts the form again with the stored bill after a save conflict. */
  onReload?: () => void
}

function resolveInitialVendorId(savedVendorId?: string, presetVendorId?: string) {
  return savedVendorId ?? presetVendorId ?? ''
}

function formatDateField(value: string | undefined, fallback: () => string) {
  return value ? format(new Date(value), 'yyyy-MM-dd') : fallback()
}

export type PurchaseBillFormErrorKey =
  | 'purchaseBills.form.vendorRequired'
  | 'purchaseBills.form.vendorInvoiceNumberRequired'
  | 'purchaseBills.form.atLeastOneLine'
  | 'purchaseBills.form.unitCostRequired'
  | 'purchaseBills.form.dueBeforeInvoiceDate'
  | 'purchaseBills.form.invoiceDateOutOfRange'
  | 'purchaseBills.form.amountUnreadableBlocked'
  | SignedLineErrorKey

export function validatePurchaseBillForm(
  vendorId: string,
  vendorInvoiceNumber: string,
  linesCount: number,
  hasMissingUnitCost = false,
  dates?: { invoiceDate: string; dueDate: string },
  hasUnreadableAmount = false,
): { valid: boolean; errorKey?: PurchaseBillFormErrorKey } {
  if (!vendorId) {
    return { valid: false, errorKey: 'purchaseBills.form.vendorRequired' }
  }
  if (!vendorInvoiceNumber.trim()) {
    return { valid: false, errorKey: 'purchaseBills.form.vendorInvoiceNumberRequired' }
  }
  if (dates && invoiceDateIssue(dates.invoiceDate) === 'outOfRange') {
    return { valid: false, errorKey: 'purchaseBills.form.invoiceDateOutOfRange' }
  }
  if (dates && isDueBeforeInvoiceDate(dates.invoiceDate, dates.dueDate)) {
    return { valid: false, errorKey: 'purchaseBills.form.dueBeforeInvoiceDate' }
  }
  if (linesCount === 0) {
    return { valid: false, errorKey: 'purchaseBills.form.atLeastOneLine' }
  }
  if (hasUnreadableAmount) {
    return { valid: false, errorKey: 'purchaseBills.form.amountUnreadableBlocked' }
  }
  if (hasMissingUnitCost) {
    return { valid: false, errorKey: 'purchaseBills.form.unitCostRequired' }
  }
  return { valid: true }
}

export type PurchaseBillRequiredErrors = {
  vendor?: PurchaseBillFormErrorKey
  number?: PurchaseBillFormErrorKey
  lines?: PurchaseBillFormErrorKey
}

/** AUT-1546: all missing required fields at once, so they can be marked at the field. */
export function getRequiredFieldErrors(
  vendorId: string,
  vendorInvoiceNumber: string,
  linesCount: number,
): PurchaseBillRequiredErrors {
  return {
    ...(vendorId ? {} : { vendor: 'purchaseBills.form.vendorRequired' as const }),
    ...(vendorInvoiceNumber.trim()
      ? {}
      : { number: 'purchaseBills.form.vendorInvoiceNumberRequired' as const }),
    ...(linesCount > 0 ? {} : { lines: 'purchaseBills.form.atLeastOneLine' as const }),
  }
}

const REQUIRED_FIELD_FOCUS_IDS = {
  vendor: 'vendor-combobox',
  number: 'vendorInvoiceNumber',
  lines: 'bill-item-search',
} as const

function focusFirstRequiredField(errors: PurchaseBillRequiredErrors) {
  const first = (['vendor', 'number', 'lines'] as const).find((key) => errors[key])
  if (!first) return
  requestAnimationFrame(() => document.getElementById(REQUIRED_FIELD_FOCUS_IDS[first])?.focus())
}

function useRequiredFieldErrors(vendorId: string, vendorInvoiceNumber: string, linesCount: number) {
  const [submitAttempted, setSubmitAttempted] = useState(false)
  const errors = getRequiredFieldErrors(vendorId, vendorInvoiceNumber, linesCount)
  return {
    requiredErrors: submitAttempted ? errors : {},
    handleInvalid: () => {
      setSubmitAttempted(true)
      focusFirstRequiredField(errors)
    },
  }
}

function isRequiredFieldError(key: PurchaseBillFormErrorKey) {
  return (
    key === 'purchaseBills.form.vendorRequired' ||
    key === 'purchaseBills.form.vendorInvoiceNumberRequired' ||
    key === 'purchaseBills.form.atLeastOneLine'
  )
}

type ReceiptItem = DeliveredGoods & {
  purchaseOrderId: string
  purchaseOrderNumber: string
  catalogItemId: string
  purchaseOrderItemId: string
  catalogItemName: string
  quantityAwaited?: number
  lastUnitCost: number | null
  priceEstimated?: boolean
  unit: string
}

function appendReceiptItems(
  currentLines: BillLine[],
  items: ReceiptItem[],
  quantityOf: (item: ReceiptItem) => number,
  taxDefaults: LineTaxDefaults,
): BillLine[] {
  const existingIds = new Set(currentLines.map((line) => line.purchaseOrderItemId).filter(Boolean))
  const added = items
    .filter((item) => quantityOf(item) > 0 && !existingIds.has(item.purchaseOrderItemId))
    // An estimate is not a price of the order: the field stays empty so the bill's price is typed in.
    .map((item) => ({ ...item, lastUnitCost: item.priceEstimated ? null : item.lastUnitCost }))
    .map((item) => ({
      tempId: generateId(),
      source: 'receipt' as const,
      receiptId: item.purchaseOrderId,
      receiptNumber: item.purchaseOrderNumber,
      catalogItemId: item.catalogItemId,
      purchaseOrderItemId: item.purchaseOrderItemId,
      description: item.catalogItemName,
      quantity: quantityOf(item),
      // Unpriced order line: price must be typed in (field stays empty), no price check against it.
      unitCost: item.lastUnitCost ?? 0,
      orderUnitCost: item.lastUnitCost ?? undefined,
      ...taxDefaults,
    }))
  return [...currentLines, ...added]
}

/** Lines of an order with nothing delivered and unbilled on the order line (AUT-4594). */
export function awaitedOnly(items: ReceiptItem[], receiptId: string): ReceiptItem[] {
  return items.filter(
    (item) => item.purchaseOrderId === receiptId && item.quantityPending <= 0 && (item.quantityAwaited ?? 0) > 0,
  )
}

/** The unbilled lines of an order delivered up to `until`; before its first delivery the ordered ones (AUT-4594). */
export function addReceiptLines(
  currentLines: BillLine[],
  receiptId: string,
  unbilledItems: ReceiptItem[],
  taxDefaults: LineTaxDefaults,
  until = '',
): BillLine[] {
  const own = unbilledItems.filter((item) => item.purchaseOrderId === receiptId)
  const delivered = own.some((item) => item.quantityPending > 0)
  return appendReceiptItems(
    currentLines,
    own,
    (item) => (delivered ? deliveryOffer(item, until).quantity : (item.quantityAwaited ?? 0)),
    taxDefaults,
  )
}

/** Lines of an order whose offer has no delivery day: "take all" leaves them out (AUT-4880). */
export function undatedOnly(items: ReceiptItem[], receiptId: string, until: string): ReceiptItem[] {
  return items.filter((item) => {
    if (item.purchaseOrderId !== receiptId) return false
    const offer = deliveryOffer(item, until)
    return offer.hasUndated && offer.dated === 0
  })
}

/** Adds the items that have no line yet, or removes the lines of all of them. */
function toggleItemLines(
  currentLines: BillLine[],
  items: ReceiptItem[],
  quantityOf: (item: ReceiptItem) => number,
  taxDefaults: LineTaxDefaults,
  checked: boolean,
): BillLine[] {
  if (checked) return appendReceiptItems(currentLines, items, quantityOf, taxDefaults)
  const ids = new Set(items.map((item) => item.purchaseOrderItemId))
  return currentLines.filter((line) => !line.purchaseOrderItemId || !ids.has(line.purchaseOrderItemId))
}

/** Adds or removes the not yet delivered lines of an order that also has delivered ones. */
export function toggleAwaitedReceiptLines(
  currentLines: BillLine[],
  receiptId: string,
  unbilledItems: ReceiptItem[],
  taxDefaults: LineTaxDefaults,
  checked: boolean,
): BillLine[] {
  const awaited = awaitedOnly(unbilledItems, receiptId)
  return toggleItemLines(currentLines, awaited, (item) => item.quantityAwaited ?? 0, taxDefaults, checked)
}

export function removeReceiptLines(
  currentLines: BillLine[],
  receiptId: string,
): BillLine[] {
  return currentLines.filter((line) => line.receiptId !== receiptId)
}

/** Merging a part again only fills a missing cost, together with the field text; unreadable text stays to be corrected. */
function stagedCostUpdates(line: BillLine, stagedCost: number): Partial<BillLine> {
  if (line.unitCost > 0 || isUnreadableUnitCost(line.unitCostText)) return {}
  return { unitCost: stagedCost, unitCostText: undefined }
}

export function addOrMergeStagedItem(
  currentLines: BillLine[],
  stagedItem: StagedBillItem,
  qty: number,
  taxDefaults: LineTaxDefaults,
): BillLine[] {
  const existingManualLineIndex = currentLines.findIndex(
    (line) =>
      line.source === 'manual' &&
      !line.purchaseOrderItemId &&
      !(line.quantity < 0) &&
      line.catalogItemId === stagedItem.id,
  )

  if (existingManualLineIndex >= 0) {
    const next = [...currentLines]
    next[existingManualLineIndex] = {
      ...next[existingManualLineIndex],
      quantity: next[existingManualLineIndex].quantity + qty,
      quantityText: undefined,
      ...stagedCostUpdates(next[existingManualLineIndex], stagedItem.unitCost),
    }
    return next
  }

  return [
    ...currentLines,
    {
      tempId: generateId(),
      source: 'manual',
      catalogItemId: stagedItem.id,
      description: `${stagedItem.sku} · ${stagedItem.name}`,
      quantity: qty,
      unitCost: stagedItem.unitCost,
      ...taxDefaults,
    },
  ]
}

export function buildPurchaseInvoiceMutationPayload(
  vendorId: string,
  vendorInvoiceNumber: string,
  invoiceDate: string,
  dueDate: string,
  lines: BillLine[],
  documentTotal: string,
  vendorTerms?: VendorPaymentTerms | null,
  savedSkonto?: SavedBillSkonto,
  postingDate: string | null = null,
) {
  const skonto = billFormSkonto(savedSkonto, { vendorId, invoiceDate }, vendorTerms, 0)
  const legalEntityId = getLegalEntityChoice()
  return {
    ...(legalEntityId ? { legalEntityId } : {}),
    skontoDeadline: skonto?.deadline ?? null,
    skontoPercent: skonto?.percent ?? null,
    vendorId,
    vendorInvoiceNumber: vendorInvoiceNumber.trim(),
    invoiceDate: toLocalDateIsoString(invoiceDate),
    dueDate: toLocalDateIsoString(dueDate),
    postingDate,
    documentTotal: parseDocumentTotal(documentTotal),
    items: buildInvoiceItems(lines, vendorTerms?.default_cost_type),
  }
}

/** The text offered as a free line: only once the search has settled and found no article. */
export function getFreeTextCandidate(params: {
  searchQuery: string
  debouncedSearchQuery: string
  isInventoryFetching: boolean
  matchCount: number
  hasStagedItem: boolean
}): string | null {
  const text = params.searchQuery.trim()
  if (!text || params.hasStagedItem || params.isInventoryFetching || params.matchCount > 0) return null
  return text === params.debouncedSearchQuery ? text : null
}

const NO_PARTS: InventoryItem[] = []

export function usePurchaseBillQuickEntry() {
  const [searchQuery, setSearchQuery] = useState('')
  const [debouncedSearchQuery, setDebouncedSearchQuery] = useState('')
  const [newQty, setNewQty] = useState('1')
  const [stagedItem, setStagedItem] = useState<StagedBillItem | null>(null)
  const [showSuggestions, setShowSuggestions] = useState(false)

  useEffect(() => {
    const timeout = window.setTimeout(() => {
      setDebouncedSearchQuery(searchQuery.trim())
    }, 300)
    return () => window.clearTimeout(timeout)
  }, [searchQuery])

  const stagePart = (item: InventoryItem) => {
    setStagedItem({
      id: item.id,
      sku: item.sku,
      name: item.name,
      unitCost: purchaseCostOf(item),
    })
    setSearchQuery(`${item.sku} · ${item.name}`)
    setDebouncedSearchQuery('')
    setNewQty('1')
    setShowSuggestions(false)
  }

  const clearQuickEntry = () => {
    setSearchQuery('')
    setDebouncedSearchQuery('')
    setStagedItem(null)
    setNewQty('1')
    setShowSuggestions(false)
  }

  return {
    searchQuery,
    setSearchQuery,
    debouncedSearchQuery,
    setDebouncedSearchQuery,
    newQty,
    setNewQty,
    stagedItem,
    setStagedItem,
    showSuggestions,
    setShowSuggestions,
    stagePart,
    clearQuickEntry,
  }
}

function checkBillBeforeSubmit(params: {
  vendorId: string
  vendorInvoiceNumber: string
  invoiceDate: string
  dueDate: string
  documentTotal: string
  lines: BillLine[]
  onInvalid?: () => void
}): boolean {
  const result = validatePurchaseBillForm(
    params.vendorId,
    params.vendorInvoiceNumber,
    params.lines.length,
    hasMissingUnitCost(params.lines),
    { invoiceDate: params.invoiceDate, dueDate: params.dueDate },
    hasUnreadableAmount(params.documentTotal, params.lines),
  )
  const errorKey = result.errorKey ?? signedLineErrorKey(params.lines)
  if (!errorKey) return true
  // Required fields are marked at the field (AUT-1546); other errors keep the toast.
  params.onInvalid?.()
  if (!isRequiredFieldError(errorKey)) toast.error(i18n.t(errorKey, { ns: 'finance' }))
  return false
}

export async function executeCreatePurchaseBillDraft(params: {
  vendorId: string
  vendorInvoiceNumber: string
  invoiceDate: string
  dueDate: string
  postingDate?: string | null
  documentTotal: string
  lines: BillLine[]
  loadVendorTerms?: LoadVendorTerms
  createMutation: { mutateAsync: (payload: CreatePurchaseInvoiceDto) => Promise<PurchaseInvoice> }
  /** Original document staged on the new-bill form; uploaded right after the draft exists. */
  documentFiles?: File[]
  /** Called instead of `onSuccess` when the draft exists but its document upload failed. */
  onDocumentFailed?: (invoice: PurchaseInvoice) => void
  onSuccess: (invoice: PurchaseInvoice) => void
  setIsCreating: (val: boolean) => void
  onInvalid?: () => void
  /** False when the user backs out at the similar-bill warning (AUT-3253). */
  confirmSimilar?: () => Promise<boolean>
}) {
  if (!checkBillBeforeSubmit(params)) return

  try {
    params.setIsCreating(true)
    if (params.confirmSimilar && !(await params.confirmSimilar())) return
    const vendorTerms = await params.loadVendorTerms?.(params.vendorId)
    const result = await params.createMutation.mutateAsync(
      buildPurchaseInvoiceMutationPayload(
        params.vendorId,
        params.vendorInvoiceNumber,
        params.invoiceDate,
        params.dueDate,
        params.lines,
        params.documentTotal,
        vendorTerms,
        undefined,
        params.postingDate,
      ),
    )
    toast.success(i18n.t('purchaseBills.form.toast.billCreated', { ns: 'finance' }))
    let done = params.onSuccess
    if (params.documentFiles?.length) {
      await uploadNewPurchaseInvoiceDocument(result.id, params.documentFiles).catch((error: unknown) => {
        const generic = i18n.t('purchaseBills.document.toast.uploadFailed', { ns: 'finance' })
        toast.error(getErrorCode(error)?.startsWith('PURCHASE_DOCUMENT_') ? getErrorMessage(error, generic) : generic)
        done = params.onDocumentFailed ?? done
      })
    }
    done(result)
  } catch (error: unknown) {
    toast.error(i18n.t('purchaseBills.form.toast.createFailed', { ns: 'finance' }), {
      description: getErrorMessage(
        error,
        i18n.t('purchaseBills.form.toast.createFailedHint', { ns: 'finance' }),
      ),
    })
  } finally {
    params.setIsCreating(false)
  }
}

export async function executePostPurchaseBill(params: {
  initialId: string
  vendorId: string
  vendorInvoiceNumber: string
  invoiceDate: string
  dueDate: string
  postingDate?: string | null
  documentTotal: string
  acknowledgeTotalDifference: boolean
  roundToDocumentTotal?: boolean
  /** AUT-4302: why a bill is posted although it does not match its e-invoice. */
  totalDifferenceReason?: string
  /** AUT-4594: the choice per difference of the post dialog. */
  differences?: DifferenceChoice[]
  lines: BillLine[]
  loadVendorTerms?: LoadVendorTerms
  savedSkonto?: SavedBillSkonto
  updateMutation: { mutateAsync: (args: { id: string; payload: CreatePurchaseInvoiceDto; signal?: AbortSignal }) => Promise<unknown> }
  postMutation: {
    mutateAsync: (args: {
      id: string
      acknowledgeTotalDifference: boolean
      roundToDocumentTotal?: boolean
      totalDifferenceReason?: string
      differences?: DifferenceChoice[]
    }) => Promise<PurchaseInvoice>
  }
  /** Saves a waiting or running autosave first; the post below then sends the final state. */
  flush: () => Promise<boolean>
  /** The save before posting stores everything, so an earlier failed autosave is obsolete. */
  clearPendingSave: () => void
  onSuccess: (invoice: PurchaseInvoice) => void
  setIsPosting: (val: boolean) => void
  onInvalid?: () => void
}) {
  if (!checkBillBeforeSubmit(params)) return

  try {
    params.setIsPosting(true)
    await params.flush()
    const vendorTerms = await params.loadVendorTerms?.(params.vendorId)
    await params.updateMutation.mutateAsync({
      id: params.initialId,
      payload: buildPurchaseInvoiceMutationPayload(
        params.vendorId,
        params.vendorInvoiceNumber,
        params.invoiceDate,
        params.dueDate,
        params.lines,
        params.documentTotal,
        vendorTerms,
        params.savedSkonto,
        params.postingDate,
      ),
    })
    params.clearPendingSave()
    const posted = await params.postMutation.mutateAsync({
      id: params.initialId,
      acknowledgeTotalDifference: params.acknowledgeTotalDifference,
      ...(params.roundToDocumentTotal ? { roundToDocumentTotal: true } : {}),
      ...(params.totalDifferenceReason ? { totalDifferenceReason: params.totalDifferenceReason } : {}),
      ...(params.differences?.length ? { differences: params.differences } : {}),
    })
    toast.success(i18n.t('purchaseBills.form.toast.billPosted', { ns: 'finance' }))
    params.onSuccess(posted)
  } catch (error: unknown) {
    // Someone else changed or posted the bill: the form says so itself (AUT-3259).
    if (billConflictOf(error)) return
    toast.error(i18n.t('purchaseBills.form.toast.postFailed', { ns: 'finance' }), {
      description: getLockAwareErrorMessage(
        error,
        '',
        i18n.t('purchaseBills.form.toast.periodLockedHint', { ns: 'finance' }),
        (err) => getSaveErrorMessage(err),
      ),
    })
  } finally {
    params.setIsPosting(false)
  }
}

/** AUT-4594: the wrong bill goes back to the supplier. A waiting autosave runs first, none after. */
export async function executeReturnPurchaseBill(params: {
  initialId: string
  reason: string
  returnMutation: { mutateAsync: (args: { id: string; reason: string }) => Promise<PurchaseInvoice> }
  flush: () => Promise<boolean>
  /** True once a save met someone else's change (AUT-3259); the bill shown is then outdated. */
  hasConflict: () => boolean
  clearPendingSave: () => void
  onSuccess: (invoice: PurchaseInvoice) => void
  setIsPosting: (val: boolean) => void
}) {
  try {
    params.setIsPosting(true)
    await params.flush()
    // Never cancel a draft the user has not seen in its current state.
    if (params.hasConflict()) return
    params.clearPendingSave()
    const returned = await params.returnMutation.mutateAsync({ id: params.initialId, reason: params.reason })
    toast.success(i18n.t('purchaseBills.differences.returned', { ns: 'finance' }))
    params.onSuccess(returned)
  } catch (error: unknown) {
    toast.error(getErrorMessage(error, i18n.t('purchaseBills.differences.returnFailed', { ns: 'finance' })))
  } finally {
    params.setIsPosting(false)
  }
}

/** Articles of the vendor's brands first; every other hit stays findable in its own group. */
export function splitInventoryByBrand(items: InventoryItem[], vendorBrandNames: string[]) {
  const vendorBrandItems = items.filter((item) => vendorBrandNames.includes(item.brand))
  const otherItems = items.filter((item) => !vendorBrandNames.includes(item.brand))
  return { vendorBrandItems, otherItems }
}

export function usePurchaseBillVendorData(
  vendorId: string,
  initialDataId: string | undefined,
  debouncedSearchQuery: string,
  receiptFilter: string,
  savedVendorId = '',
  deliveredUntil = '',
) {
  const receipts = useBillReceipts(vendorId, initialDataId, receiptFilter, deliveredUntil)
  const { data: selectedVendor } = useVendor(vendorId || '')
  const loadVendorTerms = useVendorTermsLoader(selectedVendor)
  // The supplier the bill was saved with tells whether its due date was typed (AUT-3260).
  const { data: savedVendor } = useVendor(savedVendorId)
  const vendorBrandNames = useMemo(
    () => selectedVendor?.supportedBrands?.map((brand) => brand.name) ?? [],
    [selectedVendor?.supportedBrands],
  )
  // Without stock.read (ACCOUNTING) there is no part search: every line is a free text line (AUT-3257).
  const shouldSearchInventory = can(useAccess(), 'stock.read') && debouncedSearchQuery.length > 0
  const { data: inventoryResponse, isFetching: isInventoryFetching } = useInventory(
    {
      search: debouncedSearchQuery || undefined,
      pageSize: 100,
    },
    { enabled: shouldSearchInventory },
  )

  const { parts: hits, isLoading: isCostLoading } = usePartsWithCosts(
    'invoice',
    (shouldSearchInventory ? inventoryResponse?.data : undefined) ?? NO_PARTS,
  )
  const { vendorBrandItems: filteredInventory, otherItems: otherInventory } = useMemo(
    () => splitInventoryByBrand(hits, vendorBrandNames),
    [hits, vendorBrandNames],
  )

  return {
    selectedVendor,
    savedVendor,
    loadVendorTerms,
    ...receipts,
    filteredInventory,
    otherInventory,
    isInventoryFetching: shouldSearchInventory && (isInventoryFetching || isCostLoading),
  }
}

export function usePurchaseBillLines(params: {
  initialLines?: PurchaseInvoice['lines']
  initialDataId?: string
  isEdit: boolean
  unbilledItems: ReceiptItem[]
  stagedItem: StagedBillItem | null
  taxDefaults: LineTaxDefaults
  newQty: string
  onClearQuickEntry: () => void
  onQueueSave: (next: { lines?: BillLine[] }, immediate?: boolean) => void
  onClearPendingSave: () => void
  deleteLineMutation: ReturnType<typeof useDeletePurchaseInvoiceLine>
  /** Only deliveries up to this ISO day are offered; empty = all. */
  deliveredUntil?: string
}) {
  const {
    initialLines,
    initialDataId,
    isEdit,
    unbilledItems,
    deliveredUntil = '',
    stagedItem,
    taxDefaults,
    newQty,
    onClearQuickEntry,
    onQueueSave,
    onClearPendingSave,
    deleteLineMutation,
  } = params

  const [lines, setLines] = useState<BillLine[]>(() =>
    initialLines ? mapInvoiceLinesToBillLines(initialLines) : [],
  )

  const persistedLineIds = useMemo(
    () => new Set(initialLines?.map((line) => line.id) ?? []),
    [initialLines],
  )

  const selectedReceiptIds = useMemo(() => {
    const ids = new Set<string>()
    for (const line of lines) {
      if (line.receiptId) ids.add(line.receiptId)
    }
    return Array.from(ids)
  }, [lines])

  const toggleReceiptSelection = (receiptId: string, checked: boolean) => {
    if (checked) {
      setLines((previous) => {
        const nextLines = addReceiptLines(previous, receiptId, unbilledItems, taxDefaults, deliveredUntil)
        onQueueSave({ lines: nextLines }, true)
        return nextLines
      })
      return
    }

    setLines((previous) => {
      const nextLines = removeReceiptLines(previous, receiptId)
      onQueueSave({ lines: nextLines }, true)
      return nextLines
    })
  }

  /** AUT-4880: the dated deliveries of many orders in one change and one save; a line already on the bill stays as it is. */
  const addDeliveries = (items: ReceiptItem[]) => {
    setLines((previous) => {
      const nextLines = appendReceiptItems(previous, items, (item) => deliveryOffer(item, deliveredUntil).dated, taxDefaults)
      onQueueSave({ lines: nextLines }, true)
      return nextLines
    })
  }

  const toggleAwaitedLines = (receiptId: string, checked: boolean) => {
    setLines((previous) => {
      const nextLines = toggleAwaitedReceiptLines(previous, receiptId, unbilledItems, taxDefaults, checked)
      onQueueSave({ lines: nextLines }, true)
      return nextLines
    })
  }

  const toggleUndatedLines = (receiptId: string, checked: boolean) => {
    const undated = undatedOnly(unbilledItems, receiptId, deliveredUntil)
    setLines((previous) => {
      const nextLines = toggleItemLines(previous, undated, (item) => deliveryOffer(item, deliveredUntil).quantity, taxDefaults, checked)
      onQueueSave({ lines: nextLines }, true)
      return nextLines
    })
  }

  const confirmAddItem = () => {
    if (!stagedItem) return false
    const qty = parseLineQuantity(newQty)
    if (qty === null || qty <= 0) {
      toast.error(i18n.t('purchaseBills.form.toast.invalidQuantity', { ns: 'finance' }), {
        description: i18n.t('purchaseBills.form.toast.positiveQuantity', { ns: 'finance' }),
      })
      return false
    }

    setLines((previous) => {
      const next = addOrMergeStagedItem(previous, stagedItem, qty, taxDefaults)
      onQueueSave({ lines: next }, true)
      return next
    })

    toast.success(i18n.t('purchaseBills.form.toast.itemAdded', { ns: 'finance' }))
    onClearQuickEntry()
    return true
  }

  const addFreeTextLine = (description: string, overrides?: Partial<BillLine>) => {
    if (!description.trim()) return false
    setLines((previous) => {
      const next = appendFreeTextLine(previous, description, taxDefaults, overrides)
      onQueueSave({ lines: next }, true)
      return next
    })
    toast.success(i18n.t('purchaseBills.form.toast.itemAdded', { ns: 'finance' }))
    onClearQuickEntry()
    return true
  }

  const updateLine = (lineId: string, updates: Partial<BillLine>, immediate = false) => {
    setLines((previous) => {
      const next = previous.map((line) =>
        line.tempId === lineId ? applyBillLineUpdates(line, updates) : line,
      )
      onQueueSave({ lines: next }, immediate)
      return next
    })
  }

  const removeLine = async (lineId: string) => {
    onClearPendingSave()
    const isPersisted = persistedLineIds.has(lineId)

    if (isPersisted && isEdit && initialDataId) {
      try {
        await deleteLineMutation.mutateAsync({ id: initialDataId, lineId })
        toast.success(i18n.t('purchaseBills.form.toast.lineRemoved', { ns: 'finance' }))
      } catch (error) {
        if (!billConflictOf(error)) toast.error(i18n.t('purchaseBills.form.toast.lineRemoveFailed', { ns: 'finance' }))
        return
      }
    }

    setLines((previous) => {
      const next = previous.filter((line) => line.tempId !== lineId)
      onQueueSave({ lines: next }, true)
      return next
    })
  }

  return {
    lines,
    setLines,
    selectedReceiptIds,
    toggleReceiptSelection,
    addDeliveries,
    toggleAwaitedLines,
    toggleUndatedLines,
    confirmAddItem,
    addFreeTextLine,
    updateLine,
    removeLine,
  }
}

/** Due date (see useBillDueDate) and Skonto of the bill form. */
export function useBillPaymentTerms(params: {
  savedDueDate: string | undefined
  savedInvoiceDate?: string
  savedVendor?: VendorPaymentTerms
  savedSkonto?: SavedBillSkonto
  vendorId: string
  invoiceDate: string
  vendor: VendorPaymentTerms | undefined
  grossTotal: number
}) {
  const due = useBillDueDate({
    saved: params.savedDueDate
      ? { invoiceDate: params.savedInvoiceDate ?? params.invoiceDate, dueDate: formatDateField(params.savedDueDate, () => '') }
      : undefined,
    savedVendor: params.savedVendor,
    invoiceDate: params.invoiceDate,
    vendor: params.vendor,
  })
  return { ...due, skonto: billFormSkonto(params.savedSkonto, params, params.vendor, params.grossTotal) }
}

function initialBillFields(initialData: PurchaseInvoice | undefined, initialVendorId?: string, initialInvoiceDate?: string) {
  const fields = {
    vendorId: resolveInitialVendorId(initialData?.vendor_id, initialVendorId),
    vendorInvoiceNumber: initialData?.vendor_invoice_number ?? '',
    invoiceDate: formatDateField(initialData?.invoice_date, () => initialInvoiceDate ?? format(new Date(), 'yyyy-MM-dd')),
    documentTotal: formatDocumentTotalInput(initialData?.document_total),
    // Frozen with invoice date and supplier: a refetch after a save must not turn the due date into a typed one.
    savedVendorId: initialData?.vendor_id ?? '',
    savedDueDate: initialData?.due_date,
  }
  return { ...fields, savedSkonto: initialSavedSkonto(initialData, fields) }
}

function initialSavedSkonto(
  initialData: PurchaseInvoice | undefined,
  fields: { vendorId: string; invoiceDate: string },
): SavedBillSkonto | undefined {
  if (!initialData) return undefined
  return {
    vendorId: fields.vendorId,
    invoiceDate: fields.invoiceDate,
    deadline: initialData.skonto_deadline ?? null,
    percent: initialData.skonto_percent ?? null,
  }
}

type SnapshotSaveContext = {
  initialData: PurchaseInvoice | undefined
  updateMutation: ReturnType<typeof useUpdatePurchaseInvoice>
  loadVendorTerms: LoadVendorTerms
  savedSkonto: SavedBillSkonto | undefined
  setServerInvoice: (invoice: PurchaseInvoice) => void
}

/** Autosave of an edited bill: sends the snapshot and keeps the server's amounts. */
async function saveBillSnapshot(
  { initialData, updateMutation, loadVendorTerms, savedSkonto, setServerInvoice }: SnapshotSaveContext,
  snapshot: Omit<PurchaseBillSnapshot, 'immediate'> & { signal: AbortSignal },
) {
  if (!initialData) return
  const vendorTerms = await loadVendorTerms(snapshot.vendorId)
  // After a supplier change the terms of the new one are known only here.
  const dueDate = snapshot.dueFollows ? computeDueDate(snapshot.invoiceDate, vendorTerms) : snapshot.dueDate
  const saved = (await updateMutation.mutateAsync({
    id: initialData.id,
    payload: buildPurchaseInvoiceMutationPayload(
      snapshot.vendorId,
      snapshot.vendorInvoiceNumber,
      snapshot.invoiceDate,
      dueDate,
      snapshot.lines,
      snapshot.documentTotal,
      vendorTerms,
      savedSkonto,
      snapshot.postingDate,
    ),
    signal: snapshot.signal,
  })) as PurchaseInvoice | undefined
  if (saved?.total_amount != null) setServerInvoice(saved)
}

type QueuedBillFields = {
  vendorId?: string
  vendorInvoiceNumber?: string
  invoiceDate?: string
  dueDate?: string
  postingDate?: string | null
  documentTotal?: string
  lines?: BillLine[]
}

/** Autosave snapshot: the fields a change names win, every other field keeps its current value. */
function mergeQueuedBillFields(
  current: Required<QueuedBillFields>,
  next: QueuedBillFields,
): Required<QueuedBillFields> {
  const changed = Object.fromEntries(Object.entries(next).filter(([, value]) => value !== undefined))
  return { ...current, ...changed }
}

/** Bill date, and the posting date the user picked (AUT-4613, null = default) with the lock day that shapes it. */
function usePurchaseBillDates(initialInvoiceDate: string, initialData: PurchaseInvoice | undefined) {
  const [invoiceDate, setInvoiceDate] = useState(initialInvoiceDate)
  const [choice, setChoice] = useState<string | null>(() => initialData?.posting_date?.slice(0, 10) ?? null)
  const newBillEntity = useLegalEntityChoice()
  const lockDay = usePostingLock({
    billId: initialData?.id,
    legalEntityId: initialData ? (initialData.legal_entity_id ?? undefined) : newBillEntity || undefined,
  })
  return { invoiceDate, setInvoiceDate, posting: { choice, setChoice, lockDay } }
}

/** Site VAT policy and the line defaults it gives for the chosen supplier (AUT-2883). */
function usePurchaseTaxDefaults(vendor: Parameters<typeof taxDefaultsForVendor>[0]) {
  const taxPolicy = usePurchaseTaxPolicy()
  return { taxPolicy, taxDefaults: taxDefaultsForVendor(vendor, taxPolicy) }
}

type SubmitParams = {
  isEdit: boolean
  initialId: string | undefined
  fields: Pick<QueuedBillFieldsAll, 'vendorId' | 'vendorInvoiceNumber' | 'invoiceDate' | 'dueDate' | 'postingDate' | 'documentTotal'>
  lines: BillLine[]
  loadVendorTerms: LoadVendorTerms
  savedSkonto: SavedBillSkonto | undefined
  documentFiles: File[]
  totalDifference: number | null
  mutations: {
    createMutation: ReturnType<typeof useCreatePurchaseInvoice>
    updateMutation: ReturnType<typeof useUpdatePurchaseInvoice>
    postMutation: ReturnType<typeof usePostPurchaseInvoice>
    returnMutation: ReturnType<typeof useReturnPurchaseInvoice>
    deleteLineMutation: ReturnType<typeof useDeletePurchaseInvoiceLine>
  }
  flush: Parameters<typeof executePostPurchaseBill>[0]['flush']
  hasConflict: () => boolean
  clearPendingSave: () => void
  onSuccess: PurchaseBillFormProps['onSuccess']
  onInvalid: Parameters<typeof executePostPurchaseBill>[0]['onInvalid']
  onDraftCreated: (invoice: PurchaseInvoice, uploaded: File[]) => void
}

type QueuedBillFieldsAll = Required<QueuedBillFields>

/** Create-draft and post actions with their busy flags; the main action only locks while posting or creating (AUT-2641). */
function usePurchaseBillSubmit(params: SubmitParams) {
  const [isPosting, setIsPosting] = useState(false)
  const [isCreating, setIsCreating] = useState(false)
  const { createMutation, updateMutation, postMutation, returnMutation, deleteLineMutation } = params.mutations
  const similarBill = useSimilarBillConfirm({ ...params.fields, lines: params.lines })

  const successThen = (after?: PurchaseBillAfterSubmit) => (invoice: PurchaseInvoice) => params.onSuccess(invoice, after)

  // One lock for the button and the automatic draft, so only one bill is ever created (AUT-3262).
  const createLock = useRef(false)
  const createDraft = async (
    confirmSimilar: () => Promise<boolean>,
    documentFiles: File[],
    onCreated: (invoice: PurchaseInvoice) => void,
    onDocumentFailed: (invoice: PurchaseInvoice) => void,
  ) => {
    if (createLock.current) return
    createLock.current = true
    let created = false
    await executeCreatePurchaseBillDraft({
      ...params.fields,
      onInvalid: params.onInvalid,
      lines: params.lines,
      loadVendorTerms: params.loadVendorTerms,
      createMutation,
      documentFiles,
      onSuccess: (invoice) => {
        created = true
        onCreated(invoice)
      },
      onDocumentFailed: (invoice) => {
        created = true
        onDocumentFailed(invoice)
      },
      setIsCreating,
      confirmSimilar,
    })
    if (!created) createLock.current = false
  }
  // Never open the post dialog on a draft whose photos did not arrive: posting locks the document (AUT-3268).
  const handleCreateDraft = (after?: 'post') =>
    createDraft(similarBill.confirm, params.documentFiles, successThen(after), params.onSuccess)
  const handleAutoCreate = () => {
    const sent = autoUploadPages(params.documentFiles)
    return createDraft(
      similarBill.isUnique,
      sent,
      (invoice) => params.onDraftCreated(invoice, sent),
      (invoice) => params.onDraftCreated(invoice, []),
    )
  }

  const handleReturn = (reason: string) => {
    if (!params.initialId || isPosting) return
    return executeReturnPurchaseBill({
      initialId: params.initialId,
      reason,
      returnMutation,
      flush: params.flush,
      hasConflict: params.hasConflict,
      clearPendingSave: params.clearPendingSave,
      onSuccess: params.onSuccess,
      setIsPosting,
    })
  }

  const handlePost = (
    differences?: DifferenceChoice[],
    after?: 'next',
    flags: BillPostFlags = billPostFlags(params.totalDifference),
  ) => {
    if (!params.isEdit || !params.initialId || isPosting) return
    return executePostPurchaseBill({
      ...params.fields,
      initialId: params.initialId,
      ...flags,
      differences,
      lines: params.lines,
      loadVendorTerms: params.loadVendorTerms,
      savedSkonto: params.savedSkonto,
      updateMutation,
      postMutation,
      flush: params.flush,
      clearPendingSave: params.clearPendingSave,
      onSuccess: successThen(after),
      setIsPosting,
      onInvalid: params.onInvalid,
    })
  }

  const isPending = [
    createMutation.isPending,
    updateMutation.isPending,
    postMutation.isPending,
    deleteLineMutation.isPending,
    isPosting,
    isCreating,
  ].some(Boolean)
  const isPostLocked = [isPosting, postMutation.isPending, isCreating].some(Boolean)

  return { isPosting, isCreating, isPending, isPostLocked, handleCreateDraft, handleAutoCreate, handlePost, handleReturn, similarBill }
}

/** The total to compare with: the one of the received e-invoice (AUT-4302), else the one typed from the paper. */
function comparedTotal(initialData: PurchaseInvoice | undefined, documentTotal: string): string {
  const fileTotal = initialData?.e_invoice?.file_total
  return fileTotal ? formatDocumentTotalInput(fileTotal) : documentTotal
}

/** The bill's totals and their difference to the paper total. */
function useBillTotals(serverInvoice: PurchaseInvoice | undefined, lines: BillLine[], documentTotal: string) {
  const totals = useMemo(() => billTotals(serverInvoice, lines), [serverInvoice, lines])
  return { totals, totalDifference: totals ? calculateTotalDifference(documentTotal, totals.grandTotal) : null }
}

export function usePurchaseBillForm({ initialData, initialVendorId, initialReceiptId, initialInvoiceDate, onSuccess, onCancel, onDraftCreated }: PurchaseBillFormProps) {
  const isEdit = Boolean(initialData)

  const [initial] = useState(() => initialBillFields(initialData, initialVendorId, initialInvoiceDate))
  const [vendorId, setVendorId] = useState(initial.vendorId)
  const [vendorInvoiceNumber, setVendorInvoiceNumber] = useState(initial.vendorInvoiceNumber)
  const [documentTotal, setDocumentTotal] = useState(initial.documentTotal)
  const { invoiceDate, setInvoiceDate, posting } = usePurchaseBillDates(initial.invoiceDate, initialData)
  // The saved bill, refreshed after every autosave: its amounts replace the browser's own (AUT-2570, AUT-3273).
  const [serverInvoice, setServerInvoice] = useState<PurchaseInvoice | undefined>(initialData)
  const [receiptFilter, setReceiptFilter] = useState('')
  const [deliveredUntil, setDeliveredUntil] = useState('')
  // An unreadable text keeps the previous day, so nothing may be taken with it. It never blocks saving the bill.
  const [isDeliveredUntilInvalid, setDeliveredUntilInvalid] = useState(false)
  const documentDraft = useBillDocumentDraft()

  const quickEntry = usePurchaseBillQuickEntry()
  const vendorData = usePurchaseBillVendorData(
    vendorId,
    initialData?.id,
    quickEntry.debouncedSearchQuery,
    receiptFilter,
    initial.savedVendorId,
    deliveredUntil,
  )

  const { taxPolicy, taxDefaults } = usePurchaseTaxDefaults(vendorData.selectedVendor)

  const createMutation = useCreatePurchaseInvoice()
  const { conflict, hasConflict, adoptRevision, updateMutation, deleteLineMutation } = useBillVersion(initialData)
  const postMutation = usePostPurchaseInvoice()
  const returnMutation = useReturnPurchaseInvoice()

  const { saveStatus, triggerAutoSave, flush, clearPendingSave, abortInFlightSave, invalidDates } =
    usePurchaseBillAutosave({
      enabled: isEdit,
      save: (snapshot) =>
        saveBillSnapshot({ initialData, updateMutation, loadVendorTerms: vendorData.loadVendorTerms, savedSkonto: initial.savedSkonto, setServerInvoice }, snapshot),
    })

  const queueSave = (next: QueuedBillFields, immediate = false) => {
    triggerAutoSave({
      ...mergeQueuedBillFields(
        { vendorId, vendorInvoiceNumber, invoiceDate, dueDate, postingDate: posting.choice, documentTotal, lines: linesManager.lines },
        next,
      ),
      ...queuedDueDate(next),
      immediate,
    })
  }

  const linesManager = usePurchaseBillLines({
    initialLines: initialData?.lines,
    initialDataId: initialData?.id,
    isEdit,
    unbilledItems: vendorData.unbilledItems,
    deliveredUntil,
    stagedItem: quickEntry.stagedItem,
    taxDefaults,
    newQty: quickEntry.newQty,
    onClearQuickEntry: quickEntry.clearQuickEntry,
    onQueueSave: queueSave,
    onClearPendingSave: clearPendingSave,
    deleteLineMutation,
  })

  const { shownReceipts, openDeliveries } = useReceiptPicker({ ...vendorData, deliveredUntil, lines: linesManager.lines })

  usePresetReceipt({
    receiptId: initialReceiptId,
    isEdit,
    isAvailable: vendorData.receiptSummaries.some((receipt) => receipt.id === initialReceiptId),
    applyReceipt: (id) => linesManager.toggleReceiptSelection(id, true),
    lines: linesManager.lines,
  })

  const freeTextCandidate = getFreeTextCandidate({
    searchQuery: quickEntry.searchQuery,
    debouncedSearchQuery: quickEntry.debouncedSearchQuery,
    isInventoryFetching: vendorData.isInventoryFetching,
    matchCount: vendorData.filteredInventory.length + vendorData.otherInventory.length,
    hasStagedItem: Boolean(quickEntry.stagedItem),
  })

  const { totals, totalDifference } = useBillTotals(
    serverInvoice,
    linesManager.lines,
    comparedTotal(initialData, documentTotal),
  )
  const { dueDate, setDueDate, dueSuggestion, queuedDueDate, isDueDateTyped, skonto } = useBillPaymentTerms({
    savedDueDate: initial.savedDueDate,
    savedInvoiceDate: initial.invoiceDate,
    savedVendor: vendorData.savedVendor,
    savedSkonto: initial.savedSkonto,
    vendorId,
    invoiceDate,
    vendor: vendorData.selectedVendor,
    grossTotal: totals?.grandTotal ?? 0,
  })

  // Supplier, number, company and total come from the received e-invoice and stay as they are (AUT-4302).
  const isEInvoice = Boolean(initialData?.supplier_e_invoice_receipt_id)

  const applyVendorChange = (nextVendorId: string) => {
    if (isEInvoice) return
    setVendorId(nextVendorId)
    linesManager.setLines([])
    quickEntry.clearQuickEntry()
    queueSave({ vendorId: nextVendorId, lines: [] }, true)
  }

  const required = useRequiredFieldErrors(vendorId, vendorInvoiceNumber, linesManager.lines.length)

  const { isPosting, isCreating, isPending, isPostLocked, handleCreateDraft, handleAutoCreate, handlePost, handleReturn, similarBill } = usePurchaseBillSubmit({
    isEdit,
    initialId: initialData?.id,
    fields: { vendorId, vendorInvoiceNumber, invoiceDate, dueDate, postingDate: posting.choice, documentTotal },
    lines: linesManager.lines,
    loadVendorTerms: vendorData.loadVendorTerms,
    savedSkonto: initial.savedSkonto,
    documentFiles: documentDraft.documentFiles,
    totalDifference,
    mutations: { createMutation, updateMutation, postMutation, returnMutation, deleteLineMutation },
    flush,
    hasConflict,
    clearPendingSave,
    onSuccess,
    onInvalid: required.handleInvalid,
    onDraftCreated: (invoice, uploaded) => {
      // The form stays open: what arrived leaves the card, pages chosen meanwhile stay.
      if (uploaded.length) documentDraft.setDocumentFiles((current) => (current === uploaded ? [] : current))
      // The draft keeps its own legal entity from here on; the choice of the new form no longer applies.
      setLegalEntityChoice('')
      adoptRevision(invoice)
      setServerInvoice(invoice)
      onDraftCreated?.(invoice)
    },
  })

  return {
    isEdit,
    isEInvoice,
    initialData,
    conflict,
    taxPolicy,
    supplierCostType: vendorData.selectedVendor?.default_cost_type,
    onCancel,
    requiredErrors: required.requiredErrors,
    similarBill,
    vendorId,
    vendorInvoiceNumber,
    setVendorInvoiceNumber,
    invoiceDate,
    setInvoiceDate,
    posting,
    dueDate,
    setDueDate,
    isDueDateTyped,
    dueSuggestion,
    documentTotal,
    setDocumentTotal,
    ...documentDraft,
    invalidDates,
    totalDifference,
    receiptFilter,
    setReceiptFilter,
    deliveredUntil,
    setDeliveredUntil,
    isDeliveredUntilInvalid,
    setDeliveredUntilInvalid,
    lines: linesManager.lines,
    searchQuery: quickEntry.searchQuery,
    setSearchQuery: quickEntry.setSearchQuery,
    debouncedSearchQuery: quickEntry.debouncedSearchQuery,
    setDebouncedSearchQuery: quickEntry.setDebouncedSearchQuery,
    newQty: quickEntry.newQty,
    setNewQty: quickEntry.setNewQty,
    stagedItem: quickEntry.stagedItem,
    setStagedItem: quickEntry.setStagedItem,
    showSuggestions: quickEntry.showSuggestions,
    setShowSuggestions: quickEntry.setShowSuggestions,
    isUnbilledLoading: vendorData.isUnbilledLoading,
    isUnbilledLoaded: vendorData.isUnbilledLoaded,
    isInventoryFetching: vendorData.isInventoryFetching,
    filteredInventory: vendorData.filteredInventory,
    otherInventory: vendorData.otherInventory,
    filteredReceiptSummaries: shownReceipts,
    hasOpenDeliveries: openDeliveries.length > 0,
    takeAllDeliveries: () => linesManager.addDeliveries(openDeliveries),
    receiptSummaries: vendorData.receiptSummaries,
    unbilledItems: vendorData.unbilledItems,
    selectedReceiptIds: linesManager.selectedReceiptIds,
    freeTextCandidate,
    totals,
    skonto,
    saveStatus,
    isCreating,
    isPosting,
    isPending,
    isPostLocked,
    flush,
    applyVendorChange,
    clearPendingSave,
    abortInFlightSave,
    toggleReceiptSelection: linesManager.toggleReceiptSelection,
    toggleAwaitedLines: linesManager.toggleAwaitedLines,
    toggleUndatedLines: linesManager.toggleUndatedLines,
    stagePart: quickEntry.stagePart,
    confirmAddItem: linesManager.confirmAddItem,
    addFreeTextLine: linesManager.addFreeTextLine,
    updateLine: linesManager.updateLine,
    removeLine: linesManager.removeLine,
    handleCreateDraft,
    handleAutoCreate,
    canAutoCreate: Boolean(onDraftCreated),
    handlePost,
    handleReturn,
    queueSave,
  }
}
