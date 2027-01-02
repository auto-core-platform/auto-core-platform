import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { useRegisterPayments } from '@/api/register-payments'
import { SIDE_ACTION } from '@/components/document/SideCardHeader'
import { PageCard } from '@/components/page/PageCard'
import type { PageAction } from '@/components/page/page-actions'
import { Button } from '@/components/ui/button'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { openBankAmountHref } from '@/lib/bank-transaction-links'
import { formatCurrency } from '@/lib/format'
import { BadDebtHistory } from './bad-debt/BadDebtHistory'
import { FinanceLocaleGate } from './FinanceLocaleGate'
import { InvoiceAdvanceOffset, useInvoiceAdvances } from './invoice-advance-offset'
import { InvoicePaymentRows } from './InvoicePaymentRows'
import { InvoiceSettlementActions } from './InvoiceSettlementActions'
import { RegisterPaymentRows } from './register-payment/RegisterPaymentRows'
import { SettlementReceiptDetails } from './SettlementReceiptDetails'
import { paymentBlocker, type InvoicePayments } from './use-invoice-payments'

interface Props {
  payments: InvoicePayments
  customerName: string
  /** The page has a main button already: the one of the form stays quiet, and that step is not repeated here. */
  mainId: string | undefined
}

function StepButton({ step }: { step: PageAction }) {
  return (
    <Button type="button" variant="outline" size="sm" className={SIDE_ACTION} data-action-id={step.id} disabled={step.disabled} onClick={step.run}>
      {step.label}
    </Button>
  )
}

/** The bank reconciliation is offered for a transfer that is already on the statement. */
function offersBankLink({ canOpenBank, atRegister, manual }: InvoicePayments) {
  return canOpenBank && (atRegister || manual === 'bankLink' || manual === 'fiscalOff')
}

/** What the invoice allows next, apart from the main button of the page. */
function NextSteps({ payments, steps }: { payments: InvoicePayments; steps: readonly PageAction[] }) {
  const { t, i18n } = useTranslation('finance')
  const hasBankLink = offersBankLink(payments)
  if (steps.length === 0 && !hasBankLink) return null
  return (
    <div className="flex flex-wrap items-center gap-2">
      {steps.map((step) => <StepButton key={step.id} step={step} />)}
      {hasBankLink ? (
        <Link
          to={openBankAmountHref(payments.register.outstanding, i18n.language)}
          className="inline-flex min-h-11 items-center text-primary underline-offset-4 hover:underline sm:pointer-fine:min-h-8"
        >
          {t('settlement.fiscalOffNext')}
        </Link>
      ) : null}
    </div>
  )
}

const CREDIT_STEPS: readonly string[] = [ENTITY_ACTION_IDS.invoicePayoutCredit, ENTITY_ACTION_IDS.invoiceOffsetCredit]

/** What was paid too much on this invoice, with the two ways to give it back. */
function InvoiceCredit({ amount, steps }: { amount: number; steps: readonly PageAction[] }) {
  const { t } = useTranslation('finance')
  if (!(amount > 0)) return null
  return (
    <div className="space-y-2">
      <p className="flex justify-between gap-3">
        <span className="min-w-0">{t('settlement.credit.fromInvoice')}</span>
        <span className="shrink-0 font-medium tabular-nums" data-testid="invoice-payment-credit">{formatCurrency(amount)}</span>
      </p>
      <div className="flex flex-wrap gap-2 empty:hidden">{steps.map((step) => <StepButton key={step.id} step={step} />)}</div>
    </div>
  )
}

/** The form for cash and card, or the repair of a receipt. */
function hasManualPart(payments: InvoicePayments) {
  const { manual, state } = payments
  if (manual !== 'actions') return false
  return state.showReconcile || state.showCancel || (state.showRecord && !paymentBlocker(payments))
}

function hasHistory({ settlement }: InvoicePayments) {
  const rows = [settlement?.bankPayments, settlement?.badDebts].some((list) => Boolean(list?.length))
  return Boolean(settlement?.payment || rows || Number(settlement?.invoiceCredit) > 0)
}

/** False when the card would show nothing but its title. */
function useHasContent(payments: InvoicePayments, steps: readonly PageAction[], registerSite: string | null) {
  const { invoice } = payments
  const entries = useRegisterPayments(registerSite ?? '', invoice.id, Boolean(registerSite)).data?.data ?? []
  const advances = useInvoiceAdvances(invoice.id, invoice.status)
  return [entries, advances, steps].some((list) => list.length > 0) || offersBankLink(payments) || hasManualPart(payments) || hasHistory(payments)
}

function LoadedPaymentCard({ payments, customerName, mainId }: Props) {
  const { t } = useTranslation('finance')
  const { invoice, siteId, settlement, register } = payments
  const registerSite = register.usesRegister ? siteId : null
  const steps = payments.actions.filter((step) => step.id !== mainId)
  if (!useHasContent(payments, steps, registerSite)) return null
  return (
    <PageCard title={t('settlement.payments.title')} testId="invoice-payment-card">
      {payments.manual === 'actions' ? <InvoiceSettlementActions key={invoice.id} payments={payments} quiet={mainId !== undefined} /> : null}
      <SettlementReceiptDetails payment={settlement?.payment} timeZone={register.siteTimezone} />
      <NextSteps payments={payments} steps={steps.filter(({ id }) => !CREDIT_STEPS.includes(id))} />
      <InvoiceCredit amount={Number(settlement?.invoiceCredit)} steps={steps.filter(({ id }) => CREDIT_STEPS.includes(id))} />
      <InvoiceAdvanceOffset invoiceId={invoice.id} invoiceStatus={invoice.status} />
      <InvoicePaymentRows settlement={settlement} invoice={invoice} customerName={customerName} />
      <BadDebtHistory invoiceId={invoice.id} entries={settlement?.badDebts ?? []} />
      {registerSite ? <RegisterPaymentRows siteId={registerSite} invoiceId={invoice.id} timeZone={register.siteTimezone} /> : null}
    </PageCard>
  )
}

/** All about the money of one invoice: how to take it and what was booked. */
export function InvoicePaymentCard(props: Props) {
  if (!props.payments.visible) return null
  return (
    <FinanceLocaleGate>
      <LoadedPaymentCard {...props} />
    </FinanceLocaleGate>
  )
}
