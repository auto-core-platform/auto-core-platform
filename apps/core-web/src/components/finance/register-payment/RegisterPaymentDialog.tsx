import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  useRegisterPaymentOptions,
  usePayRegisterPayment,
  type PayRegisterPaymentInput,
  type RegisterPayment,
  type RegisterPaymentOptions,
} from '@/api/register-payments'
import { transferAmountPrefill } from '@/components/finance/transfer-payment-form'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { getErrorMessage } from '@/lib/error-utils'
import { LateEntryFields, RegisterPaymentFields } from './RegisterPaymentFields'
import { RegisterReceiptStep } from './RegisterReceiptStep'
import {
  readLateEntry,
  readPaymentForm,
  type LateEntryValues,
  type PaymentBlocker,
  type PaymentFormValues,
} from './register-payment-form'
import { useIdleTimeout, useRegisterMovement } from './use-register-movement'

export const REGISTER_DIALOG_CLASS = 'max-h-[90dvh] overflow-y-auto max-sm:max-w-[calc(100vw-2rem)]'

type Props = { siteId: string; invoiceId: string; onClose: () => void }

function RegisterHead({
  registers,
  register,
  onSelect,
  tseDown,
  error,
}: {
  registers: RegisterPaymentOptions['registers']
  register: RegisterPaymentOptions['registers'][number]
  onSelect: (registerId: string) => void
  tseDown: boolean
  error: string | null
}) {
  const { t } = useTranslation('finance')
  const id = useId()
  return (
    <>
      {registers.length > 1 ? (
        <div className="space-y-1">
          <Label htmlFor={id}>{t('register.register')}</Label>
          <Select value={register.id} onValueChange={onSelect}>
            <SelectTrigger id={id} className="min-h-11">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {registers.map((item) => (
                <SelectItem key={item.id} value={item.id}>{item.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      ) : null}
      {register.testEnvironment ? <p className="text-sm font-medium text-warning">{t('register.test')}</p> : null}
      {tseDown ? <p role="status" className="text-sm font-medium text-warning">{t(register.country === 'AT' ? 'register.atDown' : 'register.tseDown')}</p> : null}
      {error ? <p role="alert" className="text-sm text-destructive">{error}</p> : null}
    </>
  )
}

function lateBlocker(typed: LateEntryValues | null, read: ReturnType<typeof readLateEntry>) {
  return typed && !read ? ('late' as const) : null
}

/** The invoice the cashier came from is chosen with its open balance. */
function initialValues(options: RegisterPaymentOptions, invoiceId: string): PaymentFormValues {
  const first = options.invoices.find((invoice) => invoice.id === invoiceId)
  return {
    method: 'CASH',
    amounts: first ? { [first.id]: transferAmountPrefill(Number(first.outstanding)) } : {},
    cashPart: '',
    cashGiven: '',
    amlConfirmed: false,
  }
}

/** "Bezahlt": once it runs, the movement is no longer cancelled when the dialog goes. */
function usePaySubmit({
  siteId,
  invoiceId,
  keep,
  onBusy,
  onPaid,
}: {
  siteId: string
  invoiceId: string
  keep: (value: boolean) => void
  onBusy: (busy: boolean) => void
  onPaid: (payment: RegisterPayment) => void
}) {
  const { t } = useTranslation('finance')
  const pay = usePayRegisterPayment(siteId, invoiceId)
  const submit = async (movementId: string, input: PayRegisterPaymentInput) => {
    if (pay.isPending) return
    keep(true)
    onBusy(true)
    try {
      onPaid(await pay.mutateAsync({ movementId, input }))
    } catch (failure) {
      keep(false)
      toast.error(getErrorMessage(failure, t('register.failed')))
    } finally {
      onBusy(false)
    }
  }
  return { submit, paying: pay.isPending }
}

function useChosenRegister(siteId: string, invoiceId: string, options: RegisterPaymentOptions) {
  const [chosen, setRegister] = useState<string>()
  const register = options.registers.find((item) => item.id === chosen) ?? options.registers[0]
  const opened = useRegisterMovement(siteId, register?.id, invoiceId)
  const tseDown = Boolean(register?.tseDown) || opened.movement?.tseAvailable === false
  return { register, setRegister, tseDown, ...opened }
}

function NothingToTake({ hasRegister }: { hasRegister: boolean }) {
  const { t } = useTranslation('finance')
  return (
    <p className="text-sm text-muted-foreground">
      {t(hasRegister ? 'register.noInvoices' : 'register.noRegister')}
    </p>
  )
}

function PayFooter({
  blocker,
  silent,
  paying,
  onPay,
}: {
  blocker: PaymentBlocker | 'late' | 'opening' | null
  silent: boolean
  paying: boolean
  onPay: () => void
}) {
  const { t } = useTranslation('finance')
  const reasonId = useId()
  const reason = blocker && !silent ? t(`register.disabled.${blocker}`) : null
  return (
    <DialogFooter className="flex-col gap-1 sm:flex-col sm:space-x-0">
      <Button
        type="button"
        className="min-h-11"
        disabled={Boolean(blocker) || paying}
        aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
        onClick={onPay}
      >
        {paying ? t('register.paying') : t('register.pay')}
      </Button>
      <DisabledReason id={reasonId} reason={reason} />
    </DialogFooter>
  )
}

function PaymentStep({
  siteId,
  invoiceId,
  options,
  onClose,
  onPaid,
  onBusy,
}: Props & {
  options: RegisterPaymentOptions
  onPaid: (payment: RegisterPayment) => void
  onBusy: (busy: boolean) => void
}) {
  const { t } = useTranslation('finance')
  const { register, setRegister, movement, error, keep, tseDown } = useChosenRegister(siteId, invoiceId, options)
  const [values, setValues] = useState(() => initialValues(options, invoiceId))
  const [late, setLate] = useState<LateEntryValues | null>(null)
  const summary = readPaymentForm(options.invoices, values)
  const lateEntry = late ? readLateEntry(late) : null
  const blocker = movement ? (summary.blocker ?? lateBlocker(late, lateEntry)) : 'opening'

  const { submit, paying } = usePaySubmit({ siteId, invoiceId, keep, onBusy, onPaid })

  useIdleTimeout(!paying, () => {
    toast.message(t('register.idle'))
    onClose()
  })

  const pay = () => {
    if (blocker || !movement) return
    void submit(movement.id, { ...summary.request, ...(lateEntry ? { lateEntry } : {}) })
  }

  if (!register || options.invoices.length === 0) {
    return <NothingToTake hasRegister={Boolean(register)} />
  }

  return (
    <div className="space-y-3">
      <RegisterHead
        registers={options.registers}
        register={register}
        onSelect={setRegister}
        tseDown={tseDown}
        error={error}
      />
      <RegisterPaymentFields
        invoices={options.invoices}
        values={values}
        update={(patch) => setValues((current) => ({ ...current, ...patch }))}
        summary={summary}
      />
      <LateEntryFields values={late} onChange={setLate} />
      {/* A failed start already says why above. */}
      <PayFooter blocker={blocker} silent={Boolean(error)} paying={paying} onPay={pay} />
    </div>
  )
}

type Paid = { payment: RegisterPayment; email: string | null }

/** The receipt step once money is booked, otherwise the payment form. */
function DialogBody({
  siteId,
  invoiceId,
  onClose,
  paid,
  options,
  onBusy,
  onPaid,
  onFinishable,
}: Props & {
  paid: Paid | null
  options: ReturnType<typeof useRegisterPaymentOptions>
  onBusy: (busy: boolean) => void
  onPaid: (payment: RegisterPayment, email: string | null) => void
  onFinishable: () => void
}) {
  const { t } = useTranslation('finance')
  if (paid) {
    return (
      <RegisterReceiptStep
        siteId={siteId}
        payment={paid.payment}
        customerEmail={paid.email}
        onDone={onClose}
        onFinishable={onFinishable}
      />
    )
  }
  const { data, error } = options
  if (data) {
    return (
      <PaymentStep
        siteId={siteId}
        invoiceId={invoiceId}
        options={data}
        onClose={onClose}
        onBusy={onBusy}
        onPaid={(payment) => onPaid(payment, data.customerEmail)}
      />
    )
  }
  if (!error) return null
  return <p role="alert" className="text-sm text-destructive">{getErrorMessage(error, t('register.failed'))}</p>
}

/** AUT-4489 "Kassieren": mounted only while it is open, so closing cancels the started transaction. */
export function RegisterPaymentDialog({ siteId, invoiceId, onClose }: Props) {
  const { t } = useTranslation('finance')
  const options = useRegisterPaymentOptions(siteId, invoiceId)
  // Kept from the moment of payment: the options change once the money is booked.
  const [paid, setPaid] = useState<Paid | null>(null)
  const [busy, setBusy] = useState(false)
  const [finishable, setFinishable] = useState(false)
  const locked = busy || (paid !== null && !finishable)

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
            {paid ? t('register.receipt.title', { number: paid.payment.number }) : t('register.title')}
            {!paid && options.data ? ` – ${options.data.customerName}` : ''}
          </DialogTitle>
        </DialogHeader>
        <DialogBody
          siteId={siteId}
          invoiceId={invoiceId}
          onClose={onClose}
          paid={paid}
          options={options}
          onBusy={setBusy}
          onPaid={(payment, email) => setPaid({ payment, email })}
          onFinishable={() => setFinishable(true)}
        />
      </DialogContent>
    </Dialog>
  )
}
