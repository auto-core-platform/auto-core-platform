import { useId, useState, type ReactNode } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { FinanceLocaleGate } from '@/components/finance/FinanceLocaleGate'
import { TaxCaseAccountLink } from '@/components/sales/TaxCaseAccountLink'
import { ExternalReceiptFields } from '@/components/finance/InvoiceSettlementActions'
import { PaymentWarningDialog } from '@/components/finance/PaymentWarningDialog'
import { REGISTER_DIALOG_CLASS } from '@/components/finance/register-payment/RegisterPaymentDialog'
import { TenderFields } from '@/components/finance/register-payment/RegisterPaymentFields'
import { RegisterReceiptStep } from '@/components/finance/register-payment/RegisterReceiptStep'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatCurrency } from '@/lib/format'
import type { CheckoutSummary, IssueInvoice, IssuedInvoice } from './checkout-types'
import { useCheckout } from './use-checkout'

type Props = {
  siteId: string
  summary: CheckoutSummary
  issuedInvoice: IssuedInvoice | null
  issueInvoice: IssueInvoice
  onClose: () => void
  /** Under the amounts: what else the confirmation leaves behind (AUT-4738). */
  notice?: ReactNode
  /** Why the confirmation cannot run now; the notice says what to do. */
  blockedReason?: string | null
  /** The last step, once the money is taken or booked. */
  afterPayment?: ReactNode
  /** Runs when the dialog is left through its last step. */
  onDone?: () => void
}

type Checkout = ReturnType<typeof useCheckout>

const invoicePath = (route: string, id: string) => route.replace(':id', id)

function InvoiceLink({ to, label }: { to: string; label: string }) {
  return (
    <Button variant="link" className="h-auto min-h-11 justify-start px-0" asChild>
      <Link to={to}>{label}</Link>
    </Button>
  )
}

