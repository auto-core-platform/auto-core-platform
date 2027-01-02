import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'
import { Archive, Check, EyeOff, Layers, Link2, FileSpreadsheet, Undo2, Upload, Gift, ListFilter, Wallet } from 'lucide-react'
import { toast } from 'sonner'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import {
  isOpenBankTransaction,
  useBankTransactions,
  useBankTransactionsKey,
  useBankTransactionSuggestions,
  useConfirmBankTransaction,
  useLinkBankPayment,
  useIgnoreBankTransaction,
  useImportBankStatement,
  useUndoBankTransaction,
  type BankTransactionFilters,
  type BankRecordedTransfer,
  type BankLegacyOpenItem,
  type BankSuggestionsResponse,
  type BankTransactionAllocation,
  type BankTransactionItem,
  type BankTransactionDirection,
  type BankTransactionStatus,
} from '@/api/useBankReconciliation'
import { getClientSessionGeneration } from '@/auth/client-session-reset'
import type { BankUndoAllocation, BankUndoDialogTarget } from '@/components/finance/bank-reconciliation-parts'
import { assessBankSuggestion, canConfirmWithEnter } from '@/components/finance/bank-suggestion-confidence'
import { isManuallyIgnored } from '@/components/finance/bank-ignored-info'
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
import { bankImportToast } from './bankImportResultToast'
import { useBankFilteredSummary } from './useBankTransactionFilters'
import { useBankWriteOffChoice } from './useBankWriteOffChoice'
import { useBankManualMatch, type ConfirmTarget } from './useBankManualMatch'
import { useBankSuggestionPicking } from './useBankSuggestionChecks'
import { useBankSuggestionSelection } from './useBankSuggestionSelection'
import { useBankReturnDebit } from './useBankReturnDebit'
import { legacyOpenItemsOf, useBankLegacyFiling } from './useBankLegacyFiling'
import { useBankBulkMatch } from './useBankBulkMatch'
import { useShortcutHandler } from '@/features/shortcuts/shortcut-dispatcher'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatCurrency } from '@/lib/format'
import { useBankCollectiveDialog } from './useBankCollectiveDialog'
import { useBankMoneyDialogs } from './useBankMoneyDialogs'
import { getErrorCode, getErrorMessage, getHttpErrorStatus } from '@/lib/error-utils'

const NO_ALLOCATIONS: readonly BankTransactionAllocation[] = []
/** A debit over several bills is undone as a whole, never bill by bill (AUT-4617). */
function isCollectiveDebit(tx: BankTransactionItem | null): boolean {
  return tx !== null && !tx.is_credit && (tx.allocations?.length ?? 0) > 1
}

const NO_RECORDED_TRANSFERS: readonly BankRecordedTransfer[] = []

function recordedTransfersOf(data: BankSuggestionsResponse | undefined) {
  return data?.recordedTransfers ?? NO_RECORDED_TRANSFERS
}

function allocationsOf(tx: BankTransactionItem | null): readonly BankTransactionAllocation[] {
  return isCollectiveDebit(tx) ? NO_ALLOCATIONS : (tx?.allocations ?? NO_ALLOCATIONS)
}

const UNDO_TOAST_DURATION_MS = 6000
// Undo refusals whose server text names the reason and the next step.
const UNDO_EXPLAINED_CODES: ReadonlySet<string> = new Set([
  'FISCAL_PERIOD_LOCKED',
  'FISCAL_PERIOD_IN_CLOSING',
  'BANK_PERIOD_LOCKED',
  'BANK_UNDO_NOT_LATEST',
  'BANK_UNDO_INVOICE_CHANGED',
  'REVERSAL_DATE_INVALID',
])

function parseStatusFilter(raw: string | null): BankTransactionStatus {
  if (raw === 'MATCHED' || raw === 'IGNORED') return raw
  return 'UNMATCHED'
}

function isBankTransactionUndoEligible(tx: BankTransactionItem | null): boolean {
  if (!tx) return false
  // A confirmed return debit and the payment it took back stay settled (AUT-2912); an ignored return debit can be restored.
  if (tx.is_return_debit) return tx.status === 'IGNORED'
  if (tx.ignored_return_debit_id) return false
  return tx.status === 'MATCHED' || isManuallyIgnored(tx)
}

/** What the dialog names: the latest allocation, or for a collective debit the whole line. */
function undoSubject(tx: BankTransactionItem) {
  const collective = isCollectiveDebit(tx)
  const latest = tx.status === 'MATCHED' && !collective ? tx.latest_allocation_amount : null
  return {
    collective,
    amount: latest ?? tx.amount,
    invoiceNumber: latest ? (tx.latest_allocation_invoice_number ?? undefined) : undefined,
  }
}

/** Only invoice payments of a credit get a reversal booking; removing a link and supplier debits do not. */
function reversalPaymentDay(tx: BankTransactionItem, linked: boolean): string | undefined {
  return tx.is_credit && !linked && tx.status === 'MATCHED' ? tx.booking_date.slice(0, 10) : undefined
}

