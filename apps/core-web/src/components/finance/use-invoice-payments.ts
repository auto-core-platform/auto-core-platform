import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { can, type Access } from '@/access/access'
import { useAccess } from '@/access/use-access'
import type { Invoice } from '@/api/types'
import { useInvoiceSettlement, type SettlementResponse } from '@/api/useInvoiceSettlement'
import { useRecordActions, type PageStep } from '@/components/page/page-actions'
import type { EntityActionDefinition } from '@/features/actions/entity-action'
import { createInvoiceSettlementActions, createRegisterPaymentActions } from '@/features/actions/invoice-settlement-actions'
import { useCanOpenBank } from '@/lib/bank-transaction-links'
import { useLazyNamespaceBundleReady } from '@/lib/i18n'
import { isSettleableStatus, settlementState, settlementVisibility } from './invoice-settlement-state'
import { useRegisterInvoice } from './register-payment/use-register-invoice'

export type PaymentDialog = 'register' | 'transfer' | 'payout' | 'offset' | 'writeOff'
type PaymentAction = ReturnType<typeof createInvoiceSettlementActions>['record']
type StepContext = Parameters<PaymentAction['run']>[1]

const NO_CONTEXT: StepContext = { run: () => {} }

const isOpen = (invoice: Invoice, settlement: SettlementResponse | undefined, unknown: number) =>
  isSettleableStatus(invoice.status) && Number(settlement?.outstanding ?? unknown) > 0

/** Money on a written-off receivable is taken although nothing is open (AUT-4237). */
const recoversBadDebt = (invoice: Invoice, settlement: SettlementResponse | undefined) =>
  (isSettleableStatus(invoice.status) || invoice.status === 'PAID') && Number(settlement?.badDebtOpen ?? 0) > 0

function writeOffDialogs(invoice: Invoice, access: Access, settlement: SettlementResponse | undefined, isWaiting: boolean): PaymentDialog[] {
  const possible = Boolean(settlement?.badDebtPossible) && isOpen(invoice, settlement, 0)
  const offered = !isWaiting && possible && can(access, 'invoice.bad_debt.write')
  return offered ? ['writeOff'] : []
}

/** Which payment steps the invoice allows. Without the settlement read the open amount is unknown: the server decides. */
function offeredDialogs(invoice: Invoice, access: Access, settlement: SettlementResponse | undefined, { atRegister, isWaiting }: { atRegister: boolean; isWaiting: boolean }): PaymentDialog[] {
  const register: PaymentDialog[] = atRegister ? ['register'] : []
  const writeOff = writeOffDialogs(invoice, access, settlement, isWaiting)
  if (!can(access, 'invoice.transfer.record')) return [...register, ...writeOff]
  const takesTransfer = !isWaiting && (isOpen(invoice, settlement, 1) || recoversBadDebt(invoice, settlement))
  const transfer: PaymentDialog[] = takesTransfer ? ['transfer'] : []
  const credit: PaymentDialog[] = Number(settlement?.invoiceCredit) > 0 ? ['payout', 'offset'] : []
  return [...register, ...transfer, ...credit, ...writeOff]
}

/** The steps that open a dialog. The texts of `finance` load without blanking the page. */
function usePaymentSteps(invoiceId: string, offered: readonly PaymentDialog[], open: (dialog: PaymentDialog) => void) {
  const { t } = useTranslation('finance', { useSuspense: false })
  const { status } = useLazyNamespaceBundleReady(['finance'])
  const ready = status === 'ready'
  const offeredKey = offered.join()
  const record = useMemo(() => ({ id: invoiceId }), [invoiceId])
  const steps = useMemo<PageStep<{ id: string }, StepContext>[]>(() => {
    if (!ready) return []
    const settlement = createInvoiceSettlementActions(t)
    const actions: Record<PaymentDialog, EntityActionDefinition<{ id: string }, StepContext>> = {
      register: createRegisterPaymentActions(t).takeRegisterPayment,
      transfer: settlement.recordTransfer,
      payout: settlement.payoutCredit,
      offset: settlement.offsetCredit,
      writeOff: settlement.writeOffBadDebt,
    }
    return (offeredKey ? offeredKey.split(',') : []).map((name) => {
      const dialog = name as PaymentDialog
      return { place: 'main', action: { ...actions[dialog], run: () => open(dialog) } }
    })
  }, [ready, t, offeredKey, open])
  const actions = useRecordActions('invoice', { record, context: NO_CONTEXT, steps, name: '' })
  return { actions, isLoading: status === 'loading' }
}

