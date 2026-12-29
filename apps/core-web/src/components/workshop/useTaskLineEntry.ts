import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { AvailableStandardFee } from '@/api/standard-fees'
import { useCatalogSearch } from '@/api/workshop'
import type { CatalogLaborSearchItem, CatalogPartSearchItem, CostBearer, WorkshopLineItemType } from '@/api/types'
import {
  chosenLaborTime,
  isStagedLaborLoading,
  laborQtyText,
  needsLaborTimeChoice,
  stagedLaborQtyText,
  type LaborResolveContext,
  type LaborTimeCandidate,
} from './labor-resolution'
import { activeOptionIndex, lineOptions, partMeant, pickedPart, wasReplaced, type LineOption } from './line-suggestion-options'
import { useLineEntries, type EntryRow, type PartScan } from './line-entries-context'
import type { LineSearchState } from './LineSuggestions'
import { standardFeeDraft, useStandardFeeSuggestions } from './standard-fee-lines'
import { laborDraft, partDraft, priceDraft, type TaskLineDraft } from './task-line-draft'
import { buildFreeTextDraft } from './task-line-item-edits'
import { useFreeTextPrice } from './useFreeTextPrice'
import { useQuickEntryQty } from './useQuickEntryQty'
import { useStagedLabor } from './useStagedLaborResolution'

const NO_LABOR: CatalogLaborSearchItem[] = []
const NO_PARTS: CatalogPartSearchItem[] = []
const SEARCH_DEBOUNCE_MS = 300
const MIN_SEARCH_LENGTH = 2

interface TaskLineEntryInput {
  taskId: string
  workshopOrderId: string
  laborContext: LaborResolveContext | undefined
  taskCostBearer: CostBearer | undefined
  /** An added quantity went to this line. */
  onMerged: (lineId: string) => void
}

function addBlockedReason(loading: boolean, staged: TaskLineDraft | null, missingRate: boolean, t: TFunction<'workshop'>): string | null {
  if (loading) return t('taskLineEditor.loadingLaborMeta')
  if (needsLaborTimeChoice(staged)) return t('taskLineEditor.addNeedsTime')
  return missingRate ? t('taskLineEditor.addNeedsRate') : null
}

function focusAndSelect(input: HTMLInputElement | null) {
  requestAnimationFrame(() => {
    input?.focus()
    input?.select()
  })
}

/** Without a query the text was typed just now and is not asked for yet. */
function searchState(query: string, answered: boolean, failed: boolean): LineSearchState {
  if (!query) return 'searching'
  if (answered) return 'ready'
  return failed ? 'failed' : 'searching'
}

/** The hits for the text in the field, and which one Enter takes. */
function useLineSearch(text: string, workshopOrderId: string, active: boolean) {
  const [searched, setSearched] = useState('')
  const [chosenKey, setChosenKey] = useState<string | null>(null)
  useEffect(() => {
    const timeout = window.setTimeout(() => setSearched(text), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timeout)
  }, [text])
  useEffect(() => setChosenKey(null), [text])

  const open = active && text.length >= MIN_SEARCH_LENGTH
  const query = open && searched === text ? text : ''
  const { data, isError, isFetching, refetch } = useCatalogSearch(query, workshopOrderId)
  const fees = useStandardFeeSuggestions(query, true)
  const state = searchState(query, Boolean(data), isError && !isFetching)
  const hits = { labor: data?.labor ?? NO_LABOR, parts: data?.parts ?? NO_PARTS, fees }
  const ready = state === 'ready'
  const options = ready ? lineOptions(hits, text) : []
  const meant = ready ? partMeant(text, hits) : null
  const activeIndex = activeOptionIndex(options, chosenKey, meant)

  function move(step: number) {
    if (options.length > 0) setChosenKey(options[(activeIndex + step + options.length) % options.length].key)
  }

  return { open, state, options, activeIndex, meant, move, retry: () => void refetch() }
}

/** Lets the page reach this entry row while it is on screen. */
function useAttachedRow(taskId: string, row: EntryRow) {
  const { attach } = useLineEntries()
  const latest = useRef(row)
  useLayoutEffect(() => {
    latest.current = row
  })
  useEffect(
    () =>
      attach(taskId, {
        takeBack: (text) => latest.current.takeBack(text),
        focusPicked: () => latest.current.focusPicked(),
        added: (label, mergedId) => latest.current.added(label, mergedId),
      }),
    [attach, taskId],
  )
}

