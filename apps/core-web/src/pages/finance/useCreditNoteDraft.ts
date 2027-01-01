import * as React from 'react'
import { useUpdateCreditNoteDraft, type CreditNoteResponseDto } from '@/api/useCreditNotes'
import { useDebouncedAutoSave } from '@/hooks/useDebouncedAutoSave'
import { useInvalidDateFields } from '@/hooks/useInvalidDateFields'
import { formatQuantityInput } from '@/lib/format'
import { type BookingLock, useBookingLock } from '@/api/usePostingLock'
import { lockOfDay, refusedLock } from '@/features/posting-date/booking-lock'
import { isBeforeDateInput } from '@/lib/date-utils'
import {
  formatAmountInput,
  toApiDraftLine,
  validateDraftLine,
  type DraftLineError,
  type DraftLineState,
} from '@/lib/credit-note-draft-lines'
import { readCreditAmountNet } from '@/lib/credit-note-net-amount'

type DraftSnapshot = { date: string; reason: string; lines: DraftLineState[]; version: number }

const DATE_FIELDS = ['date'] as const

/**
 * While the date field holds a text that is no date, nothing is saved (AUT-3256): the latest change is held and sent
 * once the date is valid again. It also covers a change that was still waiting when the date turned invalid.
 */
function useHeldWhileDateInvalid(
  noteId: string | undefined,
  triggerAutoSave: (snapshot: DraftSnapshot) => Promise<void>,
  markInvalid: () => void,
) {
  const invalidDates = useInvalidDateFields(DATE_FIELDS)
  const blocked = invalidDates.hasInvalid
  const latestRef = React.useRef<DraftSnapshot | null>(null)
  const heldRef = React.useRef<DraftSnapshot | null>(null)

  React.useEffect(() => {
    latestRef.current = null
    heldRef.current = null
  }, [noteId])

  const trigger = React.useCallback(
    (snapshot: DraftSnapshot) => {
      latestRef.current = snapshot
      if (blocked) {
        heldRef.current = snapshot
        markInvalid()
        return
      }
      void triggerAutoSave(snapshot)
    },
    [blocked, markInvalid, triggerAutoSave],
  )

  React.useEffect(() => {
    if (blocked) {
      // A snapshot that was saved already is skipped by the save itself, so replaying it costs no request.
      heldRef.current ??= latestRef.current
      markInvalid()
      return
    }
    const held = heldRef.current
    heldRef.current = null
    if (held) trigger(held)
  }, [blocked, markInvalid, trigger])

  return { trigger, invalidDates }
}

/** The first render already shows the loaded fields, so no empty reason flashes as an error. */
const savedText = (creditNote: CreditNoteResponseDto | undefined) => creditNote ?? { date: '', reason: '' }

