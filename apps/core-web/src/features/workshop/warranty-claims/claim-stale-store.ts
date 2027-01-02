import { useSyncExternalStore } from 'react'
import type { MutableRefObject } from 'react'

import type { WarrantyClaimStatus } from '@/api/types'
import { getClientSessionGeneration } from '@/auth/client-session-reset'
import type { ClaimBase, DraftField } from './claim-save-base'
import type { WarrantyClaimDraft } from './warranty-claim-form'

/** The refs of the editor that holds a refused draft. */
export type ClaimEditRefs = {
  latest: MutableRefObject<WarrantyClaimDraft>
  saved: MutableRefObject<WarrantyClaimDraft>
  base: MutableRefObject<ClaimBase>
  /** Entries of a refused status dialog. They are saved only once the advisor chose them. */
  refused: MutableRefObject<DraftField[]>
}

export type ClaimReview = {
  conflicts: DraftField[]
  status: WarrantyClaimStatus
  /** The badge of the new status when somebody else changed it, else null. */
  movedTo: string | null
  /** The reloaded claim as a draft: the other person's values. */
  theirs: WarrantyClaimDraft
  /** Whether the choice is on screen. Kept here: a new status mounts the editor anew. */
  open: boolean
}

export type HeldClaimEdit = { refs: ClaimEditRefs; review: ClaimReview | null; generation: number }

/**
 * AUT-4236: refused drafts, kept outside the editor: it is mounted anew when the claim's status changes or
 * another claim is picked, and the typed text must survive that. An earlier user's or tenant's draft is never
 * returned.
 */
const held = new Map<string, HeldClaimEdit>()
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

export function readHeldClaimEdit(claimId: string): HeldClaimEdit | null {
  const entry = held.get(claimId)
  return entry && entry.generation === getClientSessionGeneration() ? entry : null
}

export function holdClaimEdit(claimId: string, refs: ClaimEditRefs, review: ClaimReview | null = null): void {
  held.set(claimId, { refs, review, generation: getClientSessionGeneration() })
  notify()
}

export function releaseClaimEdit(claimId: string): void {
  if (held.delete(claimId)) notify()
}

export function useHeldClaimEdit(claimId: string): HeldClaimEdit | null {
  const snapshot = () => readHeldClaimEdit(claimId)
  return useSyncExternalStore(subscribe, snapshot, snapshot)
}
