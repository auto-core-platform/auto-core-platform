import { useState } from 'react'
import { LOANER_DAMAGE_MAX_DRAFTS, type LoanerDamageDraft, type LoanerDamageZone } from './loaner-damage'

type Entry = { zone: LoanerDamageZone | null; note: string; photo?: string }
export type LoanerDamageMissing = 'zone' | 'note'

const EMPTY_ENTRY: Entry = { zone: null, note: '' }

function missingField(entry: Entry): LoanerDamageMissing | null {
  if (!entry.zone) return 'zone'
  return entry.note.trim() === '' ? 'note' : null
}

/** New damages of one protocol: the added drafts plus the entry that is still being typed. */
export function useLoanerDamageCapture() {
  const [drafts, setDrafts] = useState<LoanerDamageDraft[]>([])
  const [entry, setEntry] = useState<Entry>(EMPTY_ENTRY)
  const [flagged, setFlagged] = useState(false)
  /** A new object asks the form to jump to the named field. */
  const [jump, setJump] = useState<{ field: LoanerDamageMissing } | null>(null)

  const begun = entry.zone !== null || entry.photo !== undefined || entry.note.trim() !== ''
  const missing = missingField(entry)

  function patch(change: Partial<Entry>) {
    setEntry((current) => ({ ...current, ...change }))
  }

  function clear() {
    setEntry(EMPTY_ENTRY)
    setFlagged(false)
  }

  function withEntry(): LoanerDamageDraft[] {
    return [...drafts, { key: crypto.randomUUID(), zone: entry.zone!, note: entry.note.trim(), photoDataUrl: entry.photo }]
  }

  function flag(focus: boolean) {
    setFlagged(true)
    if (focus && missing) setJump({ field: missing })
  }

  function add() {
    if (missing) return flag(true)
    setDrafts(withEntry())
    clear()
  }

  /** The damages to save, a begun entry included; null when that entry still misses a field (flagged). */
  function collect({ focus }: { focus: boolean }): LoanerDamageDraft[] | null {
    if (!begun) return drafts
    if (!missing) return withEntry()
    flag(focus)
    return null
  }

  return {
    drafts,
    entry,
    patch,
    add,
    clear,
    collect,
    begun,
    dirty: begun || drafts.length > 0,
    error: flagged ? missing : null,
    jump,
    full: drafts.length >= LOANER_DAMAGE_MAX_DRAFTS,
    remove: (key: string) => setDrafts((current) => current.filter((draft) => draft.key !== key)),
  }
}

export type LoanerDamageCapture = ReturnType<typeof useLoanerDamageCapture>
