import { draftFromCheckIn, reconcileDraft, snapshotsEqual, type CheckInDraftSnapshot } from './check-in-draft'
import type { UnansweredDraft } from './check-in-send'
import type { WorkshopCheckIn } from '@/api/workshop-check-in'

/**
 * What this device knows about the server while a draft is open.
 *
 * `revision`, `saved` and `stored` describe one record: the one the draft is based on. They only move together
 * (`acknowledgeSave`, `rebaseDraft`, `takeRecord`). A draft sent on the revision of a record it does not contain
 * overwrites the change of a colleague without a conflict.
 */
export type CheckInDraftSync = {
  revision: number
  /** The draft fields of that record as this device sent or read them. */
  saved: CheckInDraftSnapshot | null
  /** The same fields as the server stored them: it drops double warning lights, for example. */
  stored: CheckInDraftSnapshot | null
  /** Set while the server lacks the draft: the revision it was typed on. A refetch does not move it. */
  unsent: { baseRevision: number } | null
  /** The save on its way, so that its own result is not taken for a change by someone else. */
  inFlight: UnansweredDraft | null
  /** Saves that have started and not ended, also while they wait in line: the server may still get another draft. */
  running: number
  unanswered: { current: UnansweredDraft[] }
  /** The draft the server refused for good. It is not sent again until it changes. */
  refused: CheckInDraftSnapshot | null
  /** The refused draft whose error the user has seen. */
  refusalShown: CheckInDraftSnapshot | null
  /** The newer revision whose conflict was already reported. */
  reportedRevision: number | null
  /** Counts how often server values went into the draft: a save started before that must not be repeated. */
  merges: number
  /** The next record replaces the draft. */
  hydrateFromServer: boolean
}

/** What a draft was typed on top of: tells a colleague's change from a field the user never touched. */
export type DraftBasis = {
  /** The record, as sent and as stored. */
  base: CheckInDraftSnapshot[]
  /** Own saves whose result is not known. */
  own: CheckInDraftSnapshot[]
}

/** A draft that is not on the page; a device copy written before the basis was stored has none. */
export type LocalCheckInDraft = { draft: CheckInDraftSnapshot; basis?: DraftBasis }

export function draftBasis(sync: CheckInDraftSync): DraftBasis {
  // A send from an older revision than the base has long been decided.
  const own = [sync.inFlight, ...sync.unanswered.current]
    .filter((sent) => sent !== null)
    .filter((sent) => sent.revision >= sync.revision)
    .map((sent) => sent.snapshot)
  return { base: [sync.saved, sync.stored].filter((content) => content !== null), own }
}

export function createDraftSync(): CheckInDraftSync {
  return {
    revision: 1,
    saved: null,
    stored: null,
    unsent: null,
    inFlight: null,
    running: 0,
    unanswered: { current: [] },
    refused: null,
    refusalShown: null,
    reportedRevision: null,
    merges: 0,
    hydrateFromServer: false,
  }
}

/** The server took `sent` and answered with `result`. */
export function acknowledgeSave(sync: CheckInDraftSync, sent: CheckInDraftSnapshot, result: WorkshopCheckIn) {
  // A newer record may have arrived while this save was on its way.
  if (result.revision < sync.revision) return
  sync.revision = result.revision
  sync.saved = sent
  sync.stored = draftFromCheckIn(result)
}

/** The draft becomes the content of this record. */
export function takeRecord(sync: CheckInDraftSync, content: CheckInDraftSnapshot, revision: number) {
  sync.revision = revision
  sync.saved = content
  sync.stored = content
  sync.reportedRevision = null
  sync.hydrateFromServer = false
  sync.merges += 1
}

/**
 * Puts the open draft on top of a newer record. Fields only the server changed are taken over. When both sides
 * changed a field, nothing moves: the draft stays on its old revision, so the server refuses it.
 */
export function rebaseDraft(sync: CheckInDraftSync, draft: CheckInDraftSnapshot, server: CheckInDraftSnapshot, revision: number) {
  const result = reconcileDraft({ server, ...draftBasis(sync), draft })
  if (result.conflict) return result
  sync.revision = revision
  sync.stored = server
  sync.reportedRevision = null
  if (result.serverChanged) sync.saved = server
  if (result.taken) sync.merges += 1
  return result
}

/**
 * The server refused a save because of `fresh`. Returns the open draft on top of that record, or null when the user
 * has to decide: both sides changed a field, or the check-in is completed.
 */
export function rebaseAfterRefusal(sync: CheckInDraftSync, draft: CheckInDraftSnapshot, fresh: WorkshopCheckIn) {
  if (fresh.status === 'COMPLETED') return null
  // The page has a newer record already.
  if (fresh.revision < sync.revision) return draft
  const { merged, conflict } = rebaseDraft(sync, draft, draftFromCheckIn(fresh), fresh.revision)
  if (conflict) return null
  if (sync.unsent) sync.unsent = holdsDraft(sync, merged) ? null : { baseRevision: fresh.revision }
  return merged
}

/** The server record this page knows has exactly this content. */
export function holdsDraft(sync: CheckInDraftSync, draft: CheckInDraftSnapshot): boolean {
  return sync.saved !== null && snapshotsEqual(sync.saved, draft)
}

/** Puts a draft from elsewhere on top of the record of this page; null when it is not known what it was typed on. */
export function mergeLocalDraft(sync: CheckInDraftSync, { draft, basis }: LocalCheckInDraft) {
  return basis && sync.stored ? reconcileDraft({ server: sync.stored, ...basis, draft }) : null
}

/** A restored draft brings the record it was typed on, which may be newer than the one on the page. */
export function adoptBasis(sync: CheckInDraftSync, basis: DraftBasis | undefined, revision: number) {
  if (!basis?.base.length) return
  sync.revision = revision
  sync.saved = basis.base[0]
  sync.stored = basis.base[basis.base.length - 1]
  sync.unanswered.current = basis.own.map((snapshot) => ({ snapshot, revision }))
}
