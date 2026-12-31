import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useQueryClient } from '@tanstack/react-query'
import {
  postCollectiveInvoice,
  refreshAfterCollectiveInvoice,
  type CollectiveInvoiceOverviewRow,
  type IssueCollectiveInvoiceRequest,
  type IssuedCollectiveInvoice,
} from '@/api/collective-invoice'
import { translateSalesApiError } from '@/features/sales/sales-api-error-i18n'
import { isUnclearAnswer, isValidatorUnavailable } from '@/lib/unclear-answer'

/** One confirmed row. Key and body never change, so sending it again cannot issue a second invoice. */
export type CollectiveRunItem = { row: CollectiveInvoiceOverviewRow; request: IssueCollectiveInvoiceRequest } & (
  | { state: 'waiting' | 'unclear' }
  | { state: 'issued'; invoice: IssuedCollectiveInvoice }
  | { state: 'failed'; error: string }
)

const isOpen = ({ state }: CollectiveRunItem) => state === 'waiting' || state === 'unclear'
const issuedCount = (items: readonly CollectiveRunItem[]) => items.filter(({ state }) => state === 'issued').length

const waitingItem = (row: CollectiveInvoiceOverviewRow, month: string): CollectiveRunItem => ({
  row,
  state: 'waiting',
  request: {
    recipientCustomerId: row.recipient.id,
    siteId: row.site.id,
    month,
    fingerprint: row.fingerprint,
    idempotencyKey: crypto.randomUUID(),
  },
})

/** `stopsRun`: the next rows would probably fail for the same reason, which is not theirs. */
type SentItem = { answered: CollectiveRunItem; stopsRun: boolean }

async function sendItem(item: CollectiveRunItem, textOf: (error: unknown) => string): Promise<SentItem> {
  const { row, request } = item
  const wasUnclear = item.state === 'unclear'
  try {
    return { answered: { row, request, state: 'issued', invoice: await postCollectiveInvoice(request) }, stopsRun: false }
  } catch (error: unknown) {
    if (isUnclearAnswer(error, wasUnclear, 'COLLECTIVE_INVOICE_CONCURRENT')) {
      return { answered: { row, request, state: 'unclear' }, stopsRun: !wasUnclear }
    }
    return { answered: { row, request, state: 'failed', error: textOf(error) }, stopsRun: isValidatorUnavailable(error) }
  }
}

type Sending = { send: (item: CollectiveRunItem) => Promise<SentItem>; isStopped: () => boolean; onChange: (items: readonly CollectiveRunItem[]) => void }

/**
 * Sends the open rows one after the other. A row that newly has no clear answer stops the run, and so does a check of the
 * e-invoice that is not available. A row that already had no clear answer does not, so it cannot hold back the others for good.
 */
async function sendOpen(items: readonly CollectiveRunItem[], { send, isStopped, onChange }: Sending): Promise<readonly CollectiveRunItem[]> {
  let next = items
  for (const item of items.filter(isOpen)) {
    if (isStopped()) return next
    const { answered, stopsRun } = await send(item)
    next = next.map((entry) => (entry === item ? answered : entry))
    onChange(next)
    if (stopsRun) return next
  }
  return next
}

/**
 * Issues several collective invoices, each with its own request. The page keeps the rows, so a new filter or a reload never
 * drops a request without a clear answer. `onIssued` runs before the lists are loaded again.
 */
export function useCollectiveInvoiceRun(onIssued: () => void) {
  const { t } = useTranslation('sales')
  const queryClient = useQueryClient()
  const [items, setItems] = useState<readonly CollectiveRunItem[]>([])
  const [busy, setBusy] = useState(false)
  const runningRef = useRef(false)
  const mountedRef = useRef(false)
  const leavingRef = useRef(false)
  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const run = async (queue: readonly CollectiveRunItem[]) => {
    if (runningRef.current) return
    runningRef.current = true
    leavingRef.current = false
    const isStopped = () => leavingRef.current || !mountedRef.current
    setBusy(true)
    setItems(queue)
    try {
      const send = (item: CollectiveRunItem) => sendItem(item, (error) => translateSalesApiError(t, error))
      const done = await sendOpen(queue, { send, isStopped, onChange: setItems })
      if (issuedCount(done) > issuedCount(queue) && !isStopped()) onIssued()
      await refreshAfterCollectiveInvoice(queryClient)
    } finally {
      runningRef.current = false
      setBusy(false)
    }
  }

  return {
    items,
    busy,
    /** A confirmed row has no answer yet; until it has one, no new run starts. */
    hasOpen: items.some(isOpen),
    start: (rows: readonly CollectiveInvoiceOverviewRow[], month: string) => run(rows.map((row) => waitingItem(row, month))),
    resend: () => run(items),
    /** The user leaves the page: the row on its way is the last one. */
    stop: () => {
      leavingRef.current = true
    },
  }
}

export type CollectiveInvoiceRun = ReturnType<typeof useCollectiveInvoiceRun>
