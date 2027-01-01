import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import type { UseFormReturn } from 'react-hook-form'
import { useCreateSalesOrder, useUpdateSalesOrder } from '@/api/sales-orders'
import { getHttpErrorStatus } from '@/lib/error-utils'
import { useDebouncedAutoSave } from '@/hooks/useDebouncedAutoSave'
import { hasInvalidLines, type SalesOrderForm, type SalesOrderPayload } from './sales-order-form'
import type { CoreOrder } from './sales-order-core-lines'
import { payloadKey, recordSavedLines } from './sales-order-item-ids'
import type { CheckedLine } from './sales-order-price-warning'
import { useDiscardEmptyDraft } from './useSalesOrderDiscardDraft'
import { useSaveOnLeave, useSerializedSave } from './useSalesOrderSaveQueue'

type FlushDeps = {
  markInvalid: () => void
  triggerAutoSave: (snapshot: SalesOrderForm, options?: { immediate?: boolean }) => Promise<void>
  hasUnsavedEntries: () => boolean
}

/** True once the server holds the current lines: flushes a pending save first. */
async function flushDraft(form: UseFormReturn<SalesOrderForm>, deps: FlushDeps) {
  if (hasInvalidLines(form.getValues('items'))) {
    deps.markInvalid()
    return false
  }
  await deps.triggerAutoSave(form.getValues(), { immediate: true })
  return !deps.hasUnsavedEntries()
}

/**
 * The live form values (see the save queue), or null when nothing can be saved: invalid lines, or a new order
 * that has no customer or no line yet.
 */
function saveTarget(form: UseFormReturn<SalesOrderForm>, isStored: boolean) {
  const snapshot = form.getValues()
  if (hasInvalidLines(snapshot.items)) return null
  const complete = Boolean(snapshot.customer_id) && snapshot.items.length > 0
  return isStored || complete ? snapshot : null
}

function initialSaved(
  form: UseFormReturn<SalesOrderForm>,
  toPayload: (data: SalesOrderForm) => SalesOrderPayload,
  existingOrderId: string | undefined,
) {
  return existingOrderId ? payloadKey(toPayload(form.getValues())) : null
}

type SavedOrder = { id: string; items: CheckedLine[]; updatedAt?: string }

type PendingCreate = { key: string; payload: SalesOrderPayload }
type Mutations = {
  create: { mutateAsync: (data: SalesOrderPayload & { idempotencyKey?: string }) => Promise<SavedOrder> }
  update: { mutateAsync: SalesOrderUpdate }
}

export type SalesOrderUpdate = (args: {
  id: string
  data: SalesOrderPayload & { expectedUpdatedAt?: string }
}) => Promise<SavedOrder>

/** The update of a stored order, optionally wrapped (the detail page adds its version check). */
function guardedMutations(mutations: Mutations, wrap?: (send: SalesOrderUpdate) => SalesOrderUpdate): Mutations {
  return wrap ? { ...mutations, update: { mutateAsync: wrap(mutations.update.mutateAsync) } } : mutations
}

/** No response (network, timeout), a server error or a running first request: the order may exist already. */
function isOutcomeUnknown(error: unknown) {
  const status = getHttpErrorStatus(error)
  return status === null || status >= 500 || status === 409
}

/**
 * Updates the stored order, or creates it on the first save (and remembers its id). The create is never aborted and
 * carries an idempotency key. A create whose response was lost is retried with the same key AND the same payload
 * (the server then replays the stored order); newer edits go out as an update afterwards. Returns what was sent.
 */
async function persistDraft(
  orderIdRef: { current: string | null },
  pendingRef: { current: PendingCreate | null },
  mutations: Mutations,
  payload: SalesOrderPayload,
): Promise<{ saved: SavedOrder; sent: SalesOrderPayload }> {
  if (orderIdRef.current) {
    return { saved: await mutations.update.mutateAsync({ id: orderIdRef.current, data: payload }), sent: payload }
  }
  const pending = (pendingRef.current ??= { key: crypto.randomUUID(), payload })
  const saved = await mutations.create
    .mutateAsync({ ...pending.payload, idempotencyKey: pending.key })
    .catch((error: unknown) => {
      // Only an unknown outcome keeps the payload; a clear rejection frees the key, so the next save sends the live form.
      if (!isOutcomeUnknown(error)) pendingRef.current = null
      throw error
    })
  orderIdRef.current = saved.id
  pendingRef.current = null
  return { saved, sent: pending.payload }
}

