import { useCallback, useEffect, useState } from 'react'
import { useBankTransactionCandidates, type BankCandidate } from '@/api/useBankReconciliation'

const SEARCH_DEBOUNCE_MS = 250
const AMOUNT_PATTERN = /^\d{1,8}(?:[.,]\d{1,2})?$/

export type ManualAmountError = 'invalid' | 'tooHigh'

export type ConfirmTarget = {
  invoiceId: string
  invoiceNumber: string
  /** Manual amount with 2 decimals; null lets the API allocate the maximum. */
  amount: string | null
  /** Several invoices confirmed in one request (multi-select); invoiceId is the first of them. */
  allocations?: { invoiceId: string; invoiceNumber: string; amount: string }[]
  /** Write off the rest of this invoice with the confirmation (AUT-2915). */
  writeOff?: { invoiceId: string; reason: 'SKONTO' | 'SMALL_AMOUNT' }
  /** Why a bill marked "do not pay" is booked as paid (AUT-4911). */
  holdNote?: string
}

export function normalizeAmount(raw: string): string | null {
  const trimmed = raw.trim()
  if (!AMOUNT_PATTERN.test(trimmed)) return null
  return Number(trimmed.replace(',', '.')).toFixed(2)
}

/** Amount must be positive and at most the transfer remainder / open invoice amount (`max`). */
export function validateManualAmount(raw: string, max: string): ManualAmountError | null {
  const amount = normalizeAmount(raw)
  if (amount === null || Number(amount) <= 0) return 'invalid'
  return Math.round(Number(amount) * 100) > Math.round(Number(max) * 100) ? 'tooHigh' : null
}

function useDebounced(value: string): string {
  const [debounced, setDebounced] = useState(value)
  useEffect(() => {
    const timer = window.setTimeout(() => setDebounced(value), SEARCH_DEBOUNCE_MS)
    return () => window.clearTimeout(timer)
  }, [value])
  return debounced
}

export function useBankManualMatch(transactionId: string | null) {
  const [query, setQuery] = useState('')
  const [pick, setPick] = useState<BankCandidate | null>(null)
  const [amount, setAmount] = useState('')
  const [holdNote, setHoldNote] = useState('')
  const term = useDebounced(query)
  const candidatesQuery = useBankTransactionCandidates(transactionId, term)

  useEffect(() => {
    setQuery('')
    setPick(null)
    setAmount('')
    setHoldNote('')
  }, [transactionId])

  const choose = useCallback((candidate: BankCandidate) => {
    setPick(candidate)
    setAmount(candidate.suggestedAmount.replace('.', ','))
    setHoldNote('')
  }, [])
  const clear = useCallback(() => setPick(null), [])

  const error = pick ? validateManualAmount(amount, pick.suggestedAmount) : null
  const normalized = normalizeAmount(amount)
  const note = pick?.holdNoteRequired ? holdNote.trim() : undefined
  const holdNoteMissing = note === ''
  const target: ConfirmTarget | null =
    pick && !error && normalized && !holdNoteMissing
      ? { invoiceId: pick.invoiceId, invoiceNumber: pick.invoiceNumber, amount: normalized, ...(note ? { holdNote: note } : {}) }
      : null

  return {
    query,
    setQuery,
    candidatesQuery,
    hasTerm: term.trim().length > 0 && query.trim().length > 0,
    pick,
    amount,
    setAmount,
    holdNote,
    setHoldNote,
    holdNoteMissing,
    error,
    target,
    choose,
    clear,
  }
}

export type BankManualMatch = ReturnType<typeof useBankManualMatch>
