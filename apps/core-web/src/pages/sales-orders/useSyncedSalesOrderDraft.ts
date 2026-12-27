import { useCallback, useEffect, useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import type { UseFormReturn } from 'react-hook-form'
import { salesOrderDetailQueryOptions } from '@/api/sales-orders'
import { getApiErrorBody } from '@/api/api-error'
import type { SalesOrder } from '@/api/types'
import { getErrorCode, getHttpErrorStatus } from '@/lib/error-utils'
import { orderItemsToForm, type SalesOrderForm, type SalesOrderPayload } from './sales-order-form'
import { applySalesOrderLines, type SalesOrderLineRows } from './sales-order-apply-lines'
import { adoptLostSave, mergeSalesOrderLines, sameSalesOrderLines, type SalesOrderLineNote } from './sales-order-line-merge'
import { useSalesOrderDraft, type SalesOrderUpdate } from './useSalesOrderDraft'

export type SalesOrderConflict = { changedBy?: string; notes: SalesOrderLineNote[] }

type Version = { updatedAt: string | undefined; lines: SalesOrderForm['items'] }

/** The server's lines of an order (the detail and the update response hold the full rows). */
const versionOf = (order: { updatedAt?: string; items: unknown }): Version => ({
  updatedAt: order.updatedAt,
  lines: orderItemsToForm(order.items as Parameters<typeof orderItemsToForm>[0]),
})

const sentLines = (rows: SalesOrderPayload['items']): SalesOrderForm['items'] =>
  rows.map(({ id, ...row }) => ({ ...row, order_item_id: id }))

/** Remembers the stored lines that the save about to be sent leaves out. */
function noteDroppedLines(dropped: Set<string>, stored: SalesOrderForm['items'], sent: SalesOrderPayload['items']) {
  const ids = new Set(sent.map((row) => row.id))
  for (const { order_item_id: id } of stored) if (id && !ids.has(id)) dropped.add(id)
}

/** No response or a server error: the save may have been stored all the same. */
function mayBeStored(error: unknown) {
  const status = getHttpErrorStatus(error)
  return status === null || status >= 500
}

function changedByOf(error: unknown): string | undefined {
  const body = getApiErrorBody(error)
  const name = body?.changedBy ?? body?.params?.changedBy
  return typeof name === 'string' ? name : undefined
}

/**
 * The autosave of a stored order, safe against a second person in the same order: every save names the version it
 * is based on. A rejected (stale) save merges the other person's lines into the form and waits for the user.
 * While nothing is unsaved, their changes simply appear.
 */
export function useSyncedSalesOrderDraft(
  form: UseFormReturn<SalesOrderForm>,
  toPayload: (data: SalesOrderForm) => SalesOrderPayload,
  order: SalesOrder,
  { insert, move, remove }: SalesOrderLineRows,
) {
  const queryClient = useQueryClient()
  const [initial] = useState(() => versionOf(order))
  const versionRef = useRef<Version>(initial)
  /** Lines of saves without a readable answer since the last known version. */
  const unknownRef = useRef<SalesOrderForm['items'][]>([])
  /** Stored lines a save was sent without: they may be gone on the server. */
  const droppedRef = useRef(new Set<string>())
  /** Set while the merged form waits for the user; holds the rejection so later saves fail the same way. */
  const heldRef = useRef<{ error: unknown } | null>(null)
  const markSavedRef = useRef<(values: SalesOrderForm) => void>(() => undefined)
  const adoptContentRef = useRef<() => void>(() => undefined)
  const [conflict, setConflict] = useState<SalesOrderConflict | null>(null)

  /** Puts the server's lines into the form as the saved state. */
  const takeServerLines = useCallback(
    (latest: Version, formLines: SalesOrderForm['items']) => {
      versionRef.current = latest
      unknownRef.current = []
      markSavedRef.current({ ...form.getValues(), items: latest.lines })
      if (!sameSalesOrderLines(formLines, form.getValues('items'))) {
        applySalesOrderLines(form, { insert, move, remove }, formLines)
        adoptContentRef.current()
      }
    },
    [form, insert, move, remove],
  )

  const wrapUpdate = useCallback(
    (send: SalesOrderUpdate): SalesOrderUpdate => {
      const save = async (args: Parameters<SalesOrderUpdate>[0], mayRetry: boolean): ReturnType<SalesOrderUpdate> => {
        if (heldRef.current) throw heldRef.current.error
        noteDroppedLines(droppedRef.current, versionRef.current.lines, args.data.items)
        try {
          const saved = await send({
            ...args,
            data: { ...args.data, expectedUpdatedAt: versionRef.current.updatedAt },
          })
          versionRef.current = versionOf(saved)
          unknownRef.current = []
          return saved
        } catch (error: unknown) {
          if (mayBeStored(error)) unknownRef.current.push(sentLines(args.data.items))
          if (getErrorCode(error) !== 'SALES_ORDER_STALE') throw error
          const latest = versionOf(
            await queryClient.fetchQuery({ ...salesOrderDetailQueryOptions(args.id), staleTime: 0 }),
          )
          const base = versionRef.current.lines
          const sent = adoptLostSave(base, unknownRef.current, sentLines(args.data.items), latest.lines)
          // Nobody else changed the lines (only notes, the status or an own save without answer): save on top.
          if (mayRetry && sameSalesOrderLines(sent.base, latest.lines)) {
            versionRef.current = latest
            unknownRef.current = []
            const items = args.data.items.map((row, i) => ({ ...row, id: sent.mine[i].order_item_id }))
            return save({ ...args, data: { ...args.data, items } }, false)
          }
          const own = adoptLostSave(base, unknownRef.current, form.getValues('items'), latest.lines)
          const { items, notes } = mergeSalesOrderLines(own.base, own.mine, latest.lines)
          heldRef.current = { error }
          takeServerLines(latest, items)
          setConflict({ changedBy: changedByOf(error), notes })
          throw error
        }
      }
      return (args) => save(args, true)
    },
    [form, queryClient, takeServerLines],
  )

  const draft = useSalesOrderDraft(form, toPayload, order.id, wrapUpdate)
  const { markSaved, adoptContent, hasUnsavedEntries, flush } = draft
  useEffect(() => {
    markSavedRef.current = markSaved
    adoptContentRef.current = adoptContent
  })

  // Another person's newer version appears by itself, as long as the user has nothing unsaved.
  useEffect(() => {
    const known = versionRef.current.updatedAt
    if (!order.updatedAt || !known || order.updatedAt <= known) return
    if (heldRef.current || hasUnsavedEntries()) return
    const latest = versionOf(order)
    takeServerLines(latest, latest.lines)
  }, [order, hasUnsavedEntries, takeServerLines])

  const saveOwnChanges = () => {
    heldRef.current = null
    setConflict(null)
    void flush()
  }

  /** True while the server still has this line under its id, so a restored row may keep it. */
  const keepsLineId = useCallback(
    (lineId: string) =>
      !droppedRef.current.has(lineId) && versionRef.current.lines.some((line) => line.order_item_id === lineId),
    [],
  )

  return { ...draft, conflict, saveOwnChanges, keepsLineId }
}
