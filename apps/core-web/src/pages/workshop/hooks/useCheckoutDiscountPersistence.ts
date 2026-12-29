import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { useUpdateInvoiceDiscount, type UpdateInvoiceDiscountPayload } from '@/api/invoices'
import { invoiceKeys } from '@/api/sales'
import type { Invoice } from '@/api/types'
import { useUnsavedLeaveGuard } from '@/hooks/useUnsavedLeaveGuard'
import { hasOpenScans } from '@/features/workshop/settle-line-entries'
import { useInvoiceDraftPreview } from '@/pages/sales/useInvoiceDraftPreview'
import { getErrorMessage } from '@/lib/error-utils'
import { hasInvalidEntry, validDiscounts } from '../components/checkout-discount-errors'
import { isDraftStale } from '../components/draft-stale'
import { changedDiscounts, hasUnplacedDiscount, unsavedDiscountUpdates, type CheckoutRows } from './checkout-discount-save'
import type { InvoiceLineDiscountUpdate } from './useWorkshopCheckout.logic'
import type { DiscountState, GroupedCheckoutTask } from './useWorkshopCalculations'

type SaveDiscountsArgs = { invoiceId: string; payload: { lineItems: InvoiceLineDiscountUpdate[] } }

export interface CheckoutDiscountState {
  invoiceId: string | null | undefined
  fetchedInvoice: Invoice | null | undefined
  isLocked: boolean
  overrides: Record<string, DiscountState>
  rows: CheckoutRows
  groups: GroupedCheckoutTask[]
}

/** True while an entered discount is not on the draft, or has no draft to go to yet. */
function hasUnstoredDiscount(current: CheckoutDiscountState, invoice: Invoice | null | undefined): boolean {
  if (current.isLocked) return false
  if (!invoice) return hasUnplacedDiscount(current.overrides, current.rows, [])
  if (invoice.status !== 'DRAFT') return false
  if (unsavedDiscountUpdates(current.overrides, current.rows, invoice.items).length > 0) return true
  // Split drafts hold other payers' lines on other invoices; only a stale draft lacks a line of its own.
  return isDraftStale(current.groups, invoice) && hasUnplacedDiscount(current.overrides, current.rows, invoice.items)
}

type CreatedDrafts = Invoice & { invoices?: Invoice[] }

async function writeToDrafts(
  current: CheckoutDiscountState | null,
  created: CreatedDrafts,
  send: (invoiceId: string, lineItems: InvoiceLineDiscountUpdate[]) => Promise<boolean>,
) {
  if (!current) return
  for (const draft of created.invoices ?? [created]) {
    await send(draft.id, unsavedDiscountUpdates(current.overrides, current.rows, draft.items ?? []))
  }
}

/** Saves after the next render, so a just changed discount type is part of what is saved. */
function useRequestedSave(save: () => Promise<boolean>) {
  const [request, setRequest] = useState(0)
  useEffect(() => {
    if (request > 0) void save()
  }, [request, save])
  return useCallback(() => setRequest((count) => count + 1), [])
}

/** Asks before leaving with a discount that is not stored, or with scans that are not on their task yet. */
function useDiscountLeaveGuard(save: () => Promise<boolean>, hasUnsaved: () => boolean) {
  const [leaveAction, setLeaveAction] = useState<(() => void) | null>(null)
  const [lost, setLost] = useState<'discount' | 'scans' | 'both'>('discount')
  // A blurred field saves while the click on a link is already under way: wait for it before asking.
  useUnsavedLeaveGuard(() => hasUnsaved() || hasOpenScans(), (proceed) => {
    void save().then(() => {
      const discount = hasUnsaved()
      if (!discount && !hasOpenScans()) return proceed()
      setLost(!discount ? 'scans' : hasOpenScans() ? 'both' : 'discount')
      setLeaveAction(() => proceed)
    })
  })
  return {
    open: leaveAction !== null,
    lost,
    onStay: () => setLeaveAction(null),
    onDiscard: () => {
      setLeaveAction(null)
      leaveAction?.()
    },
  }
}

/** Preview and regenerate would drop an invalid entry, so both wait until every entry is stored. */
function useCompleteDraftActions(
  invoiceId: string | null | undefined,
  state: RefObject<CheckoutDiscountState | null>,
  save: () => Promise<boolean>,
  requestSave: () => void,
) {
  const { t } = useTranslation('workshop')
  const saveComplete = useCallback(async () => {
    if (!(await save())) return false
    const current = state.current
    if (!current || !hasInvalidEntry(current.overrides, current.groups)) return true
    toast.error(t('checkoutSummary.disabledInvalidDiscount'))
    return false
  }, [save, state, t])

  /** The server keeps stored discounts per line: save first, then place the ones for newly added lines. */
  const saveAround = async (action: () => Promise<void>) => {
    if (!(await saveComplete())) return
    await action()
    requestSave()
  }

  // AUT-3336: the draft preview opens only once an entered discount is stored.
  const preview = useInvoiceDraftPreview(invoiceId, saveComplete)
  return { saveAround, preview }
}