function toUndoDialogTarget(tx: BankTransactionItem): BankUndoDialogTarget | null {
  if (tx.status !== 'MATCHED' && tx.status !== 'IGNORED') return null
  const linked = allocationsOf(tx).length > 0 && allocationsOf(tx).every((allocation) => allocation.recorded_transfer)
  return {
    transactionId: tx.id,
    expectedVersion: tx.version,
    status: tx.status,
    remitterName: tx.remitter_name,
    ...undoSubject(tx),
    currency: tx.currency,
    linked,
    paymentDay: reversalPaymentDay(tx, linked),
  }
}

function toAllocationUndoTarget(
  tx: BankTransactionItem,
  allocation: BankTransactionAllocation,
): BankUndoDialogTarget {
  return {
    transactionId: tx.id,
    expectedVersion: tx.version,
    allocationId: allocation.id,
    status: 'MATCHED',
    remitterName: tx.remitter_name,
    amount: allocation.amount,
    invoiceNumber: allocation.invoice_number ?? undefined,
    linked: allocation.recorded_transfer,
    paymentDay: reversalPaymentDay(tx, Boolean(allocation.recorded_transfer)),
  }
}

function shouldSkipEnterShortcut(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target.closest('[data-action-id]') !== null) return true
  if (target.closest('[data-row-id], [data-suggestion-index]') !== null) return false
  return target.closest('button, a, [role="menuitem"]') !== null
}

function openFocusedRowDetail(event: KeyboardEvent, openTxDetail: (id: string) => void): boolean {
  const target = event.target instanceof HTMLElement ? event.target : null
  const id = target?.closest<HTMLElement>('[data-row-id]')?.dataset.rowId
  if (!id) return false
  event.preventDefault()
  openTxDetail(id)
  return true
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

const SIMPLE_SHORTCUTS = {
  arrowdown: (h: BankShortcutHandlers) => (h.moveSelection(1), true),
  arrowup: (h: BankShortcutHandlers) => (h.moveSelection(-1), true),
  i: (h: BankShortcutHandlers) => h.ignoreSelected(),
  '/': (h: BankShortcutHandlers) => h.focusSearch(),
  '1': (h: BankShortcutHandlers) => h.pickSuggestion(0),
  '2': (h: BankShortcutHandlers) => h.pickSuggestion(1),
  '3': (h: BankShortcutHandlers) => h.pickSuggestion(2),
} as const satisfies Record<string, (handlers: BankShortcutHandlers) => boolean>

type BankShortcutHandlers = {
  moveSelection: (delta: -1 | 1) => void
  pickSuggestion: (index: number) => boolean
  confirmSelected: () => boolean
  ignoreSelected: () => boolean
  focusSearch: () => boolean
}

function dispatchBankShortcut(
  key: string,
  event: KeyboardEvent,
  handlers: BankShortcutHandlers,
): boolean {
  if (key === 'enter') {
    if (shouldSkipEnterShortcut(event.target)) return false
    event.preventDefault()
    return handlers.confirmSelected()
  }
  const simple = SIMPLE_SHORTCUTS[key as keyof typeof SIMPLE_SHORTCUTS]
  return simple ? simple(handlers) : false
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
    currency: lastMeta?.currency,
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

function forgetUndoneAllocation(
  splits: Map<string, BankUndoAllocation[]>,
  target: { transactionId: string; allocationId?: string },
) {
  const remaining = splits.get(target.transactionId)?.filter((a) => a.id !== target.allocationId)
  if (target.allocationId && remaining && remaining.length > 1) {
    splits.set(target.transactionId, remaining)
  } else {
    splits.delete(target.transactionId)
  }
}

function useBankReconciliationUndo(
  onRestored: (id: string) => void,
  selectedTx: BankTransactionItem | null,
  canManage: boolean,
) {
  const { t } = useTranslation('finance')
  const undoMutation = useUndoBankTransaction()
  const undoEntry = useBankUndoEligibleEntry()
  const undoToastIdRef = useRef<string | number | null>(null)
  const lastUndoMetaRef = useRef<UndoMeta | null>(null)
  const splitAllocationsRef = useRef(new Map<string, BankUndoAllocation[]>())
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
      reversalDate?: string
      status?: 'MATCHED' | 'IGNORED'
    }) => {
      if (isUndoInFlight()) return
      dismissUndoToast()
      try {
        const restored = await runUndoInFlight(() => undoMutation.mutateAsync(target))
        if (!restored) return
        clearMatchingUndoEntry(target.transactionId)
        forgetUndoneAllocation(splitAllocationsRef.current, target)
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
          UNDO_EXPLAINED_CODES.has(getErrorCode(error) ?? '')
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
        currency?: string
        allocations?: BankUndoAllocation[]
      },
      message: string,
    ) => {
      dismissUndoToast()
      if (entry.allocations && entry.allocations.length > 1) {
        splitAllocationsRef.current.set(entry.transactionId, entry.allocations)
      } else {
        // A newer confirmation replaces any earlier split list, so it can never go stale.
        splitAllocationsRef.current.delete(entry.transactionId)
      }
      lastUndoMetaRef.current = {
        remitterName: entry.remitterName,
        amount: entry.amount,
        currency: entry.currency,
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
      const allocations = splitAllocationsRef.current.get(target.transactionId)
      setUndoDialogTarget(allocations && target.status === 'MATCHED' ? { ...target, allocations } : target)
    }
  }, [])

  const requestAllocationUndo = useCallback(
    (allocation: BankTransactionAllocation) => {
      if (canManage && selectedTx && !isUndoInFlight()) {
        setUndoDialogTarget(toAllocationUndoTarget(selectedTx, allocation))
      }
    },
    [canManage, selectedTx],
  )

  return {
    undoEntry,
    requestAllocationUndo,
    undoDialogTarget,
    setUndoDialogTarget,
    isUndoing: undoMutation.isPending,
    executeUndo,
    recordUndoAndNotify,
    openUndoConfirmation,
  }
}