/** A new order needs a customer and a line; an existing draft keeps saving (e.g. after its last line was removed). */
function canSave(snapshot: SalesOrderForm, isStored: boolean) {
  return Boolean(snapshot.customer_id) && (isStored || snapshot.items.length > 0)
}

/** Entries the server does not have yet: never saved, or changed since the last confirmed save. */
function hasUnsaved(values: SalesOrderForm, lastSaved: string | null, toPayload: (data: SalesOrderForm) => SalesOrderPayload) {
  if (lastSaved === null) return values.items.length > 0
  return payloadKey(toPayload(values)) !== lastSaved
}

/**
 * "Done": saves now, then opens the stored order (or the list when there was nothing to store). Entries the server
 * did not take stay on the page; the failed save has already said why.
 */
async function finishDraft(
  deps: FlushDeps & {
    navigate: (to: string) => void
    orderIdRef: { current: string | null }
  },
  snapshot: SalesOrderForm,
) {
  if (hasInvalidLines(snapshot.items)) {
    deps.markInvalid()
    return
  }
  await deps.triggerAutoSave(snapshot, { immediate: true })
  if (deps.hasUnsavedEntries()) return
  deps.navigate(deps.orderIdRef.current ? `/sales-orders/${deps.orderIdRef.current}` : '/sales-orders')
}

/**
 * One save of the live form: skipped when nothing can be saved or the server already has this content.
 * Saves run one after the other and are never aborted, so a new order is created exactly once.
 */
async function saveLiveDraft(
  form: UseFormReturn<SalesOrderForm>,
  toPayload: (data: SalesOrderForm) => SalesOrderPayload,
  refs: {
    orderIdRef: { current: string | null }
    pendingCreateRef: { current: PendingCreate | null }
    lastSavedRef: { current: string | null }
    onSaved: (order: SavedOrder) => void
  },
  mutations: Mutations,
): Promise<void> {
  const snapshot = saveTarget(form, refs.orderIdRef.current !== null)
  if (!snapshot) return
  const payload = toPayload(snapshot)
  if (payloadKey(payload) === refs.lastSavedRef.current) return
  const { saved, sent } = await persistDraft(refs.orderIdRef, refs.pendingCreateRef, mutations, payload)
  refs.lastSavedRef.current = recordSavedLines(form, sent, saved.items ?? [])
  refs.onSaved({ ...saved, items: saved.items ?? [] })
  // A retried create carried older content: send the current form as an update of the created order.
  if (sent !== payload) await saveLiveDraft(form, toPayload, refs, mutations)
}

/** The serialized form content the autosave is keyed on. */
function contentKeyOf({ customer_id, vehicle_id, notes, payer_order_number, items, quote_valid_until }: SalesOrderForm): string {
  return JSON.stringify({ customer_id, vehicle_id, notes, payer_order_number, items, quote_valid_until })
}

/** Where the autosave counts changes from: the content at mount, or the last content taken from the server. */
type AutoSaveBaseline = { key: string; changed: boolean }

/**
 * Schedules an autosave when the form content changes. `watch` returns new references on every render, so the
 * effect is keyed on the serialized content: otherwise each save (which re-renders) would schedule the next one.
 */
function useAutoSaveOnChange(
  form: UseFormReturn<SalesOrderForm>,
  triggerAutoSave: FlushDeps['triggerAutoSave'],
  markInvalid: () => void,
  contentKey: string,
  baselineRef: { current: AutoSaveBaseline | null },
) {
  // Not `isDirty`: it compares with the values at mount, so undoing an already saved edit would never be sent.
  useEffect(() => {
    const baseline = (baselineRef.current ??= { key: contentKey, changed: false })
    baseline.changed ||= contentKey !== baseline.key
    if (!baseline.changed) return
    const values = form.getValues()
    if (hasInvalidLines(values.items)) markInvalid()
    else void triggerAutoSave(values)
  }, [contentKey, form, triggerAutoSave, markInvalid, baselineRef])
}

/** The current create and update mutations, readable from callbacks without re-creating them. */
function useLatestMutations() {
  const create = useCreateSalesOrder()
  const update = useUpdateSalesOrder()
  const ref = useRef({ create, update })
  useEffect(() => {
    ref.current = { create, update }
  })
  return ref
}

/**
 * The stored order (its id, set by the first save) and whether the autosave may send the form. `shouldSave` is stable
 * between renders: `triggerAutoSave` changes with it, and the autosave effect would then send a failed save again after
 * every status change, about once a second. It changes once, when the new order is stored: lines that were removed
 * while the create was running are sent then.
 */