type SendDiscount = (invoiceId: string, payload: UpdateInvoiceDiscountPayload) => Promise<boolean>

/** Discount requests; a refused one is said in a toast and answers false. `send` skips an empty list of lines. */
function useDiscountRequest(saveDiscounts: ReturnType<typeof useUpdateInvoiceDiscount>['mutateAsync']) {
  const { t } = useTranslation('workshop')
  const sendPayload = useCallback<SendDiscount>(
    async (invoiceId, payload) => {
      try {
        await saveDiscounts({ invoiceId, payload })
        return true
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, t('checkout.toast.discountSaveFailed')))
        return false
      }
    },
    [saveDiscounts, t],
  )
  const send = useCallback(
    async (invoiceId: string, lineItems: InvoiceLineDiscountUpdate[]) =>
      lineItems.length === 0 || sendPayload(invoiceId, { lineItems }),
    [sendPayload],
  )
  return { sendPayload, send }
}

/** AUT-4064: the discount on the whole invoice and the agreed final price, stored in the same queue. */
function useInvoiceDiscountSave(
  save: () => Promise<boolean>,
  queueRef: RefObject<Promise<boolean>>,
  stateRef: RefObject<CheckoutDiscountState | null>,
  sendPayload: SendDiscount,
) {
  const running = useRef<Promise<boolean> | null>(null)

  /** Line discounts first, as the server computes the final price from the stored lines. */
  const saveInvoiceDiscount = useCallback(
    (payload: UpdateInvoiceDiscountPayload) => {
      void save()
      const run = queueRef.current.then((linesSaved) => {
        const invoiceId = stateRef.current?.invoiceId
        return linesSaved && invoiceId ? sendPayload(invoiceId, payload) : false
      })
      queueRef.current = run
      running.current = run
      void run.finally(() => {
        if (running.current === run) running.current = null
      })
      return run
    },
    [queueRef, save, sendPayload, stateRef],
  )

  /** Issuing waits for a running invoice discount; false when it was refused. */
  const invoiceDiscountSettled = useCallback(() => running.current ?? Promise.resolve(true), [])

  return { saveInvoiceDiscount, invoiceDiscountSettled }
}

/**
 * AUT-4046: a discount belongs to the draft as soon as it is entered. Saves run one after another, a discount
 * entered before the draft exists is written right after the draft is created, and leaving with a discount
 * that is not stored asks first.
 */
export function useCheckoutDiscountPersistence(latest: CheckoutDiscountState) {
  const queryClient = useQueryClient()
  const { mutateAsync: saveDiscounts } = useUpdateInvoiceDiscount()
  const state = useRef<CheckoutDiscountState | null>(null)
  const queue = useRef<Promise<boolean>>(Promise.resolve(true))
  useEffect(() => {
    state.current = latest
  })

  const { sendPayload, send } = useDiscountRequest(saveDiscounts)

  /** The stored draft, read from the cache: a save that just finished is there before the next render. */
  const storedInvoice = useCallback(
    (current: CheckoutDiscountState) =>
      current.invoiceId
        ? (queryClient.getQueryData<Invoice>(invoiceKeys.detail(current.invoiceId)) ?? current.fetchedInvoice)
        : null,
    [queryClient],
  )

  const save = useCallback(() => {
    queue.current = queue.current.then(() => {
      const current = state.current
      const invoice = current && storedInvoice(current)
      if (!current || invoice?.status !== 'DRAFT') return true
      return send(invoice.id, unsavedDiscountUpdates(validDiscounts(current.overrides, current.groups), current.rows, invoice.items))
    })
    return queue.current
  }, [send, storedInvoice])

  /** For the issue flow: waits for a running save, sends only what the draft lacks and passes a failure on. */
  const saveForIssue = useCallback(
    (args: SaveDiscountsArgs) => {
      const run = queue.current.then(async () => {
        const current = state.current
        const invoice = current && storedInvoice(current)
        if (invoice && changedDiscounts(args.payload.lineItems, invoice.items).length === 0) return
        await saveDiscounts(args)
      })
      queue.current = run.then(
        () => true,
        () => false,
      )
      return run
    },
    [saveDiscounts, storedInvoice],
  )

  const hasUnsaved = useCallback(() => {
    const current = state.current
    return current ? hasUnstoredDiscount(current, storedInvoice(current)) : false
  }, [storedInvoice])

  /** Writes the entered discounts to every draft that was just created. */
  const saveToNewDrafts = useCallback(
    (created: CreatedDrafts) => writeToDrafts(state.current, created, send),
    [send],
  )

  const requestSave = useRequestedSave(save)

  const { saveInvoiceDiscount, invoiceDiscountSettled } = useInvoiceDiscountSave(save, queue, state, sendPayload)

  const leaveDialogProps = useDiscountLeaveGuard(save, hasUnsaved)
  const { saveAround, preview } = useCompleteDraftActions(latest.invoiceId, state, save, requestSave)

  return {
    save,
    saveForIssue,
    requestSave,
    saveInvoiceDiscount,
    invoiceDiscountSettled,
    saveToNewDrafts,
    saveAround,
    leaveDialogProps,
    preview,
  }
}
