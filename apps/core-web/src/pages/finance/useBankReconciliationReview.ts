import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Check, EyeOff, Undo2, Upload } from 'lucide-react'
import { toast } from 'sonner'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import {
  isOpenBankTransaction,
  useBankTransactions,
  useBankTransactionSuggestions,
  useConfirmBankTransaction,
  useIgnoreBankTransaction,
  useImportBankStatement,
  useUndoBankTransaction,
  type BankSuggestion,
  type BankTransactionItem,
  type BankTransactionStatus,
} from '@/api/useBankReconciliation'
import { getClientSessionGeneration } from '@/auth/client-session-reset'
import type { BankUndoDialogTarget } from '@/components/finance/bank-reconciliation-parts'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { publishSelectionPaletteSection } from '@/features/actions/selection-palette-store'
import {
  clearUndoEligibleEntry,
  getBankUndoEligibleEntry,
  isUndoInFlight,
  runUndoInFlight,
  setBankUndoEligibleEntry,
  setBankUndoRunner,
  useBankUndoEligibleEntry,
} from '@/features/interaction/undo-eligible-entry-store'
import { useShortcutHandler } from '@/features/shortcuts/shortcut-dispatcher'
import { formatCurrency } from '@/lib/format'
import { getErrorCode, getErrorMessage, getHttpErrorStatus } from '@/lib/error-utils'

const UNDO_TOAST_DURATION_MS = 6000

function parseStatusFilter(raw: string | null): BankTransactionStatus {
  if (raw === 'MATCHED' || raw === 'IGNORED') return raw
  return 'UNMATCHED'
}

function isBankTransactionUndoEligible(tx: BankTransactionItem | null): boolean {
  if (!tx) return false
  return tx.status === 'MATCHED' || (tx.status === 'IGNORED' && tx.is_credit)
}

function toUndoDialogTarget(tx: BankTransactionItem): BankUndoDialogTarget | null {
  if (tx.status !== 'MATCHED' && tx.status !== 'IGNORED') return null
  return {
    transactionId: tx.id,
    expectedVersion: tx.version,
    status: tx.status,
    remitterName: tx.remitter_name,
    amount: tx.status === 'MATCHED' ? (tx.latest_allocation_amount ?? tx.amount) : tx.amount,
    invoiceNumber:
      tx.status === 'MATCHED' && tx.latest_allocation_amount
        ? (tx.latest_allocation_invoice_number ?? undefined)
        : undefined,
  }
}

function shouldSkipEnterShortcut(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.closest('[data-action-id]') !== null) return true
  if (target.closest('[data-row-id], [data-suggestion-index]') !== null) return false
  return target.closest('button, a, [role="menuitem"]') !== null
}

function resolveSelectedTransaction(
  transactions: readonly BankTransactionItem[],
  selectedTxId: string | null,
): BankTransactionItem | null {
  if (transactions.length === 0) return null
  return transactions.find((tx) => tx.id === selectedTxId) ?? transactions[0]
}

function nextTransactionIdAfterRemoval(
  transactions: readonly BankTransactionItem[],
  removedId: string,
): string | null {
  const currentIdx = transactions.findIndex((tx) => tx.id === removedId)
  return transactions[currentIdx + 1]?.id ?? transactions[currentIdx - 1]?.id ?? null
}

function dispatchBankShortcut(
  key: string,
  event: KeyboardEvent,
  handlers: {
    moveSelection: (delta: -1 | 1) => void
    pickSuggestion: (index: number) => boolean
    confirmSelected: () => boolean
    ignoreSelected: () => boolean
  },
): boolean {
  if (key === 'arrowdown') {
    handlers.moveSelection(1)
    return true
  }
  if (key === 'arrowup') {
    handlers.moveSelection(-1)
    return true
  }
  if (key === '1' || key === '2' || key === '3') {
    return handlers.pickSuggestion(Number(key) - 1)
  }
  if (key === 'enter' && !shouldSkipEnterShortcut(event.target)) {
    event.preventDefault()
    return handlers.confirmSelected()
  }
  if (key === 'i') {
    return handlers.ignoreSelected()
  }
  return false
}

function clearMatchingUndoEntry(transactionId: string) {
  if (getBankUndoEligibleEntry()?.transactionId === transactionId) {
    clearUndoEligibleEntry()
  }
}

function isTerminalUndoError(error: unknown): boolean {
  const status = getHttpErrorStatus(error)
  return status === 403 || status === 404 || status === 409
}

