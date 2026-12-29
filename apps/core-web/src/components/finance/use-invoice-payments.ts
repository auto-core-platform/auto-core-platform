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

export type PaymentDialog = 'register' | 'transfer' | 'payout' | 'offset'
type PaymentAction = ReturnType<typeof createInvoiceSettlementActions>['record']
type StepContext = Parameters<PaymentAction['run']>[1]

const NO_CONTEXT: StepContext = { run: () => {} }

/** Which payment steps the invoice allows. Without the settlement read the open amount is unknown: the server decides. */
function offeredDialogs(invoice: Invoice, access: Access, settlement: SettlementResponse | undefined, { atRegister, isWaiting }: { atRegister: boolean; isWaiting: boolean }): PaymentDialog[] {
  const mayRecord = can(access, 'invoice.transfer.record')
  const open = !isWaiting && (settlement?.outstanding === undefined || Number(settlement.outstanding) > 0)
  const offered: Record<PaymentDialog, boolean> = {
    register: atRegister,
    transfer: mayRecord && isSettleableStatus(invoice.status) && open,
    payout: mayRecord && Number(settlement?.invoiceCredit) > 0,
    offset: mayRecord && Number(settlement?.invoiceCredit) > 0,
  }
  return (Object.keys(offered) as PaymentDialog[]).filter((dialog) => offered[dialog])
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

/**
 * Everything about the payment of an invoice: what is open, the steps the member may run, and which dialog is open.
 * `visible` is false where the endpoints would answer 404 (another site) or nothing can be paid yet (a draft).
 */
export function useInvoicePayments(invoice: Invoice, siteId: string | null, { readable, visible }: { readable: boolean; visible: boolean }) {
  const access = useAccess()
  const query = useInvoiceSettlement(readable ? invoice.id : undefined)
  const settlement = query.data
  const register = useRegisterInvoice(visible ? siteId : null, invoice.id, access, settlement)
  const atRegister = Boolean(visible && siteId) && canTakeAtRegister(invoice, access, register)
  const canOpenBank = useCanOpenBank(access)
  const [dialog, setDialog] = useState<PaymentDialog | null>(null)
  const state = settlementState(invoice.status, settlement?.payment, register.outstanding)
  const failed = visible ? failedRead(query, register.read) : undefined
  const isUsable = visible && !failed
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
    isLoading: visible && [isLoading, query.isLoading, register.read.isLoading].some(Boolean),
    /** Set when the payments could not be read: loads them again. */
    retry: failed ? () => void failed.refetch() : null,
    dialog,
    closeDialog: () => setDialog(null),
  }
}

export type InvoicePayments = ReturnType<typeof useInvoicePayments>

/** Why the ACP register cannot take the invoice, once cash or card would come next (AUT-4344). */
export function paymentBlocker({ manual, state, settlement }: InvoicePayments) {
  return manual === 'actions' && state.showRecord ? (settlement?.fiscalisationBlocker ?? null) : null
}