function Amounts({ summary, amountToPay }: { summary: CheckoutSummary; amountToPay: string }) {
  const { t } = useTranslation('finance')
  const rows = [
    [t('checkout.gross'), formatCurrency(Number(summary.gross))],
    ...(Number(summary.downPayments) > 0
      ? [[t('checkout.downPayments'), `−${formatCurrency(Number(summary.downPayments))}`]]
      : []),
  ]
  return (
    <dl className="space-y-1 text-sm tabular-nums">
      <div className="flex justify-between gap-4">
        <dt className="text-muted-foreground">{t('checkout.recipient')}</dt>
        <dd className="min-w-0 break-words text-right">{summary.recipientName}</dd>
      </div>
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-4">
          <dt className="text-muted-foreground">{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
      <div className="flex items-baseline justify-between gap-4 border-t pt-1">
        <dt className="font-semibold">{t('checkout.amountToPay')}</dt>
        <dd className="text-2xl font-bold" data-testid="checkout-amount">{formatCurrency(Number(amountToPay))}</dd>
      </div>
    </dl>
  )
}

/** What is already valid after a step, so nothing is done twice. */
function Progress({ checkout }: { checkout: Checkout }) {
  const { t } = useTranslation('finance')
  const { invoice, draftId } = checkout
  if (invoice) {
    return (
      <div className="text-sm">
        <p role="status" className="font-medium">{t('checkout.issuedOpen', { number: invoice.number })}</p>
        <InvoiceLink to={invoicePath(APP_ROUTE_PATHS.salesInvoiceDetail, invoice.id)} label={t('checkout.openInvoice')} />
      </div>
    )
  }
  if (!draftId || checkout.busy) return null
  return (
    <div className="text-sm">
      <p role="status" className="font-medium">{t('checkout.draftOnly')}</p>
      <InvoiceLink to={invoicePath(APP_ROUTE_PATHS.salesInvoiceEdit, draftId)} label={t('checkout.openDraft')} />
    </div>
  )
}

function RegisterChoice({ summary, checkout }: { summary: CheckoutSummary; checkout: Checkout }) {
  const { t } = useTranslation('finance')
  const id = useId()
  const { register } = checkout
  const chosen = summary.registers.find((item) => item.id === register.registerId)
  return (
    <>
      {summary.registers.length > 1 ? (
        <div className="space-y-1">
          <Label htmlFor={id}>{t('register.register')}</Label>
          <Select value={register.registerId} onValueChange={register.setRegister}>
            <SelectTrigger id={id} className="min-h-11">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {summary.registers.map((item) => (
                <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      {chosen?.testEnvironment ? <p className="text-sm font-medium text-warning">{t('register.test')}</p> : null}
      {chosen?.tseDown ? (
        <p role="status" className="text-sm font-medium text-warning">
          {t(chosen.country === 'AT' ? 'register.atDown' : 'register.tseDown')}
        </p>
      ) : null}
      <TenderFields values={register.values} update={register.update} summary={register.summary} />
    </>
  )
}

function ManualFields({ external, checkout }: { external: boolean; checkout: Checkout }) {
  const { t } = useTranslation('finance')
  const id = useId()
  const { manual } = checkout
  return (
    <>
      <ToggleGroup
        type="single"
        variant="outline"
        className="justify-start"
        aria-label={t('register.method')}
        value={manual.method}
        onValueChange={(method) => {
          if (method) manual.setMethod(method as 'CASH' | 'CARD')
        }}
      >
        <ToggleGroupItem value="CASH" className="min-h-11 flex-1">{t('register.cash')}</ToggleGroupItem>
        <ToggleGroupItem value="CARD" className="min-h-11 flex-1">{t('register.card')}</ToggleGroupItem>
      </ToggleGroup>
      <div className="space-y-1">
        <Label htmlFor={id} className={REQUIRED_LABEL_CLASS}>{t('settlement.transfer.amount')}</Label>
        <Input
          id={id}
          className="min-h-11"
          inputMode="decimal"
          aria-required
          value={manual.amount.value}
          onChange={(event) => manual.setAmount(event.target.value)}
        />
      </div>
      {external ? (
        <div className="flex flex-col gap-2">
          {/* Enter submits the dialog's form. */}
          <ExternalReceiptFields form={{ receipt: manual.receipt, submit: () => undefined }} />
        </div>
      ) : null}
    </>
  )
}

function disabledReason(t: ReturnType<typeof useTranslation<'finance'>>['t'], atRegister: boolean, checkout: Checkout) {
  if (atRegister) {
    const { blocker } = checkout.register.summary
    return blocker ? t(`register.disabled.${blocker}`) : null
  }
  const { blocker } = checkout.manual.amount
  return blocker ? t(`settlement.transfer.disabled.${blocker}`) : null
}

type ConfirmProps = { summary: CheckoutSummary; checkout: Checkout } & Pick<Props, 'notice' | 'blockedReason'>

function ConfirmStep({ summary, checkout, notice, blockedReason }: ConfirmProps) {
  const { t } = useTranslation('finance')
  const reasonId = useId()
  const atRegister = summary.paymentWay === 'REGISTER'
  const reason = blockedReason || disabledReason(t, atRegister, checkout)
  return (
    <form
      className="space-y-3"
      noValidate
      onSubmit={(event) => {
        event.preventDefault()
        if (!blockedReason) checkout.confirm()
      }}
    >
      <Amounts summary={summary} amountToPay={checkout.amountToPay} />
      {notice}
      <Progress checkout={checkout} />
      {atRegister ? (
        <RegisterChoice summary={summary} checkout={checkout} />
      ) : (
        <ManualFields external={summary.paymentWay === 'EXTERNAL_KASSE'} checkout={checkout} />
      )}
      {checkout.error ? <p role="alert" className="text-sm text-destructive">{checkout.error}</p> : null}
      <TaxCaseAccountLink to={checkout.accountPath} />
      <DialogFooter className="flex-col gap-1 sm:flex-col sm:space-x-0">
        <Button
          type="submit"
          className="min-h-11"
          disabled={Boolean(reason) || checkout.busy}
          aria-busy={checkout.busy}
          aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
        >
          {checkout.busy ? t('register.paying') : t('register.take')}
        </Button>
        <DisabledReason id={reasonId} reason={reason} />
      </DialogFooter>
    </form>
  )
}

function DoneStep({ checkout, onClose, afterPayment }: { checkout: Checkout; onClose: () => void; afterPayment?: ReactNode }) {
  const { t } = useTranslation('finance')
  const invoice = checkout.invoice!
  const key = checkout.outcome?.kind === 'open' ? 'checkout.issuedOpen' : 'checkout.paid'
  return (
    <div className="space-y-3">
      <p role="status" className="font-medium">{t(key, { number: invoice.number })}</p>
      <InvoiceLink to={invoicePath(APP_ROUTE_PATHS.salesInvoiceDetail, invoice.id)} label={t('checkout.openInvoice')} />
      {afterPayment}
      <DialogFooter>
        <Button type="button" className="min-h-11" data-action-exempt="ui-state" onClick={onClose}>
          {t('register.receipt.done')}
        </Button>
      </DialogFooter>
    </div>
  )
}

function CheckoutContent({ siteId, summary, issuedInvoice, issueInvoice, onClose, notice, blockedReason, afterPayment, onDone }: Props) {
  const { t } = useTranslation('finance')
  const checkout = useCheckout({ siteId, summary, issuedInvoice, issueInvoice })
  // A register payment is left only once its receipt was printed or offered.
  const [finishable, setFinishable] = useState(false)
  const { outcome } = checkout
  const locked = checkout.busy || (outcome?.kind === 'receipt' && !finishable)
  const finish = () => {
    onDone?.()
    onClose()
  }

  let body = <ConfirmStep summary={summary} checkout={checkout} notice={notice} blockedReason={blockedReason} />
  if (outcome?.kind === 'receipt') {
    body = (
      <>
        {afterPayment}
        <RegisterReceiptStep
          siteId={siteId}
          payment={outcome.payment}
          customerEmail={summary.recipientEmail}
          onDone={finish}
          onFinishable={() => setFinishable(true)}
        />
      </>
    )
  } else if (outcome) {
    body = <DoneStep checkout={checkout} onClose={finish} afterPayment={afterPayment} />
  }

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !locked) onClose()
      }}
    >
      <DialogContent className={REGISTER_DIALOG_CLASS} aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>
            {outcome?.kind === 'receipt'
              ? t('register.receipt.title', { number: outcome.payment.number })
              : t('register.title')}
          </DialogTitle>
        </DialogHeader>
        {body}
        <PaymentWarningDialog {...checkout.warningDialog} />
      </DialogContent>
    </Dialog>
  )
}

/** AUT-4731 "Kassieren": invoice and payment in one dialog. Mounted only while open. */
export function CheckoutDialog(props: Props) {
  return (
    <FinanceLocaleGate>
      <CheckoutContent {...props} />
    </FinanceLocaleGate>
  )
}