type UndoMeta = Omit<BankUndoDialogTarget, 'transactionId' | 'expectedVersion' | 'allocationId' | 'status'>

function buildFallbackUndoTarget(
  current: NonNullable<ReturnType<typeof getBankUndoEligibleEntry>>,
  lastMeta: UndoMeta | null,
): BankUndoDialogTarget {
  return {
    transactionId: current.transactionId,
    expectedVersion: current.expectedVersion,
    allocationId: current.allocationId,
    status: current.status,
    remitterName: lastMeta?.remitterName ?? current.label,
    amount: lastMeta?.amount ?? '0',
  }
}

function resolveUndoDialogTarget(
  selectedTx: BankTransactionItem | null,
  lastMeta: UndoMeta | null,
): BankUndoDialogTarget | null {
  if (isBankTransactionUndoEligible(selectedTx) && selectedTx) {
    return toUndoDialogTarget(selectedTx)
  }
  const current = getBankUndoEligibleEntry()
  return current ? buildFallbackUndoTarget(current, lastMeta) : null
}

function useBankReconciliationUndo(onRestored: (id: string) => void) {
  const { t } = useTranslation('finance')
  const undoMutation = useUndoBankTransaction()
  const undoEntry = useBankUndoEligibleEntry()
  const undoToastIdRef = useRef<string | number | null>(null)
  const lastUndoMetaRef = useRef<UndoMeta | null>(null)
  const [undoDialogTarget, setUndoDialogTarget] = useState<BankUndoDialogTarget | null>(null)

  const dismissUndoToast = useCallback(() => {
    if (undoToastIdRef.current !== null) {
      toast.dismiss(undoToastIdRef.current)
      undoToastIdRef.current = null
    }
  }, [])

  const executeUndo = useCallback(
    async (target: {
      transactionId: string
      expectedVersion: number
      allocationId?: string
      status?: 'MATCHED' | 'IGNORED'
    }) => {
      if (isUndoInFlight()) return
      dismissUndoToast()
      try {
        const restored = await runUndoInFlight(() => undoMutation.mutateAsync(target))
        if (!restored) return
        clearMatchingUndoEntry(target.transactionId)
        onRestored(restored.id)
        toast.success(
          target.status === 'IGNORED'
            ? t('bankReconciliation.toast.undoneIgnore')
            : t('bankReconciliation.toast.undone'),
        )
      } catch (error: unknown) {
        if (isTerminalUndoError(error)) {
          clearMatchingUndoEntry(target.transactionId)
        }
        toast.error(
          getErrorCode(error) === 'FISCAL_PERIOD_LOCKED'
            ? getErrorMessage(error, t('bankReconciliation.toast.undoFailed'))
            : t('bankReconciliation.toast.undoFailed'),
        )
      } finally {
        setUndoDialogTarget(null)
      }
    },
    [dismissUndoToast, onRestored, t, undoMutation],
  )

  const handleFastUndo = useCallback(async () => {
    const current = getBankUndoEligibleEntry()
    if (!current) return
    await executeUndo({
      transactionId: current.transactionId,
      expectedVersion: current.expectedVersion,
      allocationId: current.allocationId,
      status: current.status,
    })
  }, [executeUndo])

  useEffect(() => {
    setBankUndoRunner(() => {
      void handleFastUndo()
    })
    return () => setBankUndoRunner(null)
  }, [handleFastUndo])

  const recordUndoAndNotify = useCallback(
    (
      entry: {
        transactionId: string
        expectedVersion: number
        allocationId?: string
        label: string
        status: 'MATCHED' | 'IGNORED'
        remitterName: string | null
        amount: string
      },
      message: string,
    ) => {
      dismissUndoToast()
      lastUndoMetaRef.current = {
        remitterName: entry.remitterName,
        amount: entry.amount,
      }
      setBankUndoEligibleEntry({
        actionId: ENTITY_ACTION_IDS.bankTransactionUndo,
        transactionId: entry.transactionId,
        expectedVersion: entry.expectedVersion,
        allocationId: entry.allocationId,
        label: entry.label,
        status: entry.status,
        contextGeneration: getClientSessionGeneration(),
      })
      undoToastIdRef.current = toast.success(message, {
        duration: UNDO_TOAST_DURATION_MS,
        action: {
          label: t('bankReconciliation.actions.undo'),
          onClick: () => {
            void handleFastUndo()
          },
        },
      })
    },
    [dismissUndoToast, handleFastUndo, t],
  )

  const openUndoConfirmation = useCallback((selectedTx: BankTransactionItem | null) => {
    if (isUndoInFlight()) return
    const target = resolveUndoDialogTarget(selectedTx, lastUndoMetaRef.current)
    if (target) {
      setUndoDialogTarget(target)
    }
  }, [])

  return {
    undoEntry,
    undoDialogTarget,
    setUndoDialogTarget,
    isUndoing: undoMutation.isPending,
    executeUndo,
    recordUndoAndNotify,
    openUndoConfirmation,
  }
}