/** Editable draft state of a credit note: fields, quantity validation and debounced autosave. */
export function useCreditNoteDraft({
  id,
  creditNote,
  canEditDraft,
  minDate,
}: {
  id: string
  creditNote: CreditNoteResponseDto | undefined
  canEditDraft: boolean
  /** Original invoice day (`YYYY-MM-DD`): an earlier credit date is rejected by the API. */
  minDate?: string
}) {
  const updateDraft = useUpdateCreditNoteDraft()
  const [date, setDate] = React.useState(() => savedText(creditNote).date)
  const [reason, setReason] = React.useState(() => savedText(creditNote).reason)
  const [lines, setLines] = React.useState<DraftLineState[]>([])
  const [version, setVersion] = React.useState(1)
  /** What the API named when it rejected the draft date; the field shows it until another date is chosen. */
  const [refused, setRefused] = React.useState<BookingLock | null>(null)
  const knownLock = useBookingLock({ invoiceId: creditNote?.originalInvoiceId }, canEditDraft)
  const lastSavedRef = React.useRef<string | null>(null)
  /** Newest server version, also while a save is still updating the `version` state. */
  const versionRef = React.useRef(1)
  const latestCreditNoteRef = React.useRef(creditNote)
  const creditNoteId = creditNote?.id
  const creditNoteStatus = creditNote?.status

  React.useEffect(() => {
    latestCreditNoteRef.current = creditNote
  })

  // Draft fields reset only when the note id or status changes.
  // A refetch of the same draft must not discard unsaved edits.
  React.useEffect(() => {
    const current = latestCreditNoteRef.current
    if (!current) return
    setDate(current.date)
    setReason(current.reason)
    setVersion(current.version)
    versionRef.current = current.version
    setLines(
      current.items.map((item) => {
        const net = readCreditAmountNet(item.snapshot)
        return {
          originalItemId: item.originalInvoiceItemId,
          quantity: formatQuantityInput(item.quantity),
          netAmount: net === undefined ? undefined : formatAmountInput(net),
        }
      }),
    )
    lastSavedRef.current = null
  }, [creditNoteId, creditNoteStatus])

  const remainingByItemId = React.useMemo(
    () => new Map((creditNote?.remainingLines ?? []).map((line) => [line.originalItemId, line])),
    [creditNote?.remainingLines],
  )

  const lineValidationErrors = React.useMemo(() => {
    const errors = new Map<string, DraftLineError>()
    for (const line of lines) {
      const error = validateDraftLine(line, remainingByItemId.get(line.originalItemId))
      if (error) errors.set(line.originalItemId, error)
    }
    return errors
  }, [lines, remainingByItemId])

  const saveDraft = React.useCallback(
    async (snapshot: DraftSnapshot, signal: AbortSignal): Promise<number> => {
      const serialized = JSON.stringify({ date: snapshot.date, reason: snapshot.reason, lines: snapshot.lines })
      if (serialized === lastSavedRef.current) return versionRef.current

      const updated = await updateDraft.mutateAsync({
        id,
        payload: {
          expectedVersion: versionRef.current,
          date: snapshot.date,
          reason: snapshot.reason,
          lines: snapshot.lines.map(toApiDraftLine),
        },
        signal,
      })
      lastSavedRef.current = serialized
      versionRef.current = updated.version
      setVersion(updated.version)
      return updated.version
    },
    [id, updateDraft],
  )

  const persistDraft = React.useCallback(
    async (snapshot: DraftSnapshot, signal: AbortSignal) => {
      try {
        await saveDraft(snapshot, signal)
      } catch (error: unknown) {
        setRefused(refusedLock(error))
        throw error
      }
    },
    [saveDraft],
  )

  const isSaveable = React.useCallback(
    (snapshot: DraftSnapshot) =>
      Boolean(snapshot.reason.trim()) &&
      !isBeforeDateInput(snapshot.date, minDate) &&
      snapshot.lines.length > 0 &&
      snapshot.lines.every((line) => validateDraftLine(line, remainingByItemId.get(line.originalItemId)) === null),
    [minDate, remainingByItemId],
  )

  const { saveStatus, triggerAutoSave, flush, clearPendingSave, abortInFlightSave, markInvalid } = useDebouncedAutoSave({
    enabled: canEditDraft,
    save: persistDraft,
    shouldSave: isSaveable,
  })

  // Says "not saved" and warns on leave, instead of keeping an earlier "saved" (AUT-2951).
  const triggerIfSaveable = React.useCallback(
    async (snapshot: DraftSnapshot) => {
      if (isSaveable(snapshot)) await triggerAutoSave(snapshot)
      else markInvalid()
    },
    [isSaveable, markInvalid, triggerAutoSave],
  )

  const held = useHeldWhileDateInvalid(creditNoteId, triggerIfSaveable, markInvalid)
  const triggerUnlessDateInvalid = held.trigger

  const queueAutoSave = React.useCallback(
    (next: { date?: string; reason?: string; lines?: DraftLineState[] }) => {
      if (!canEditDraft) return
      triggerUnlessDateInvalid({
        date: next.date ?? date,
        reason: next.reason ?? reason,
        lines: next.lines ?? lines,
        version,
      })
    },
    [canEditDraft, date, lines, reason, triggerUnlessDateInvalid, version],
  )

  return {
    date,
    reason,
    lines,
    version,
    setDate,
    setReason,
    setLines,
    remainingByItemId,
    lineValidationErrors,
    hasInvalidLines: lineValidationErrors.size > 0,
    dateBeforeInvoice: isBeforeDateInput(date, minDate),
    knownLock,
    dateLock: lockOfDay(date, refused, knownLock),
    saveStatus,
    saveDraft,
    flush,
    queueAutoSave,
    clearPendingSave,
    abortInFlightSave,
    invalidDates: held.invalidDates,
  }
}

export type CreditNoteDraft = ReturnType<typeof useCreditNoteDraft>