/** Palette entries for what the reference names: a recorded transfer to link, a legacy open item to file. */
function referencePaletteItems(params: {
  t: TFunction<'finance'>
  recordedTransfers: readonly BankRecordedTransfer[]
  onLinkRecorded: (transfer: BankRecordedTransfer) => void
  legacyOpenItems: readonly BankLegacyOpenItem[]
  onFileLegacy: (item: BankLegacyOpenItem) => void
}) {
  const { t, recordedTransfers, onLinkRecorded, legacyOpenItems, onFileLegacy } = params
  return [
    ...recordedTransfers.slice(0, 1).map((transfer) => ({ id: ENTITY_ACTION_IDS.bankTransactionLink, label: t('bankReconciliation.recorded.link'), description: '', icon: Link2, onSelect: () => onLinkRecorded(transfer) })),
    ...legacyOpenItems.slice(0, 1).map((item) => ({ id: ENTITY_ACTION_IDS.bankTransactionFileLegacy, label: t('bankReconciliation.legacy.file'), description: '', icon: Archive, onSelect: () => onFileLegacy(item) })),
  ]
}

function collectivePaletteItems(t: TFunction<'finance'>, onCollect: (() => void) | undefined) {
  if (!onCollect) return []
  return [{ id: ENTITY_ACTION_IDS.bankTransactionCollective, label: t('bankReconciliation.collective.open'), description: '', icon: Layers, onSelect: onCollect }]
}

function moneyPaletteItems(t: TFunction<'finance'>, money: ReturnType<typeof useBankMoneyDialogs>) {
  return [
    ...(money.onCustomerMoney
      ? [{ id: ENTITY_ACTION_IDS.bankTransactionCustomerMoney, label: t('bankReconciliation.money.open'), description: '', icon: Wallet, onSelect: money.onCustomerMoney }]
      : []),
    ...(money.onSupplierBonus
      ? [{ id: ENTITY_ACTION_IDS.bankTransactionSupplierBonus, label: t('bankReconciliation.bonus.open'), description: '', icon: Gift, onSelect: money.onSupplierBonus }]
      : []),
    { id: ENTITY_ACTION_IDS.bankTransactionIgnoreRules, label: t('bankReconciliation.rules.open'), description: '', icon: ListFilter, onSelect: money.openRules },
  ]
}