function useBankReconciliationPalette(params: {
  canManageReconciliation: boolean
  isOpenTx: boolean
  canIgnore: boolean
  hasSuggestion: boolean
  canUndo: boolean
  onConfirm: () => void
  onIgnore: () => void
  onUndo: () => void
  onUpload: () => void
}) {
  const { t } = useTranslation('finance')
  const {
    canManageReconciliation,
    isOpenTx,
    canIgnore,
    hasSuggestion,
    canUndo,
    onConfirm,
    onIgnore,
    onUndo,
    onUpload,
  } = params

  useEffect(() => {
    if (!canManageReconciliation) {
      publishSelectionPaletteSection(null)
      return () => publishSelectionPaletteSection(null)
    }
    const items = [
      ...(isOpenTx && hasSuggestion
        ? [{ id: ENTITY_ACTION_IDS.bankTransactionConfirm, label: t('bankReconciliation.actions.confirm'), description: '', icon: Check, onSelect: onConfirm }]
        : []),
      ...(canIgnore
        ? [{ id: ENTITY_ACTION_IDS.bankTransactionIgnore, label: t('bankReconciliation.actions.ignore'), description: '', icon: EyeOff, onSelect: onIgnore }]
        : []),
      ...(canUndo
        ? [{ id: ENTITY_ACTION_IDS.bankTransactionUndo, label: t('bankReconciliation.actions.undo'), description: '', icon: Undo2, onSelect: onUndo }]
        : []),
      { id: ENTITY_ACTION_IDS.bankStatementUpload, label: t('bankReconciliation.uploadStatement'), description: '', icon: Upload, onSelect: onUpload },
    ]
    publishSelectionPaletteSection({ heading: t('bankReconciliation.cmdk.heading'), items })
    return () => publishSelectionPaletteSection(null)
  }, [canUndo, hasSuggestion, isOpenTx, canIgnore, canManageReconciliation, onConfirm, onIgnore, onUndo, onUpload, t])
}

function useBankReconciliationMutations(params: {
  transactions: readonly BankTransactionItem[]
  selectedTx: BankTransactionItem | null
  selectedSuggestion: BankSuggestion | null
  setSelectedTxId: (id: string | null) => void
  recordUndoAndNotify: (
    entry: {
      transactionId: string
      expectedVersion: number
      allocationId?: string
      label: string
      status: 'MATCHED' | 'IGNORED'
      remitterName: string | null
      amount: string
    },
    message: string,
  ) => void
}) {
  const { t } = useTranslation('finance')
  const { transactions, selectedTx, selectedSuggestion, setSelectedTxId, recordUndoAndNotify } = params
  const importMutation = useImportBankStatement()
  const confirmMutation = useConfirmBankTransaction()
  const ignoreMutation = useIgnoreBankTransaction()

  const handleConfirm = useCallback(async () => {
    if (!selectedTx || !selectedSuggestion || confirmMutation.isPending) return
    const nextTxId = nextTransactionIdAfterRemoval(transactions, selectedTx.id)
    try {
      const result = await confirmMutation.mutateAsync({
        transactionId: selectedTx.id,
        transactionVersion: selectedTx.version,
        invoiceId: selectedSuggestion.invoiceId,
      })
      const remaining = Number(result.unallocatedAmount)
      setSelectedTxId(remaining > 0 ? selectedTx.id : nextTxId)
      recordUndoAndNotify(
        {
          transactionId: result.id,
          expectedVersion: result.version,
          allocationId: result.allocations.find((a) => a.invoiceId === selectedSuggestion.invoiceId)?.id,
          label: selectedSuggestion.invoiceNumber,
          status: 'MATCHED',
          remitterName: selectedTx.remitter_name,
          amount: selectedTx.amount,
        },
        remaining > 0
          ? t('bankReconciliation.toast.confirmedPartial', {
              invoiceNumber: selectedSuggestion.invoiceNumber,
              remaining: formatCurrency(remaining),
            })
          : t('bankReconciliation.toast.confirmed', { invoiceNumber: selectedSuggestion.invoiceNumber }),
      )
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('bankReconciliation.toast.confirmFailed')))
    }
  }, [confirmMutation, recordUndoAndNotify, selectedSuggestion, selectedTx, setSelectedTxId, t, transactions])

  const handleIgnore = useCallback(async () => {
    if (!selectedTx || ignoreMutation.isPending) return
    const nextTxId = nextTransactionIdAfterRemoval(transactions, selectedTx.id)
    try {
      const result = await ignoreMutation.mutateAsync({
        transactionId: selectedTx.id,
        expectedVersion: selectedTx.version,
        reason: t('bankReconciliation.ignoreDefaultReason'),
      })
      setSelectedTxId(nextTxId)
      recordUndoAndNotify(
        {
          transactionId: result.id,
          expectedVersion: result.version,
          label: selectedTx.remitter_name ?? selectedTx.bank_ref,
          status: 'IGNORED',
          remitterName: selectedTx.remitter_name,
          amount: selectedTx.amount,
        },
        t('bankReconciliation.toast.ignored'),
      )
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('bankReconciliation.toast.ignoreFailed')))
    }
  }, [ignoreMutation, recordUndoAndNotify, selectedTx, setSelectedTxId, t, transactions])

  const handleUploadFile = useCallback(
    async (file: File) => {
      try {
        const result = await importMutation.mutateAsync(file)
        toast.success(
          t('bankReconciliation.uploadSuccess', {
            imported: result.importedCount,
            duplicates: result.duplicateCount,
          }),
        )
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, t('bankReconciliation.uploadFailed')))
      }
    },
    [importMutation, t],
  )

  return {
    handleConfirm,
    handleIgnore,
    handleUploadFile,
    isUploading: importMutation.isPending,
    isConfirming: confirmMutation.isPending,
    isIgnoring: ignoreMutation.isPending,
  }
}

