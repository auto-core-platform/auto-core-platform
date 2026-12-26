import { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import type { DataTablePendingRowMeta } from '@/components/data-table/data-table-states'
import { getErrorStatus, getPermissionAwareErrorMessage } from '@/lib/error-utils'
import { generateId } from '@/lib/id'

export type PendingCreateRow<TRow> = TRow & DataTablePendingRowMeta & { pendingFailure?: string; pendingError?: unknown }

type Entry<TRow, TPayload> = {
  row: PendingCreateRow<TRow>
  payload: TPayload
  /** Set once the server confirmed; the row stays until the list holds data fetched after this moment. */
  settled?: { serverId: string; settledAt: number }
  /** The server row, loaded after the confirmation: it stays pinned on top until the list holds it (any sort position). */
  confirmed?: TRow
}

/** A confirmed placeholder never outlives this: a list that does not reload on its own must not keep it loading. */
export const SETTLED_PENDING_ROW_MAX_MS = 5000

type Options<TPayload, TRow extends { id: string }> = {
  create: (payload: TPayload) => Promise<{ id: string }>
  /** Presentation-only row: entered descriptive values, no number, price or actions (ADR-0036 R1). */
  buildRow: (localId: string, payload: TPayload) => TRow
  serverRows: TRow[]
  /** `dataUpdatedAt` of the list query. */
  dataUpdatedAt: number
  describeError: (error: unknown) => string
  /**
   * Loads the created row after the confirmation. It is then shown as a real row on top, however the list is sorted,
   * until the list itself holds it. A failed load falls back to the bounded placeholder.
   */
  loadCreated?: (id: string) => Promise<TRow>
  /** Identifies the list's query (search, filter, sort): a pinned row is dropped when it changes. */
  resetKey?: string
  onCreated?: (created: { id: string }, payload: TPayload) => void
  /** Called once per refused create, after the row got its failure message. */
  onFailed?: (error: unknown) => void
  /** True when something else takes the refused create over (a dialog): the row goes without a message. */
  takeOverFailure?: (error: unknown, payload: TPayload) => boolean
}

/**
 * Server-confirmed create behind a pending row (ADR-0036 R1, creates). The row is local state: it never enters the
 * query cache, so it cannot reach selection, exports, totals or the cursor chain. On success the list refetches and
 * the server row replaces the placeholder once; on failure the row stays with the entered values and a message until
 * dismissed or taken back into the form (`reopen`). There is no Retry: these creates have no deduplication contract, so a retry after a lost response could
 * create the record twice.
 */
export function useListPendingCreate<TPayload, TRow extends { id: string }>({
  create,
  buildRow,
  serverRows,
  dataUpdatedAt,
  describeError,
  loadCreated,
  resetKey,
  onCreated,
  onFailed,
  takeOverFailure,
}: Options<TPayload, TRow>) {
  const [entries, setEntries] = useState<Entry<TRow, TPayload>[]>([])

  const patch = useCallback((localId: string, change: (entry: Entry<TRow, TPayload>) => Entry<TRow, TPayload>) => {
    setEntries((current) => current.map((entry) => (entry.row.id === localId ? change(entry) : entry)))
  }, [])

  const submit = useCallback(
    (payload: TPayload) => {
      const localId = generateId()
      const row = { ...buildRow(localId, payload), __dataTablePending: true as const }
      setEntries((current) => [{ row, payload }, ...current])
      void create(payload).then(
        (created) => {
          patch(localId, (entry) => ({ ...entry, settled: { serverId: created.id, settledAt: Date.now() } }))
          onCreated?.(created, payload)
          void loadCreated?.(created.id).then(
            (confirmed) => {
              if (confirmed.id === created.id) patch(localId, (entry) => ({ ...entry, confirmed }))
            },
            () => undefined,
          )
        },
        (error: unknown) => {
          if (takeOverFailure?.(error, payload)) {
            setEntries((current) => current.filter((entry) => entry.row.id !== localId))
            return
          }
          patch(localId, (entry) => ({ ...entry, row: { ...entry.row, pendingFailure: describeError(error), pendingError: error } }))
          onFailed?.(error)
        },
      )
    },
    [buildRow, create, describeError, loadCreated, onCreated, onFailed, takeOverFailure, patch],
  )

  const oldestSettledAt = entries.reduce<number | undefined>(
    (oldest, { settled, confirmed }) => (settled && !confirmed && (oldest === undefined || settled.settledAt < oldest) ? settled.settledAt : oldest),
    undefined,
  )
  useEffect(() => {
    if (oldestSettledAt === undefined) return
    const timer = setTimeout(
      () => {
        const cutoff = Date.now() - SETTLED_PENDING_ROW_MAX_MS
        setEntries((current) => current.filter(({ settled, confirmed }) => !settled || confirmed || settled.settledAt > cutoff))
      },
      Math.max(0, oldestSettledAt + SETTLED_PENDING_ROW_MAX_MS - Date.now()),
    )
    return () => clearTimeout(timer)
  }, [oldestSettledAt])

  // A pinned row lasts until the next reload: gone once the list holds it, or when the list's query changes.
  const previousResetKey = useRef(resetKey)
  useEffect(() => {
    const queryChanged = previousResetKey.current !== resetKey
    previousResetKey.current = resetKey
    setEntries((current) => {
      const next = current.filter(
        ({ settled, confirmed }) =>
          !confirmed || !settled || (!queryChanged && !serverRows.some((row) => row.id === settled.serverId)),
      )
      return next.length === current.length ? current : next
    })
  }, [resetKey, serverRows])

  const dismiss = useCallback((localId: string) => {
    setEntries((current) => current.filter((entry) => entry.row.id !== localId))
  }, [])

  /** Takes a failed row back: removes the placeholder and returns what was entered plus the refusal, for a pre-filled form. */
  const reopen = useCallback(
    (localId: string): ReopenedCreate<TPayload> | undefined => {
      const entry = entries.find((candidate) => candidate.row.id === localId)
      if (!entry || entry.settled) return undefined
      setEntries((current) => current.filter((candidate) => candidate.row.id !== localId))
      return { payload: entry.payload, error: entry.row.pendingError, message: entry.row.pendingFailure ?? '' }
    },
    [entries],
  )

  const rows = useMemo<Array<TRow | PendingCreateRow<TRow>>>(() => {
    const visible = entries.filter(({ settled, confirmed }) => {
      if (!settled) return true
      if (serverRows.some((row) => row.id === settled.serverId)) return false
      if (confirmed) return true
      // shortcut: millisecond clock. The create refetch starts before the settle callback runs, so a fetch landing in
      // the same ms is the create refetch; the rare unrelated fetch from that ms drops the row early and the next one fills it.
      return dataUpdatedAt < settled.settledAt
    })
    return [...visible.map(({ row, confirmed }) => confirmed ?? row), ...serverRows]
  }, [dataUpdatedAt, entries, serverRows])

  return { rows, submit, dismiss, reopen }
}

/** A failed create taken back: what was entered, the refusal, and the row's message for it. */
export type ReopenedCreate<TPayload> = { payload: TPayload; error: unknown; message: string }

/**
 * "Bearbeiten" after any refused create: takes the failed row back (`reopen`) and keeps what was entered plus the
 * refusal as `draft` until the create form has taken it over (`clearDraft`).
 */
export function useReopenedCreate<TPayload>(reopen: (localId: string) => ReopenedCreate<TPayload> | undefined) {
  const [draft, setDraft] = useState<ReopenedCreate<TPayload> | null>(null)
  const edit = useCallback(
    (localId: string) => {
      const reopened = reopen(localId)
      if (reopened) setDraft(reopened)
    },
    [reopen],
  )
  const clearDraft = useCallback(() => setDraft(null), [])
  return { draft, edit, clearDraft }
}

/** A lost response (no HTTP status) is "not confirmed"; a 403 gets the permission text; any other refusal the fallback. */
export function describePendingCreateError(error: unknown, text: { unconfirmed: string; failed: string }): string {
  return getErrorStatus(error) === null ? text.unconfirmed : getPermissionAwareErrorMessage(error, text.failed)
}