function useBankReconciliationPalette(params: {
  canManageReconciliation: boolean
  isOpenTx: boolean
  canIgnore: boolean
  onCollect: (() => void) | undefined
  money: ReturnType<typeof useBankMoneyDialogs>
  hasSuggestion: boolean
  canConfirmReturn: boolean
  recordedTransfers: readonly BankRecordedTransfer[]
  onLinkRecorded: (transfer: BankRecordedTransfer) => void
  legacyOpenItems: readonly BankLegacyOpenItem[]
  onFileLegacy: (item: BankLegacyOpenItem) => void
  canUndo: boolean
  allocations: readonly BankTransactionAllocation[]
  onConfirm: () => void
  onConfirmReturn: () => void
  onIgnore: () => void
  onUndo: () => void
  onUndoAllocation: (allocation: BankTransactionAllocation) => void
  onUpload: () => void
  onOpenAccounting: () => void
  bulkItems: Parameters<typeof publishSelectionPaletteSection>[0] extends infer S
    ? S extends { items: infer I }
      ? I
      : never
    : never
}) {
  const { t } = useTranslation('finance')
  const {
    canManageReconciliation,
    isOpenTx,
    canIgnore,
    onCollect,
    money,
    hasSuggestion,
    canConfirmReturn,
    recordedTransfers,
    onLinkRecorded,
    legacyOpenItems,
    onFileLegacy,
    canUndo,
    allocations,
    onConfirm,
    onConfirmReturn,
    onIgnore,
    onUndo,
    onUndoAllocation,
    onUpload,
    onOpenAccounting,
    bulkItems,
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
      ...(canConfirmReturn
        ? [{ id: ENTITY_ACTION_IDS.bankTransactionConfirmReturn, label: t('bankReconciliation.returnDebit.confirm'), description: '', icon: Check, onSelect: onConfirmReturn }]
        : []),
      ...(isOpenTx
        ? referencePaletteItems({ t, recordedTransfers, onLinkRecorded, legacyOpenItems, onFileLegacy })
        : []),
      ...collectivePaletteItems(t, onCollect),
      ...moneyPaletteItems(t, money),
      ...(canIgnore
        ? [{ id: ENTITY_ACTION_IDS.bankTransactionIgnore, label: t('bankReconciliation.actions.ignore'), description: '', icon: EyeOff, onSelect: onIgnore }]
        : []),
      ...(canUndo
        ? [{ id: ENTITY_ACTION_IDS.bankTransactionUndo, label: t('bankReconciliation.actions.undo'), description: '', icon: Undo2, onSelect: onUndo }]
        : []),
      ...allocations.map((allocation) => ({
        id: `${ENTITY_ACTION_IDS.bankTransactionUndo}:${allocation.id}`,
        label: t('bankReconciliation.allocations.paletteUndo', {
          invoice: allocation.invoice_number ?? t('bankReconciliation.allocations.invoiceFallback'),
        }),
        description: '',
        icon: Undo2,
        onSelect: () => onUndoAllocation(allocation),
      })),
      ...bulkItems,
      { id: ENTITY_ACTION_IDS.bankStatementUpload, label: t('bankReconciliation.uploadStatement'), description: '', icon: Upload, onSelect: onUpload },
      ...(canManageReconciliation
        ? [{ id: ENTITY_ACTION_IDS.bankAccountingOpen, label: t('bankReconciliation.accounting.open'), description: '', icon: FileSpreadsheet, onSelect: onOpenAccounting }]
        : []),
    ]
    publishSelectionPaletteSection({ heading: t('bankReconciliation.cmdk.heading'), items })
    return () => publishSelectionPaletteSection(null)
  }, [canUndo, allocations, onUndoAllocation, hasSuggestion, canConfirmReturn, onConfirmReturn, recordedTransfers, onLinkRecorded, legacyOpenItems, onFileLegacy, isOpenTx, canIgnore, onCollect, money, canManageReconciliation, onConfirm, onIgnore, onUndo, onUpload, onOpenAccounting, bulkItems, t])
}

function useBankIgnoreDialog(canManage: boolean, canIgnore: boolean, ignore: (reason: string, remember: boolean) => Promise<void>) {
  const [ignoreDialogOpen, setIgnoreDialogOpen] = useState(false)
  const requestIgnore = useCallback(() => {
    if (canManage && canIgnore) setIgnoreDialogOpen(true)
  }, [canManage, canIgnore])
  const submitIgnore = useCallback(
    (reason: string, remember: boolean) => {
      setIgnoreDialogOpen(false)
      void ignore(reason, remember)
    },
    [ignore],
  )
  return { requestIgnore, ignoreDialogOpen, setIgnoreDialogOpen, submitIgnore }
}

function stripAllocationNumbers(target: ConfirmTarget) {
  return target.allocations?.map(({ invoiceId, amount }) => ({ invoiceId, amount }))
}

function confirmToastMessage(t: TFunction<'finance'>, target: ConfirmTarget, remaining: number): string {
  const invoiceNumber = target.invoiceNumber
  return remaining > 0
    ? t('bankReconciliation.toast.confirmedPartial', { invoiceNumber, remaining: formatCurrency(remaining) })
    : t('bankReconciliation.toast.confirmed', { invoiceNumber })
}

function confirmUndoEntry(
  tx: BankTransactionItem,
  target: ConfirmTarget,
  result: { id: string; version: number; allocations: readonly { id: string; invoiceId: string; amount: string }[] },
) {
  return {
    transactionId: result.id,
    expectedVersion: result.version,
    // A multi-invoice confirmation has no single allocationId; its dialog offers one per allocation.
    allocationId: target.allocations ? undefined : result.allocations.find((a) => a.invoiceId === target.invoiceId)?.id,
    label: target.invoiceNumber,
    status: 'MATCHED' as const,
    remitterName: tx.remitter_name,
    amount: tx.amount,
    allocations: splitUndoAllocations(target, result.allocations),
  }
}

function splitUndoAllocations(
  target: ConfirmTarget,
  results: readonly { id: string; invoiceId: string; amount: string }[],
): BankUndoAllocation[] | undefined {
  return target.allocations?.flatMap(({ invoiceId, invoiceNumber }) => {
    const done = results.find((r) => r.invoiceId === invoiceId)
    return done ? [{ id: done.id, invoiceNumber, amount: done.amount }] : []
  })
}