function useBankStatusFilter(onResetSelection: () => void) {
  const [searchParams, setSearchParams] = useSearchParams()
  const statusFilter = parseStatusFilter(searchParams.get('status'))

  const setStatusFilter = useCallback(
    (nextStatus: BankTransactionStatus) => {
      onResetSelection()
      setSearchParams(
        (prev) => {
          const next = new URLSearchParams(prev)
          if (nextStatus === 'UNMATCHED') {
            next.delete('status')
          } else {
            next.set('status', nextStatus)
          }
          return next
        },
        { replace: true },
      )
    },
    [onResetSelection, setSearchParams],
  )

  return { statusFilter, setStatusFilter }
}

function useBankRowShortcuts(params: {
  transactions: readonly BankTransactionItem[]
  selectedTx: BankTransactionItem | null
  suggestionsCount: number
  hasSuggestion: boolean
  isOpenTx: boolean
  canIgnore: boolean
  canManageReconciliation: boolean
  setSelectedTxId: (id: string | null) => void
  setSelectedSuggestionIndex: (index: number) => void
  onConfirm: () => Promise<void>
  onIgnore: () => Promise<void>
}) {
  const {
    transactions,
    selectedTx,
    suggestionsCount,
    hasSuggestion,
    isOpenTx,
    canIgnore,
    canManageReconciliation,
    setSelectedTxId,
    setSelectedSuggestionIndex,
    onConfirm,
    onIgnore,
  } = params

  const moveSelection = useCallback(
    (delta: -1 | 1) => {
      if (transactions.length === 0) return
      const currentIdx = selectedTx ? transactions.findIndex((tx) => tx.id === selectedTx.id) : -1
      const nextIdx = Math.max(0, Math.min(transactions.length - 1, currentIdx + delta))
      setSelectedTxId(transactions[nextIdx].id)
    },
    [selectedTx, setSelectedTxId, transactions],
  )

  useShortcutHandler('row', (key, event) =>
    dispatchBankShortcut(key, event, {
      moveSelection,
      pickSuggestion: (index) => {
        if (!isOpenTx || index >= suggestionsCount) return false
        setSelectedSuggestionIndex(index)
        return true
      },
      confirmSelected: () => {
        if (!isOpenTx || !canManageReconciliation || !selectedTx || !hasSuggestion) return false
        void onConfirm()
        return true
      },
      ignoreSelected: () => {
        if (!canIgnore || !canManageReconciliation || !selectedTx) return false
        void onIgnore()
        return true
      },
    }),
  )
}