function useStoredOrder(existingOrderId: string | undefined, isHeld?: () => boolean) {
  const orderIdRef = useRef<string | null>(existingOrderId ?? null)
  const [isStored, setIsStored] = useState(Boolean(existingOrderId))
  const shouldSave = useCallback(
    (snapshot: SalesOrderForm) => !isHeld?.() && canSave(snapshot, isStored),
    [isHeld, isStored],
  )
  const noteStored = useCallback(() => setIsStored(orderIdRef.current !== null), [])
  return { orderIdRef, shouldSave, noteStored }
}

/** Debounced draft autosave for the sales order form, plus the "done" navigation. */
export function useSalesOrderDraft(
  form: UseFormReturn<SalesOrderForm>,
  toPayload: (data: SalesOrderForm) => SalesOrderPayload,
  /** Id of an already stored order (detail page): saves update it from the first edit on. */
  existingOrderId?: string,
  wrapUpdate?: (send: SalesOrderUpdate) => SalesOrderUpdate,
  /** True while the page must not save yet (blocked customer or recipient on the new-order page). */
  isHeld?: () => boolean,
  /** Replaces the error toast of a failed save; must be stable. */
  onSaveError?: (error: unknown) => void,
) {
  const navigate = useNavigate()
  const { orderIdRef, shouldSave, noteStored } = useStoredOrder(existingOrderId, isHeld)
  const pendingCreateRef = useRef<PendingCreate | null>(null)
  const lastSavedRef = useRef<string | null>(initialSaved(form, toPayload, existingOrderId))
  const mutationsRef = useLatestMutations()
  const [savedOrder, setSavedOrder] = useState<SavedOrder>()
  const savedLines = useMemo(() => savedOrder?.items ?? [], [savedOrder])

  const values = form.watch()
  const { customer_id: customerId, vehicle_id: vehicleId, notes, items, quote_valid_until: validUntil } = values
  const baselineRef = useRef<AutoSaveBaseline | null>(null)

  // Saves run one after the other on the live form and are never aborted: leaving the page cannot cancel a
  // request halfway, a new line is not sent twice and a new order is created exactly once, however slow the line.
  const saveDraftNow = useCallback(
    () =>
      saveLiveDraft(
        form,
        toPayload,
        { orderIdRef, pendingCreateRef, lastSavedRef, onSaved: setSavedOrder },
        guardedMutations(mutationsRef.current, wrapUpdate),
      ).finally(noteStored),
    [toPayload, form, mutationsRef, wrapUpdate, orderIdRef, noteStored],
  )

  const saveDraft = useSerializedSave(saveDraftNow)
  const discardOnLeave = useSaveOnLeave(form, existingOrderId, saveDraft)

  const { saveStatus, triggerAutoSave, markInvalid } = useDebouncedAutoSave<SalesOrderForm>({
    save: saveDraft,
    shouldSave,
    onError: onSaveError,
    // useSaveOnLeave saves a stored order; a new one is only created or discarded by the user.
    saveOnLeave: false,
  })

  const contentKey = contentKeyOf(values)
  useAutoSaveOnChange(form, triggerAutoSave, markInvalid, contentKey, baselineRef)

  // An invalid entry can leave the payload unchanged (an unreadable discount is left out): it is unsaved too.
  const hasUnsavedEntries = () =>
    hasUnsaved(form.getValues(), lastSavedRef.current, toPayload) ||
    (Boolean(baselineRef.current?.changed) && hasInvalidLines(form.getValues('items')))

  const finish = () =>
    finishDraft(
      { markInvalid, triggerAutoSave, hasUnsavedEntries, navigate, orderIdRef },
      { customer_id: customerId, vehicle_id: vehicleId, notes, payer_order_number: values.payer_order_number, items, quote_valid_until: validUntil },
    )

  const flush = () => flushDraft(form, { markInvalid, triggerAutoSave, hasUnsavedEntries })

  const discardEmptyDraft = useDiscardEmptyDraft(form, orderIdRef)

  /** The server holds exactly these values: nothing of them is left to save. */
  const markSaved = useCallback(
    (values: SalesOrderForm) => {
      lastSavedRef.current = payloadKey(toPayload(values))
    },
    [toPayload],
  )

  /** Call after putting server lines into the form: they must not be sent back on their own. */
  const adoptContent = useCallback(() => {
    baselineRef.current = { key: contentKeyOf(form.getValues()), changed: false }
  }, [form])

  return { saveStatus, finish, hasUnsavedEntries, discardEmptyDraft, discardOnLeave, flush, markSaved, adoptContent, savedLines, savedOrder: savedOrder as CoreOrder | undefined }
}
