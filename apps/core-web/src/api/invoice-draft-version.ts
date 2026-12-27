import * as React from 'react'

import { normalizeApiError } from './api-error'
import type { Invoice } from './types'

/** Someone else saved the draft first; `changedBy` is empty when the server cannot name them. */
export type InvoiceDraftConflict = { changedBy?: string }

type Entry = {
  /** `updatedAt` of the draft the editor content is based on. */
  version?: string
  conflict: InvoiceDraftConflict | null
  /** Settles when the latest queued save has finished. */
  tail: Promise<unknown>
}

const entries = new Map<string, Entry>()
const listeners = new Set<() => void>()

function entryFor(invoiceId: string): Entry {
  let entry = entries.get(invoiceId)
  if (!entry) {
    entry = { conflict: null, tail: Promise.resolve() }
    entries.set(invoiceId, entry)
  }
  return entry
}

function emit() {
  listeners.forEach((listener) => listener())
}

/**
 * Call when the editor loads a draft: later saves are checked against this version (AUT-3323). The loaded
 * draft gets its own queue, so a save still running from an earlier load neither delays it nor moves its version.
 */
export function trackInvoiceDraftVersion(invoiceId: string, updatedAt: string | undefined) {
  entries.set(invoiceId, { version: updatedAt, conflict: null, tail: Promise.resolve() })
  emit()
}

/**
 * Sends the saves of one draft one after the other, each with the version the previous one returned, so that
 * a user's own quick edits never conflict. A save aborted while it still waits is skipped; a sent one always
 * completes, because its new version is needed for the next save.
 */
export function saveInvoiceDraftInOrder<T extends Pick<Invoice, 'updatedAt'>>(
  invoiceId: string,
  signal: AbortSignal | undefined,
  send: (expectedUpdatedAt: string | undefined) => Promise<T>,
): Promise<T> {
  const entry = entryFor(invoiceId)
  const run = entry.tail.then(async () => {
    signal?.throwIfAborted()
    try {
      const saved = await send(entry.version)
      if (entry.version) entry.version = saved.updatedAt
      return saved
    } catch (error) {
      const apiError = normalizeApiError(error)
      if (apiError?.code === 'INVOICE_DRAFT_VERSION_STALE') {
        entry.conflict = { changedBy: apiError.params.changedBy }
        emit()
      }
      throw error
    }
  })
  entry.tail = run.catch(() => undefined)
  return run
}

/** Resolves once every save queued so far for this draft has finished, also a failed one. */
export function waitForInvoiceDraftSaves(invoiceId: string): Promise<unknown> {
  return entryFor(invoiceId).tail
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export function useInvoiceDraftConflict(invoiceId: string): InvoiceDraftConflict | null {
  return React.useSyncExternalStore(subscribe, () => entries.get(invoiceId)?.conflict ?? null)
}