function useBankTransactionData(
  statusFilter: BankTransactionStatus,
  selectedTxId: string | null,
) {
  const [selectedSuggestionIndex, setSelectedSuggestionIndex] = useState(0)

  const transactionsQuery = useBankTransactions(statusFilter)
  const transactions = useMemo(
    () =>
      transactionsQuery.isPlaceholderData
        ? []
        : (transactionsQuery.data?.pages.flatMap((page) => page.data) ?? []),
    [transactionsQuery.data, transactionsQuery.isPlaceholderData],
  )
  const selectedTx = useMemo(
    () => resolveSelectedTransaction(transactions, selectedTxId),
    [transactions, selectedTxId],
  )

  const activeTxId = selectedTx?.id ?? null
  useEffect(() => {
    setSelectedSuggestionIndex(0)
  }, [activeTxId])

  const hasOpenTx = isOpenBankTransaction(selectedTx)
  const suggestionsQuery = useBankTransactionSuggestions(hasOpenTx ? activeTxId : null)
  const suggestions = useMemo(
    () => (hasOpenTx ? (suggestionsQuery.data?.data ?? []).slice(0, 3) : []),
    [hasOpenTx, suggestionsQuery.data],
  )
  const selectedSuggestion: BankSuggestion | null =
    suggestions[selectedSuggestionIndex] ?? suggestions[0] ?? null

  return {
    transactions,
    transactionsQuery,
    selectedTx,
    suggestions,
    suggestionsQuery,
    selectedSuggestionIndex,
    setSelectedSuggestionIndex,
    selectedSuggestion,
  }
}

export function useBankReconciliationReview(onTriggerUpload: () => void) {
  const [selectedTxId, setSelectedTxId] = useState<string | null>(null)
  const resetSelection = useCallback(() => setSelectedTxId(null), [])
  const { statusFilter, setStatusFilter } = useBankStatusFilter(resetSelection)

  const access = useAccess()
  const canManageReconciliation = can(access, 'bank_reconciliation.manage')

  const data = useBankTransactionData(statusFilter, selectedTxId)
  const isOpenTx = isOpenBankTransaction(data.selectedTx)
  const canIgnore = isOpenTx && data.selectedTx?.status === 'UNMATCHED'
  const undo = useBankReconciliationUndo(setSelectedTxId)
  const mutations = useBankReconciliationMutations({
    transactions: data.transactions,
    selectedTx: data.selectedTx,
    selectedSuggestion: data.selectedSuggestion,
    setSelectedTxId,
    recordUndoAndNotify: undo.recordUndoAndNotify,
  })

  useBankRowShortcuts({
    transactions: data.transactions,
    selectedTx: data.selectedTx,
    suggestionsCount: data.suggestions.length,
    hasSuggestion: Boolean(data.selectedSuggestion),
    isOpenTx,
    canIgnore,
    canManageReconciliation,
    setSelectedTxId,
    setSelectedSuggestionIndex: data.setSelectedSuggestionIndex,
    onConfirm: mutations.handleConfirm,
    onIgnore: mutations.handleIgnore,
  })

  const canUndoTransaction = canManageReconciliation && isBankTransactionUndoEligible(data.selectedTx)
  const canUndoInPalette =
    canManageReconciliation && !isUndoInFlight() && (canUndoTransaction || Boolean(undo.undoEntry))

  const requestUndoConfirmation = useCallback(() => {
    if (canManageReconciliation) {
      undo.openUndoConfirmation(data.selectedTx)
    }
  }, [data.selectedTx, canManageReconciliation, undo])

  const confirmUndoDialog = useCallback(() => {
    const target = undo.undoDialogTarget
    if (target) {
      void undo.executeUndo(target)
    }
  }, [undo])

  useBankReconciliationPalette({
    canManageReconciliation,
    isOpenTx,
    canIgnore,
    hasSuggestion: Boolean(data.selectedSuggestion),
    canUndo: canUndoInPalette,
    onConfirm: () => void mutations.handleConfirm(),
    onIgnore: () => void mutations.handleIgnore(),
    onUndo: requestUndoConfirmation,
    onUpload: onTriggerUpload,
  })

  return {
    statusFilter,
    setStatusFilter,
    setSelectedTxId,
    ...data,
    canUndoTransaction,
    requestUndoConfirmation,
    undoDialogTarget: undo.undoDialogTarget,
    setUndoDialogTarget: undo.setUndoDialogTarget,
    confirmUndoDialog,
    isUndoing: undo.isUndoing,
    ...mutations,
  }
}
