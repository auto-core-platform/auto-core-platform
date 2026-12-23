import { useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { normalizeApiError } from '@/api/api-error'
import { vendorKeys } from '@/api/vendor-keys'
import { vendorDetailQuery } from '@/api/vendors'
import type { Vendor } from '@/api/types'

/** AUT-3701: saves send only the changed fields, with the values they were based on. */

export function diffVendorFields<P extends object>(draft: P, base: P) {
  const data: Partial<P> = {}
  const expected: Partial<P> = {}
  for (const key of Object.keys(draft) as Array<keyof P>) {
    if (JSON.stringify(draft[key]) === JSON.stringify(base[key])) continue
    data[key] = draft[key]
    expected[key] = base[key]
  }
  return { data, expected, isEmpty: Object.keys(data).length === 0 }
}

type DraftState<D> = { draft: D; base: D; seen: string }

/** Untouched fields follow the server; touched fields keep the input and the value it was based on. */
function follow<D extends Record<string, string>>(state: DraftState<D>, server: D): Pick<DraftState<D>, 'draft' | 'base'> {
  const draft: Record<string, string> = { ...state.draft }
  const base: Record<string, string> = { ...state.base }
  for (const key of Object.keys(server)) {
    if (draft[key] !== base[key]) continue
    draft[key] = server[key]
    base[key] = server[key]
  }
  return { draft: draft as D, base: base as D }
}

export function useVendorFieldDraft<D extends Record<string, string>>(server: D) {
  const seen = JSON.stringify(server)
  const [state, setState] = useState<DraftState<D>>(() => ({ draft: server, base: server, seen }))
  if (state.seen !== seen) setState({ ...follow(state, server), seen })
  return {
    draft: state.draft,
    base: state.base,
    setField: (field: keyof D, value: string) =>
      setState((previous) => ({ ...previous, draft: { ...previous.draft, [field]: value } })),
    /** After a successful save. */
    reset: (saved: D) => setState((previous) => ({ ...previous, draft: saved, base: saved })),
    /** After a conflict: the next save is based on the values the user has now been shown. */
    rebase: (fresh: D) => setState((previous) => ({ ...previous, base: fresh, draft: follow(previous, fresh).draft })),
  }
}

type VendorConflict = {
  actor: string | null
  fields: string[]
  /** The vendor as stored now; null when it could not be loaded. */
  current: Vendor | null
}

export function useVendorConflict(vendorId: string) {
  const queryClient = useQueryClient()
  const [conflict, setConflict] = useState<VendorConflict | null>(null)

  /** True for a 409 VENDOR_CHANGED_CONFLICT; loads the new values and hands them to `onCurrent`. */
  const handle = async (error: unknown, onCurrent: (current: Vendor) => void) => {
    const normalized = normalizeApiError(error)
    if (normalized?.code !== 'VENDOR_CHANGED_CONFLICT') return false
    const current = await queryClient
      .fetchQuery({ ...vendorDetailQuery(vendorId), staleTime: 0 })
      .catch(() => null)
    if (current) onCurrent(current)
    setConflict({
      actor: normalized.params.changedBy || null,
      fields: (normalized.params.fields ?? '').split(',').filter(Boolean),
      current,
    })
    void queryClient.invalidateQueries({ queryKey: vendorKeys.all })
    return true
  }

  return { conflict, clear: () => setConflict(null), handle }
}
