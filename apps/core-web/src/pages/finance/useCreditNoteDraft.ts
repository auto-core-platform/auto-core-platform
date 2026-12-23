import * as React from 'react'
import { useUpdateCreditNoteDraft, type CreditNoteResponseDto } from '@/api/useCreditNotes'
import { useDebouncedAutoSave } from '@/hooks/useDebouncedAutoSave'
import { useInvalidDateFields } from '@/hooks/useInvalidDateFields'
import { formatQuantityInput } from '@/lib/format'
import { isCreditDateLocked, readFiscalLockDay } from '@/lib/credit-note-date'
import { isBeforeDateInput } from '@/lib/date-utils'
import { toApiDecimalString } from '@/lib/decimal-input'
import { readCreditAmountNet } from '@/lib/credit-note-net-amount'
import { validateCreditQuantity, type CreditQuantityValidation } from '@/lib/credit-note-quantity'

export type DraftLineState = {
  originalItemId: string
  quantity: string
  /** Set on amount credits (price reduction): the line has no quantity to edit. */
  netAmount?: string
}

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
  const [date, setDate] = React.useState('')
  const [reason, setReason] = React.useState('')
  const [lines, setLines] = React.useState<DraftLineState[]>([])
  const [version, setVersion] = React.useState(1)
  /** Lock day the API named when it rejected the draft date; the field shows it until another date is chosen. */
  const [lockDay, setLockDay] = React.useState<string | null>(null)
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
      current.items.map((item) => ({
        originalItemId: item.originalInvoiceItemId,
        quantity: formatQuantityInput(item.quantity),
        netAmount: readCreditAmountNet(item.snapshot),
      })),
    )
    lastSavedRef.current = null
  }, [creditNoteId, creditNoteStatus])

  const remainingByItemId = React.useMemo(
    () => new Map((creditNote?.remainingLines ?? []).map((line) => [line.originalItemId, line])),
    [creditNote?.remainingLines],
  )

  const lineValidationErrors = React.useMemo(() => {
    const errors = new Map<string, CreditQuantityValidation>()
    for (const line of lines) {
      if (line.netAmount) continue
      const error = validateCreditQuantity(
        line.quantity,
        remainingByItemId.get(line.originalItemId)?.remainingQuantity,
      )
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
          lines: snapshot.lines.map((line) =>
            line.netAmount
              ? { originalItemId: line.originalItemId, netAmount: line.netAmount }
              : { originalItemId: line.originalItemId, quantity: toApiDecimalString(line.quantity) },
          ),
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
        setLockDay(readFiscalLockDay(error))
        throw error
      }
    },
    [saveDraft],
  )

  const { saveStatus, triggerAutoSave, flush, clearPendingSave, abortInFlightSave, markInvalid } = useDebouncedAutoSave({
    enabled: canEditDraft,
    save: persistDraft,
    shouldSave: (snapshot) =>
      Boolean(snapshot.reason.trim()) &&
      !isBeforeDateInput(snapshot.date, minDate) &&
      snapshot.lines.length > 0 &&
      snapshot.lines.every(
        (line) =>
          Boolean(line.netAmount) ||
          validateCreditQuantity(line.quantity, remainingByItemId.get(line.originalItemId)?.remainingQuantity) ===
          null,
      ),
  })

  const held = useHeldWhileDateInvalid(creditNoteId, triggerAutoSave, markInvalid)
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
    dateLockedDay: isCreditDateLocked(date, lockDay) ? lockDay : null,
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
