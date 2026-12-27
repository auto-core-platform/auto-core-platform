import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { toast } from 'sonner'
import type { PurchaseInvoice } from '@/api/types'
import {
  purchaseInvoiceKeys,
  useDeletePurchaseInvoiceLine,
  useUpdatePurchaseInvoice,
} from '@/api/usePurchaseInvoices'
import { billChangeText, billConflictOf, type BillConflict } from '../bill-conflict'

type UpdateMutation = ReturnType<typeof useUpdatePurchaseInvoice>
type DeleteLineMutation = ReturnType<typeof useDeletePurchaseInvoiceLine>

/**
 * Sends every content change of a draft with the revision the form is based on (AUT-3259). The changes of one
 * form run one after the other, each with the revision the previous one returned, so that a user's own quick
 * edits never conflict. A save aborted while it still waits is skipped; a sent one always completes.
 */
export function useBillVersion(initialData: PurchaseInvoice | undefined) {
  const updateMutation = useUpdatePurchaseInvoice()
  const deleteLineMutation = useDeletePurchaseInvoiceLine()
  const queryClient = useQueryClient()
  // Read once: a refetch of the bill must not move the revision past what the form shows.
  const revision = useRef(initialData?.draft_revision)
  const tail = useRef<Promise<unknown>>(Promise.resolve())
  const [conflict, setConflict] = useState<BillConflict | null>(null)
  // Also readable right after an awaited save, before the next render.
  const conflictRef = useRef(false)

  const report = (error: unknown) => {
    const found = billConflictOf(error)
    if (!found || !initialData) return
    conflictRef.current = true
    setConflict(found)
    if (found.kind !== 'posted') return
    // One hint per bill, also when a second save meets the posted bill.
    toast.info(billChangeText(found), { id: `bill-posted-${initialData.id}`, duration: Infinity, closeButton: true })
    void queryClient.invalidateQueries({ queryKey: purchaseInvoiceKeys.detail(initialData.id) })
  }

  function inOrder<T extends { draft_revision?: number }>(
    send: (expectedRevision: number | undefined) => Promise<T>,
    signal?: AbortSignal,
  ): Promise<T> {
    const run = tail.current.then(async () => {
      signal?.throwIfAborted()
      try {
        const saved = await send(revision.current)
        revision.current = saved.draft_revision ?? revision.current
        return saved
      } catch (error) {
        report(error)
        throw error
      }
    })
    tail.current = run.catch(() => undefined)
    return run
  }

  const versionedUpdate: UpdateMutation = {
    ...updateMutation,
    mutateAsync: ({ id, payload, signal }, ...options) =>
      inOrder(
        (expectedRevision) =>
          updateMutation.mutateAsync({ id, payload: { ...payload, expectedRevision } }, ...options),
        signal,
      ),
  }
  const versionedDeleteLine: DeleteLineMutation = {
    ...deleteLineMutation,
    mutateAsync: (variables, ...options) =>
      inOrder((expectedRevision) => deleteLineMutation.mutateAsync({ ...variables, expectedRevision }, ...options)),
  }

  /** A draft created by this form (AUT-3262): later changes are based on its revision. */
  const adoptRevision = (created: PurchaseInvoice) => {
    revision.current = created.draft_revision
  }

  return {
    adoptRevision,
    conflict,
    hasConflict: () => conflictRef.current,
    updateMutation: versionedUpdate,
    deleteLineMutation: versionedDeleteLine,
  }
}