type PaymentRead = { data: unknown; isError: boolean; isLoading: boolean; refetch: () => unknown }

/** The read that failed without an answer: what was paid is unknown, so the page offers no payment. */
const failedRead = (...reads: PaymentRead[]) => reads.find(({ isError, data }) => isError && data === undefined)

function canTakeAtRegister(invoice: Invoice, access: Access, { rksvMode, outstanding }: ReturnType<typeof useRegisterInvoice>) {
  return (
    rksvMode === 'REQUIRED_ACP_TSE' &&
    can(access, 'cash_register.payment.take') &&
    isSettleableStatus(invoice.status) &&
    Number(outstanding) > 0
  )
}

interface PaymentScope {
  readable: boolean
  visible: boolean
}

/** What was paid and what the register says, from the source the member may read. */
function usePaymentReads(invoice: Invoice, siteId: string | null, { readable, visible }: PaymentScope, access: Access) {
  const query = useInvoiceSettlement(readable ? invoice.id : undefined)
  const settlement = query.data
  const register = useRegisterInvoice(visible ? siteId : null, invoice.id, access, settlement)
  const failed = visible ? failedRead(query, register.read) : undefined
  return {
    settlement,
    register,
    state: settlementState(invoice.status, settlement?.payment, register.outstanding),
    isLoading: query.isLoading || register.read.isLoading,
    /** Set when the payments could not be read: loads them again. */
    retry: failed ? () => void failed.refetch() : null,
  }
}

/**
 * Everything about the payment of an invoice: what is open, the steps the member may run, and which dialog is open.
 * `visible` is false where the endpoints would answer 404 (another site) or nothing can be paid yet (a draft).
 */
export function useInvoicePayments(invoice: Invoice, siteId: string | null, scope: PaymentScope) {
  const { visible } = scope
  const access = useAccess()
  const { settlement, register, state, retry, ...reads } = usePaymentReads(invoice, siteId, scope, access)
  const atRegister = Boolean(visible && siteId) && canTakeAtRegister(invoice, access, register)
  const canOpenBank = useCanOpenBank(access)
  const [dialog, setDialog] = useState<PaymentDialog | null>(null)
  const isUsable = visible && !retry
  const offered = isUsable ? offeredDialogs(invoice, access, settlement, { atRegister, isWaiting: state.isWaiting }) : []
  const { actions, isLoading } = usePaymentSteps(invoice.id, offered, setDialog)
  const manual = settlementVisibility({
    canManage: can(access, 'invoice.settlement.record'),
    rksvMode: register.rksvMode,
    invoiceStatus: invoice.status,
    canIssue: can(access, 'invoice.issue'),
    outstanding: register.outstanding,
    canOpenBank,
  })
  return {
    access,
    invoice,
    siteId,
    visible,
    settlement,
    register,
    canOpenBank,
    state,
    /** How cash and card are taken here; the register has its own dialog instead. */
    manual: !isUsable || atRegister ? ('hidden' as const) : manual,
    atRegister,
    actions,
    offered,
    isLoading: visible && (isLoading || reads.isLoading),
    retry,
    dialog,
    closeDialog: () => setDialog(null),
  }
}

export type InvoicePayments = ReturnType<typeof useInvoicePayments>

/** Why the ACP register cannot take the invoice, once cash or card would come next (AUT-4344). */
export function paymentBlocker({ manual, state, settlement }: InvoicePayments) {
  return manual === 'actions' && state.showRecord ? (settlement?.fiscalisationBlocker ?? null) : null
}