function useBankReconciliationMutations(params: {
  canManage: boolean
  canIgnore: boolean
  transactions: readonly BankTransactionItem[]
  selectedTx: BankTransactionItem | null
  confirmTarget: ConfirmTarget | null
  setSelectedTxId: (id: string | null) => void
  showOpenTransactions: () => void
  recordUndoAndNotify: (
    entry: {
      transactionId: string
      expectedVersion: number
      allocationId?: string
      label: string
      status: 'MATCHED' | 'IGNORED'
      remitterName: string | null
      amount: string
      currency?: string
      allocations?: BankUndoAllocation[]
    },
    message: string,
  ) => void
}) {
  const { t } = useTranslation('finance')
  const { transactions, selectedTx, confirmTarget, setSelectedTxId, showOpenTransactions, recordUndoAndNotify } = params
  const navigate = useNavigate()
  const importMutation = useImportBankStatement()
  const confirmMutation = useConfirmBankTransaction()
  const ignoreMutation = useIgnoreBankTransaction()

  const linkMutation = useLinkBankPayment()
  const [duplicateDialogOpen, setDuplicateDialogOpen] = useState(false)

  const runConfirm = useCallback(async (acknowledgeRecordedTransfer: boolean) => {
    if (!selectedTx || !confirmTarget || confirmMutation.isPending) return
    const nextTxId = nextTransactionIdAfterRemoval(transactions, selectedTx.id)
    try {
      const result = await confirmMutation.mutateAsync({
        transactionId: selectedTx.id,
        expectedVersion: selectedTx.version,
        invoiceId: confirmTarget.invoiceId,
        amount: confirmTarget.amount ?? undefined,
        allocations: stripAllocationNumbers(confirmTarget),
        writeOff: confirmTarget.writeOff,
        holdNote: confirmTarget.holdNote,
        acknowledgeRecordedTransfer,
      })
      setDuplicateDialogOpen(false)
      const remaining = Number(result.unallocatedAmount)
      setSelectedTxId(remaining > 0 ? selectedTx.id : nextTxId)
      recordUndoAndNotify(
        confirmUndoEntry(selectedTx, confirmTarget, result),
        confirmToastMessage(t, confirmTarget, remaining),
      )
    } catch (error: unknown) {
      if (getErrorCode(error) === 'BANK_DUPLICATE_MANUAL_PAYMENT') {
        setDuplicateDialogOpen(true)
        return
      }
      toast.error(getErrorMessage(error, t('bankReconciliation.toast.confirmFailed')))
    }
  }, [confirmMutation, recordUndoAndNotify, confirmTarget, selectedTx, setSelectedTxId, t, transactions])

  const handleConfirm = useCallback(() => runConfirm(false), [runConfirm])
  const confirmDuplicate = useCallback(() => runConfirm(true), [runConfirm])

  const handleLink = useCallback(
    async (payment: BankRecordedTransfer) => {
      if (!selectedTx || linkMutation.isPending) return
      const nextTxId = nextTransactionIdAfterRemoval(transactions, selectedTx.id)
      try {
        const result = await linkMutation.mutateAsync({
          transactionId: selectedTx.id,
          expectedVersion: selectedTx.version,
          paymentId: payment.paymentId,
        })
        setSelectedTxId(nextTxId)
        recordUndoAndNotify(
          {
            transactionId: result.id,
            expectedVersion: result.version,
            allocationId: payment.paymentId,
            label: payment.invoiceNumber,
            status: 'MATCHED',
            remitterName: selectedTx.remitter_name,
            amount: selectedTx.amount,
          },
          t('bankReconciliation.recorded.linked', { invoiceNumber: payment.invoiceNumber }),
        )
      } catch (error: unknown) {
        toast.error(getErrorMessage(error, t('bankReconciliation.recorded.linkFailed')))
      }
    },
    [linkMutation, recordUndoAndNotify, selectedTx, setSelectedTxId, t, transactions],
  )

  const handleIgnore = useCallback(async (reason: string, remember = false) => {
    if (!selectedTx || ignoreMutation.isPending) return
    const nextTxId = nextTransactionIdAfterRemoval(transactions, selectedTx.id)
    try {
      const result = await ignoreMutation.mutateAsync({
        transactionId: selectedTx.id,
        expectedVersion: selectedTx.version,
        reason,
        ...(remember ? { remember } : {}),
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
          currency: selectedTx.currency,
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
        const outcome = bankImportToast(t, result)
        if (outcome.kind === 'info') {
          toast.info(outcome.message)
        } else {
          toast[outcome.kind](
            outcome.message,
            outcome.showOpen
              ? { action: { label: t('bankReconciliation.showFirstOpen'), onClick: showOpenTransactions } }
              : undefined,
          )
        }
      } catch (error: unknown) {
        const message = getErrorMessage(error, t('bankReconciliation.uploadFailed'))
        if (getErrorCode(error) === 'BANK_STATEMENT_UNKNOWN_ACCOUNT') {
          toast.error(message, {
            action: {
              label: t('bankReconciliation.openLegalEntitySettings'),
              onClick: () => navigate(APP_ROUTE_PATHS.settingsSection.replace(':section', 'legal-entities')),
            },
          })
        } else {
          toast.error(message)
        }
      }
    },
    [importMutation, navigate, showOpenTransactions, t],
  )

  const legacyFiling = useBankLegacyFiling({
    selectedTx,
    onFiled: (tx, result, message) => {
      setSelectedTxId(nextTransactionIdAfterRemoval(transactions, tx.id))
      recordUndoAndNotify(
        {
          transactionId: result.id,
          expectedVersion: result.version,
          label: tx.remitter_name ?? tx.bank_ref,
          status: 'IGNORED',
          remitterName: tx.remitter_name,
          amount: tx.amount,
        },
        message,
      )
    },
  })

  const ignoreDialog = useBankIgnoreDialog(params.canManage, params.canIgnore, handleIgnore)

  return {
    ...ignoreDialog,
    ...legacyFiling,
    handleConfirm,
    confirmDuplicate,
    duplicateDialogOpen,
    setDuplicateDialogOpen,
    handleLink,
    isLinking: linkMutation.isPending,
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
          next.delete('tx')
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
  canEnterConfirm: boolean
  canManageReconciliation: boolean
  /** Compact layout with the detail sheet closed: the user cannot see what a key would act on. */
  detailHidden: boolean
  setSelectedTxId: (id: string | null) => void
  /** Selects the row and opens its detail sheet (compact layout). */
  openTxDetail: (id: string) => void
  setSelectedSuggestionIndex: (index: number) => void
  onConfirm: () => Promise<void>
  onIgnore: () => void
}) {
  const {
    transactions,
    selectedTx,
    suggestionsCount,
    hasSuggestion,
    isOpenTx,
    canIgnore,
    canEnterConfirm,
    canManageReconciliation,
    detailHidden,
    setSelectedTxId,
    openTxDetail,
    setSelectedSuggestionIndex,
    onConfirm,
    onIgnore,
  } = params
  const { t } = useTranslation('finance')

  const moveSelection = useCallback(
    (delta: -1 | 1) => {
      if (transactions.length === 0) return
      const currentIdx = selectedTx ? transactions.findIndex((tx) => tx.id === selectedTx.id) : -1
      const nextIdx = Math.max(0, Math.min(transactions.length - 1, currentIdx + delta))
      setSelectedTxId(transactions[nextIdx].id)
    },
    [selectedTx, setSelectedTxId, transactions],
  )

  useShortcutHandler('row', (key, event) => {
    // Detail sheet closed: Enter on a focused row opens it instead of confirming blind.
    if (detailHidden && key === 'enter') return openFocusedRowDetail(event, openTxDetail)
    if (detailHidden && key !== 'arrowdown' && key !== 'arrowup') return false
    return dispatchBankShortcut(key, event, {
      moveSelection,
      pickSuggestion: (index) => {
        if (!isOpenTx || index >= suggestionsCount) return false
        setSelectedSuggestionIndex(index)
        return true
      },
      confirmSelected: () => {
        if (!isOpenTx || !canManageReconciliation || !selectedTx || !hasSuggestion) return false
        if (!canEnterConfirm) {
          toast.info(t('bankReconciliation.weakNeedsSelection'), { id: 'bank-weak-needs-selection' })
          return true
        }
        void onConfirm()
        return true
      },
      ignoreSelected: () => {
        if (!canIgnore || !canManageReconciliation || !selectedTx) return false
        onIgnore()
        return true
      },
      focusSearch: () => {
        if (!isOpenTx || !canManageReconciliation || !selectedTx) return false
        const input = document.querySelector<HTMLInputElement>('[data-bank-candidate-search]')
        input?.focus()
        return Boolean(input)
      },
    })
  })
}

function useIgnoredKind(onResetSelection: () => void) {
  const [ignoredKind, setKind] = useState<BankTransactionDirection>('CREDIT')
  const setIgnoredKind = useCallback(
    (kind: BankTransactionDirection) => {
      onResetSelection()
      setKind(kind)
    },
    [onResetSelection],
  )
  return { ignoredKind, setIgnoredKind }
}

function useBankTransactionData(
  statusFilter: BankTransactionStatus,
  filters: BankTransactionFilters,
  selectedTxId: string | null,
  onResetSelection: () => void,
  enabled: boolean,
) {
  const { ignoredKind, setIgnoredKind } = useIgnoredKind(onResetSelection)
  const transactionsQuery = useBankTransactions(statusFilter, filters, enabled, ignoredKind)
  const transactionsQueryKey = useBankTransactionsKey(statusFilter, filters, ignoredKind)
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
  const hasOpenTx = isOpenBankTransaction(selectedTx)
  const suggestionsQuery = useBankTransactionSuggestions(hasOpenTx ? activeTxId : null)
  const suggestions = useMemo(
    () => (hasOpenTx ? (suggestionsQuery.data?.data ?? []) : []),
    [hasOpenTx, suggestionsQuery.data],
  )
  const selection = useBankSuggestionSelection(activeTxId, suggestions)
  const { selectedSuggestion } = selection

  const canEnterConfirm = canConfirmWithEnter(
    selectedSuggestion ? assessBankSuggestion(selectedSuggestion, selectedTx?.reference_text) : null,
    selection.isSelectionExplicit,
  )

  return {
    ignoredKind,
    setIgnoredKind,
    transactions,
    transactionsQuery,
    transactionsQueryKey,
    selectedTx,
    suggestions,
    suggestionsQuery,
    recordedTransfers: recordedTransfersOf(suggestionsQuery.data),
    legacyOpenItems: legacyOpenItemsOf(suggestionsQuery.data),
    selectedSuggestionIndex: selection.selectedSuggestionIndex,
    setSelectedSuggestionIndex: selection.selectSuggestionIndex,
    selectedSuggestion,
    tiedCount: selection.tiedCount,
    canEnterConfirm,
  }
}

function transferRemainder(tx: BankTransactionItem | null): string {
  return tx?.unallocated_amount ?? tx?.amount ?? '0'
}

function useBankConfirmTarget(data: ReturnType<typeof useBankTransactionData>) {
  const manual = useBankManualMatch(data.selectedTx?.id ?? null)
  const picking = useBankSuggestionPicking({
    selectedTx: data.selectedTx,
    suggestions: data.suggestions,
    selectedSuggestion: data.selectedSuggestion,
    selectSuggestionIndex: data.setSelectedSuggestionIndex,
    clearManualPick: manual.clear,
  })
  const writeOff = useBankWriteOffChoice(
    data.selectedTx?.id ?? null,
    manual.pick ? manual.target : picking.target,
    { suggestions: data.suggestions, pick: manual.pick, available: transferRemainder(data.selectedTx) },
  )
  return {
    manual,
    writeOff,
    checks: picking.checks,
    selectSuggestion: picking.selectSuggestion,
    toggleSuggestion: picking.toggleSuggestion,
    confirmTarget: writeOff.confirmTarget,
    // A manual pick or checked invoices (incl. the pre-checked exact-sum combination) skip the weak-suggestion Enter gate.
    canEnterConfirm: manual.pick || picking.isMulti ? true : data.canEnterConfirm,
    tiedCount: manual.pick || picking.isMulti ? 0 : data.tiedCount,
    // A manual pick replaces the suggestion, so no card stays highlighted.
    selectedSuggestionIndex: manual.pick ? -1 : data.selectedSuggestionIndex,
  }
}

/** A partially allocated transfer stays open for more allocations; only an untouched one can be ignored. */
function openTransactionFlags(tx: BankTransactionItem | null) {
  const isOpenTx = isOpenBankTransaction(tx)
  const isOpenReturnDebit = Boolean(tx?.is_return_debit && tx.status === 'UNMATCHED')
  return { isOpenTx, canIgnore: isOpenReturnDebit || (isOpenTx && tx?.status === 'UNMATCHED') }
}

function undoPermissions(canManage: boolean, selectedTx: BankTransactionItem | null, hasUndoEntry: boolean) {
  const canUndoTransaction = canManage && isBankTransactionUndoEligible(selectedTx)
  return {
    canUndoTransaction,
    canUndoInPalette: canManage && !isUndoInFlight() && (canUndoTransaction || hasUndoEntry),
  }
}

/** The compact layout shows the detail in a sheet that a tap opens and Back closes. */
function useDetailSheetState(
  selectedId: string | undefined,
  setSelectedTxId: (id: string | null) => void,
  compact: boolean,
  linkedTxId: string | undefined,
) {
  // A deep link opens the sheet of its transaction right away.
  const [openedTxId, setOpenedTxId] = useState<string | null>(linkedTxId ?? null)
  const selectTx = useCallback(
    (id: string | null) => {
      setSelectedTxId(id)
      setOpenedTxId(id)
    },
    [setSelectedTxId],
  )
  const closeDetail = useCallback(() => setOpenedTxId(null), [])
  const detailOpen = openedTxId !== null && openedTxId === selectedId
  return { detailOpen, detailHidden: compact && !detailOpen, selectTx, closeDetail }
}

function useUndoDialogActions(
  undo: ReturnType<typeof useBankReconciliationUndo>,
  selectedTx: BankTransactionItem | null,
  canManage: boolean,
) {
  const requestUndoConfirmation = useCallback(() => {
    if (canManage) {
      undo.openUndoConfirmation(selectedTx)
    }
  }, [selectedTx, canManage, undo])

  const confirmUndoDialog = useCallback(
    (allocationId?: string, reversalDate?: string) => {
      const target = undo.undoDialogTarget
      if (target) {
        void undo.executeUndo({ ...target, allocationId: allocationId ?? target.allocationId, reversalDate })
      }
    },
    [undo],
  )
  return { requestUndoConfirmation, confirmUndoDialog }
}

/** The listed transactions: the match filter of the bulk matching narrows the list query. */
function useBankListData(params: {
  statusFilter: Parameters<typeof useBankTransactionData>[0]
  filterState: ReturnType<typeof useBankFilteredSummary>['filterState']
  canManage: boolean
  selectedTxId: string | null
  resetSelection: () => void
}) {
  const { statusFilter, filterState, canManage, selectedTxId, resetSelection } = params
  const bulk = useBankBulkMatch({ filterState, statusFilter, canManage })
  const data = useBankTransactionData(
    statusFilter,
    bulk.listFilters,
    selectedTxId,
    resetSelection,
    !filterState.periodReversed,
  )
  return { bulk, data }
}

/** Flows one statement line can start: return debit, several bills, money without an invoice. */
function useDebitFlows(selectedTx: BankTransactionItem | null, canManage: boolean) {
  return {
    returnDebit: useBankReturnDebit(selectedTx, canManage),
    collective: useBankCollectiveDialog(selectedTx, canManage),
    money: useBankMoneyDialogs(selectedTx, canManage),
  }
}

export function useBankReconciliationReview(onTriggerUpload: () => void, compact: boolean, onOpenAccounting: () => void) {
  const [selectedTxId, setSelectedTxId] = useState<string | null>(null)
  const resetSelection = useCallback(() => setSelectedTxId(null), [])
  const { statusFilter, setStatusFilter } = useBankStatusFilter(resetSelection)

  const access = useAccess()
  const canManageReconciliation = can(access, 'bank_reconciliation.manage')

  const { filterState, summary } = useBankFilteredSummary()
  const { bulk, data } = useBankListData({
    statusFilter,
    filterState,
    canManage: canManageReconciliation,
    selectedTxId,
    resetSelection,
  })
  const { isOpenTx, canIgnore } = openTransactionFlags(data.selectedTx)
  const { detailOpen, detailHidden, selectTx, closeDetail } = useDetailSheetState(
    data.selectedTx?.id,
    setSelectedTxId,
    compact,
    filterState.filters.tx,
  )
  const undo = useBankReconciliationUndo(setSelectedTxId, data.selectedTx, canManageReconciliation)
  const { manual, writeOff, checks, selectSuggestion, toggleSuggestion, confirmTarget, canEnterConfirm, tiedCount, selectedSuggestionIndex } =
    useBankConfirmTarget(data)
  const showOpenTransactions = useCallback(() => setStatusFilter('UNMATCHED'), [setStatusFilter])
  const mutations = useBankReconciliationMutations({
    canManage: canManageReconciliation,
    canIgnore,
    transactions: data.transactions,
    selectedTx: data.selectedTx,
    confirmTarget,
    setSelectedTxId,
    showOpenTransactions,
    recordUndoAndNotify: undo.recordUndoAndNotify,
  })

  useBankRowShortcuts({
    transactions: data.transactions,
    selectedTx: data.selectedTx,
    suggestionsCount: data.suggestions.length,
    hasSuggestion: Boolean(confirmTarget),
    isOpenTx,
    canIgnore,
    canEnterConfirm,
    canManageReconciliation,
    detailHidden,
    setSelectedTxId,
    openTxDetail: selectTx,
    setSelectedSuggestionIndex: selectSuggestion,
    onConfirm: mutations.handleConfirm,
    onIgnore: mutations.requestIgnore,
  })

  const { canUndoTransaction, canUndoInPalette } = undoPermissions(
    canManageReconciliation,
    data.selectedTx,
    Boolean(undo.undoEntry),
  )

  const { requestUndoConfirmation, confirmUndoDialog } = useUndoDialogActions(
    undo,
    data.selectedTx,
    canManageReconciliation,
  )

  const { returnDebit, collective, money } = useDebitFlows(data.selectedTx, canManageReconciliation)

  useBankReconciliationPalette({
    canConfirmReturn: returnDebit.canConfirm,
    onConfirmReturn: returnDebit.confirmSync,
    canManageReconciliation,
    isOpenTx,
    canIgnore,
    onCollect: collective.request,
    money,
    hasSuggestion: Boolean(confirmTarget),
    recordedTransfers: data.recordedTransfers,
    onLinkRecorded: (transfer) => void mutations.handleLink(transfer),
    legacyOpenItems: data.legacyOpenItems,
    onFileLegacy: (item) => void mutations.fileLegacy(item),
    canUndo: canUndoInPalette,
    allocations: allocationsOf(data.selectedTx),
    onUndoAllocation: undo.requestAllocationUndo,
    onConfirm: () => void mutations.handleConfirm(),
    onIgnore: mutations.requestIgnore,
    onUndo: requestUndoConfirmation,
    onUpload: onTriggerUpload,
    onOpenAccounting,
    bulkItems: bulk.paletteItems,
  })

  return {
    bulk,
    statusFilter,
    setStatusFilter,
    filterState,
    summary,
    setSelectedTxId,
    detailOpen,
    selectTx,
    closeDetail,
    ...data,
    selectedSuggestionIndex,
    selectSuggestion,
    toggleSuggestion,
    checks,
    availableAmount: transferRemainder(data.selectedTx),
    manual,
    writeOff,
    canConfirm: Boolean(confirmTarget),
    tiedCount,
    canUndoTransaction,
    collective,
    money,
    returnDebit,
    canManageReconciliation,
    requestUndoConfirmation,
    requestAllocationUndo: undo.requestAllocationUndo,
    undoDialogTarget: undo.undoDialogTarget,
    setUndoDialogTarget: undo.setUndoDialogTarget,
    confirmUndoDialog,
    isUndoing: undo.isUndoing,
    ...mutations,
  }
}