/** The entry row at the end of a task's lines: search, and the picked position until it is added. */
export function useTaskLineEntry({ taskId, workshopOrderId, laborContext, taskCostBearer, onMerged }: TaskLineEntryInput) {
  const { t } = useTranslation('workshop')
  const [text, setText] = useState('')
  const [staged, setStaged] = useState<TaskLineDraft | null>(null)
  const [added, setAdded] = useState('')
  const [closed, setClosed] = useState(false)
  const searchRef = useRef<HTMLInputElement | null>(null)
  const qtyRef = useRef<HTMLInputElement | null>(null)
  const typed = text.trim()
  const qty = useQuickEntryQty()
  const [price, priceRef] = useFreeTextPrice(staged, laborContext, text)
  const search = useLineSearch(typed, workshopOrderId, !staged && !closed)
  const labor = useStagedLabor(laborContext, staged, setStaged, qty.setNewQty)
  const entries = useLineEntries()
  /** The scan the field was filled from; it stays open until its line is added or its text is deleted. */
  const held = entries.scans.find((scan) => scan.taskId === taskId && scan.inField)
  const reason = staged ? addBlockedReason(isStagedLaborLoading(staged, labor.isFetchingOperation), staged, price.missingRate, t) : null

  function takeBack(value: string): boolean {
    if (searchRef.current?.value !== '') return false
    setClosed(false)
    setText(value)
    if (document.activeElement === searchRef.current) focusAndSelect(searchRef.current)
    return true
  }

  function focusPicked(): boolean {
    if (!staged) return false
    focusAndSelect(qtyRef.current)
    return true
  }

  useAttachedRow(taskId, {
    takeBack,
    focusPicked,
    added: (part, mergedId) => {
      setAdded(t('taskLineEditor.addedPart', { part }))
      if (mergedId) onMerged(mergedId)
    },
  })

  function dropHeld() {
    if (held) entries.drop(held.id)
  }

  function type(value: string) {
    if (held && wasReplaced(text, value)) entries.setInField(held.id, false)
    else if (value === '') dropHeld()
    setClosed(false)
    setStaged(null)
    setText(value)
  }

  function clear() {
    dropHeld()
    setStaged(null)
    setText('')
    qty.resetQty()
    requestAnimationFrame(() => searchRef.current?.focus())
  }

  function stage(draft: TaskLineDraft, qtyText?: string, focus = true) {
    setStaged(draft)
    setText(draft.label)
    qty.resetQty(qtyText)
    if (draft.isFreeText) price.start(focus)
    else if (focus) requestAnimationFrame(() => focusAndSelect(qtyRef.current))
  }

  function stagePart(part: CatalogPartSearchItem) {
    const draft = partDraft(part)
    stage(draft)
    void priceDraft(draft, laborContext, taskCostBearer).then((priced) =>
      setStaged((current) => (current?.catalogItemId && current.catalogItemId === priced.catalogItemId ? priced : current)),
    )
  }

  function stageLabor(operation: CatalogLaborSearchItem) {
    stage(laborDraft(operation), stagedLaborQtyText(operation))
    void labor.resolveStagedLabor(operation)
  }

  const stageFee = (fee: AvailableStandardFee) => stage(standardFeeDraft(fee))
  const stageFreeText = (lineType: WorkshopLineItemType, value: string) => stage(buildFreeTextDraft(lineType, value))

  function pick(option: LineOption) {
    if (option.kind === 'labor') stageLabor(option.operation)
    else if (option.kind === 'part') stagePart(pickedPart(option.part, search.options))
    else if (option.kind === 'fee') stageFee(option.fee)
    else stageFreeText(option.type, typed)
  }

  function send(known?: CatalogPartSearchItem) {
    dropHeld()
    entries.enqueue(taskId, typed, known)
    setText('')
  }

  function enterText() {
    if (staged) return focusAndSelect(qtyRef.current)
    if (typed.length < MIN_SEARCH_LENGTH) return
    if (!search.open || search.state === 'searching') return send()
    if (search.state === 'failed') return search.retry()
    const option = search.options[search.activeIndex]
    if (option.kind === 'part' && option.part === search.meant) send(option.part)
    else pick(option)
  }

  function confirm() {
    if (!staged || reason) return
    const amount = qty.validateQty()
    if (amount === null) return
    const unitPrice = price.resolve(staged)
    if (unitPrice === null) return
    const saved = entries.addLine(taskId, staged, { qty: amount, unitPrice, internalCostRate: labor.internalCostRate })
    const typedPrice = price.text
    const qtyText = qty.newQty
    clear()
    // AUT-4067: a refused position comes back into the field, unless the next one is already being typed there.
    void saved?.then((ok) => {
      if (ok || searchRef.current?.value !== '') return
      // Somebody who is typing elsewhere by now keeps the focus.
      stage(staged, qtyText, document.activeElement === searchRef.current)
      if (staged.isFreeText) price.change(typedPrice)
    })
  }

  function chooseTime(candidate: LaborTimeCandidate) {
    setStaged((draft) => (draft ? { ...draft, ...chosenLaborTime(candidate) } : draft))
    if (!staged?.isFixedPrice) qty.resetQty(laborQtyText(candidate.standardHours))
  }

  function searchKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    // Ctrl+Enter is the main action of the page.
    if (event.ctrlKey || event.metaKey || event.nativeEvent.isComposing) return
    const run: Record<string, (() => void) | undefined> = {
      Enter: enterText,
      ArrowDown: () => search.move(1),
      ArrowUp: () => search.move(-1),
      Escape: search.open ? () => setClosed(true) : staged ? clear : undefined,
    }
    const action = run[event.key]
    if (!action) return
    event.preventDefault()
    event.stopPropagation()
    action()
  }

  /** A scan that is still to be assigned goes back into the field, or becomes a part without stock. */
  function takeScan(scan: PartScan) {
    if (held) entries.setInField(held.id, false)
    entries.setInField(scan.id, true)
    if (scan.state === 'none') return stageFreeText('PART', scan.text)
    setClosed(false)
    setStaged(null)
    setText(scan.text)
    searchRef.current?.focus()
  }

  const entry = { text, staged, reason, added, qty, price, search, type, pick, confirm, chooseTime, searchKeyDown, takeScan }
  // Refs stand apart, so the rest can be read while rendering.
  return [entry, searchRef, qtyRef, priceRef] as const
}
