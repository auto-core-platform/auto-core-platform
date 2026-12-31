import { useRef, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { ClientValidationError } from '@/api/api-error'
import type { RegisterPayment } from '@/api/register-payments'
import { registerPaymentKeys } from '@/api/register-payments'
import { refreshReceivables } from '@/api/receivables-refresh'
import { fetchWithAuth } from '@/api/client'
import { invoiceKeys } from '@/api/sales'
import { salesOrderKeys } from '@/api/sales-orders'
import { workshopKeys } from '@/api/workshop/keys'
import { SettlementMutationError, type RecordSettlementInput } from '@/api/useInvoiceSettlement'
import { readPaymentWarnings, type PaymentWarning } from '@/components/finance/payment-checks'
import { getErrorMessage, throwHttpError } from '@/lib/error-utils'
import { i18n } from '@/lib/i18n'
import { taxCaseAccountPath } from '@/lib/tax-case-account'
import type { CheckoutSummary, IssueInvoice, IssuedInvoice } from './checkout-types'
import { useManualCheckout } from './use-manual-checkout'
import { useRegisterCheckout } from './use-register-checkout'

/** The invoice as the server has it now. */
export async function readIssuedInvoice(invoiceId: string): Promise<IssuedInvoice & { status: string }> {
  const response = await fetchWithAuth(`/api/sales/invoices/${invoiceId}`)
  if (!response.ok) await throwHttpError(response, i18n.t('finance:checkout.failed'))
  const invoice = (await response.json()) as {
    invoice_number: string | null
    status: string
    outstanding_amount?: string
    total_gross: string
  }
  return {
    id: invoiceId,
    number: invoice.invoice_number ?? '',
    status: invoice.status,
    outstanding: invoice.outstanding_amount ?? invoice.total_gross,
  }
}

export type CheckoutOutcome =
  | { kind: 'receipt'; payment: RegisterPayment }
  | { kind: 'paid' }
  /** Booked, but the signature is still open: the invoice page reconciles it. */
  | { kind: 'open' }

const SETTLED = ['SETTLED', 'SETTLED_EXTERNAL']
const sameAmount = (a: string, b: string) => Math.round(Number(a) * 100) === Math.round(Number(b) * 100)

type Params = {
  siteId: string
  summary: CheckoutSummary
  /** Set when the invoice was issued before the dialog opened. */
  issuedInvoice: IssuedInvoice | null
  issueInvoice: IssueInvoice
}

/** One confirmation: issue the invoice if there is none yet, then take the money. Each step continues where it is. */
export function useCheckout({ siteId, summary, issuedInvoice, issueInvoice }: Params) {
  const { t } = useTranslation('finance')
  const queryClient = useQueryClient()
  const [invoice, setInvoice] = useState(issuedInvoice)
  const [draftId, setDraftId] = useState<string | null>(null)
  const [amountToPay, setAmountToPay] = useState(issuedInvoice?.outstanding ?? summary.amountToPay)
  const [outcome, setOutcome] = useState<CheckoutOutcome | null>(null)
  const [error, setError] = useState<string | null>(null)
  /** Set with `error` when the tax case of the invoice has no revenue account. */
  const [accountPath, setAccountPath] = useState<string | undefined>()
  const [busy, setBusy] = useState(false)
  const running = useRef(false)
  const external = summary.paymentWay === 'EXTERNAL_KASSE'
  const atRegister = summary.paymentWay === 'REGISTER'
  const register = useRegisterCheckout(siteId, amountToPay, summary.registers.map((item) => item.id))
  const manual = useManualCheckout(external, amountToPay)
  /** A booking the API asked back about (AUT-3327), held until the user confirms or dismisses it. */
  const [asked, setAsked] = useState<{ warnings: PaymentWarning[]; input: RecordSettlementInput } | null>(null)

  const refresh = () => {
    for (const queryKey of [invoiceKeys.all, salesOrderKeys.all, workshopKeys.all, registerPaymentKeys.all]) {
      void queryClient.invalidateQueries({ queryKey })
    }
    refreshReceivables(queryClient)
  }

  /** The invoice to pay, or null when the confirmation has to be repeated or nothing is left to pay. */
  const invoiceToPay = async (): Promise<IssuedInvoice | null> => {
    const current = invoice ? await readIssuedInvoice(invoice.id) : await issueInvoice(setDraftId)
    setInvoice(current)
    if (Number(current.outstanding) <= 0) {
      const replayed = atRegister ? register.replay() : null
      setOutcome(replayed ? { kind: 'receipt', payment: await replayed } : { kind: 'paid' })
      return null
    }
    if (!sameAmount(current.outstanding, amountToPay)) {
      setAmountToPay(current.outstanding)
      setError(t('checkout.amountChanged'))
      return null
    }
    return current
  }

  const record = async (invoiceId: string, input: RecordSettlementInput) => {
    const result = await manual.pay(invoiceId, input)
    if (!SETTLED.includes(result.payment?.status ?? '')) {
      if (result.payment?.status === 'REJECTED') throw new ClientValidationError(t('checkout.rejected'))
      setOutcome({ kind: 'open' })
      return
    }
    const rest = await readIssuedInvoice(invoiceId)
    setInvoice(rest)
    if (Number(rest.outstanding) > 0) setAmountToPay(rest.outstanding)
    else setOutcome({ kind: 'paid' })
  }

  const run = async (step: () => Promise<void>, input?: RecordSettlementInput) => {
    if (running.current) return
    running.current = true
    setBusy(true)
    setError(null)
    setAccountPath(undefined)
    try {
      await step()
    } catch (failure) {
      const questions = input ? readPaymentWarnings(failure) : null
      if (input && questions) setAsked({ warnings: questions, input })
      else {
        setAccountPath(taxCaseAccountPath(failure))
        setError(
          failure instanceof SettlementMutationError
            ? t(failure.i18nKey)
            : getErrorMessage(failure, t('checkout.failed')),
        )
      }
    } finally {
      running.current = false
      setBusy(false)
      refresh()
    }
  }

  const confirm = (values?: RecordSettlementInput) => {
    if (atRegister) {
      if (register.summary.blocker) return
      void run(async () => {
        const current = await invoiceToPay()
        if (current) setOutcome({ kind: 'receipt', payment: await register.pay(current.id) })
      })
      return
    }
    if (!values && (manual.amount.blocker || !manual.check())) return
    const input = values ?? manual.input()
    void run(async () => {
      const current = await invoiceToPay()
      if (current) await record(current.id, input)
    }, input)
  }

  return {
    invoice,
    draftId,
    amountToPay,
    outcome,
    error,
    accountPath,
    busy,
    register,
    manual,
    confirm: () => confirm(),
    warningDialog: {
      warnings: asked?.warnings ?? null,
      onCancel: () => setAsked(null),
      onConfirm: () => {
        if (!asked) return
        setAsked(null)
        confirm({ ...asked.input, confirmWarnings: true })
      },
    },
  }
}
