import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  findEarlierOldDocument,
  useBookOldDocument,
  type EarlierOldDocument,
  type OldDocumentRequest,
} from '@/api/cash-book'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DateField } from '@/components/ui/date-field'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { todayInputValue } from '@/lib/date-utils'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatDateTime } from '@/lib/format'
import { generateId } from '@/lib/id'
import { apiAmount, completeDocument, documentTotal, type CashBlocker, type OldDocumentValues } from './cash-book-form'
import { AmountField, CashDialog, SelectField, TextField } from './cash-dialog'

type Props = { siteId: string; registerId: string; onClose: () => void; onBooked: (movementId: string) => void }

type Tender = 'CASH' | 'CARD'

const emptyRow = () => ({ key: generateId(), number: '', date: '', amount: '' })

/**
 * "This number was already paid": looked up when a number field is left, and required once the server says so.
 * A second booking needs the tick.
 */
function useAlreadyPaid(siteId: string, kind: 'payment' | 'payout') {
  const [found, setFound] = useState<Record<string, EarlierOldDocument>>({})
  const [refused, setRefused] = useState(false)
  const [confirmed, setConfirmed] = useState(false)

  const look = async (number: string) => {
    const wanted = number.trim()
    if (!wanted) return
    const earlier = await findEarlierOldDocument(siteId, kind, wanted).catch(() => null)
    setFound((current) => {
      const next = { ...current }
      if (earlier) next[wanted] = earlier
      else delete next[wanted]
      return next
    })
  }

  return { found, refused, setRefused, confirmed, setConfirmed, look }
}

function AlreadyPaidNotice({
  earlier,
  required,
  confirmed,
  onConfirm,
}: {
  earlier: EarlierOldDocument[]
  required: boolean
  confirmed: boolean
  onConfirm: (value: boolean) => void
}) {
  const { t } = useTranslation('finance')
  if (earlier.length === 0 && !required) return null
  return (
    <div role="alert" className="space-y-1 rounded-md border border-warning p-3 text-sm">
      <p className="font-medium text-warning">{t('cashBook.old.alreadyPaid')}</p>
      {earlier.map((entry) => (
        <p key={entry.number}>
          {t('cashBook.old.earlier', {
            number: entry.number,
            date: formatDateTime(entry.createdAt),
            amount: formatCurrency(Number(entry.amount)),
            register: entry.registerName,
          })}
        </p>
      ))}
      <label className="flex min-h-11 items-center gap-2">
        <Checkbox checked={confirmed} onCheckedChange={(value) => onConfirm(value === true)} />
        {t('cashBook.old.confirmAgain')}
      </label>
    </div>
  )
}

function TenderField({ value, onChange }: { value: Tender; onChange: (value: Tender) => void }) {
  const { t } = useTranslation('finance')
  return (
    <SelectField
      label={t('cashBook.old.tender')}
      value={value}
      options={(['CASH', 'CARD'] as const).map((tender) => ({ value: tender, label: t(`cashBook.old.tenders.${tender}`) }))}
      onChange={(next) => onChange(next as Tender)}
    />
  )
}

function DateRow({ label, value, onChange }: { label: string; value: string; onChange: (value: string) => void }) {
  const id = useId()
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className={REQUIRED_LABEL_CLASS}>
        {label}
      </Label>
      <DateField id={id} value={value} onChange={onChange} maxDate={todayInputValue()} required />
    </div>
  )
}

/** One booking per open dialog; the server's "already paid" and money laundering answers become ticks. */
function useOldSubmit({ siteId, registerId, onClose, onBooked }: Props, paid: ReturnType<typeof useAlreadyPaid>) {
  const { t } = useTranslation('finance')
  const book = useBookOldDocument(siteId, registerId)
  const [aml, setAml] = useState({ asked: false, confirmed: false })
  const [error, setError] = useState<string | null>(null)

  const submit = async (request: OldDocumentRequest) => {
    setError(null)
    try {
      const { ids } = await book.mutateAsync(request)
      toast.success(t('cashBook.booked'))
      onBooked(ids[0])
      onClose()
    } catch (failure) {
      const code = getErrorCode(failure)
      if (code === 'CASH_OLD_NUMBER_ALREADY_PAID') paid.setRefused(true)
      if (code === 'CASH_AML_CONFIRMATION_REQUIRED') setAml((current) => ({ ...current, asked: true }))
      setError(getErrorMessage(failure, t('cashBook.failed')))
    }
  }

  const confirmAml = (confirmed: boolean) => setAml({ asked: true, confirmed })
  return { submit, pending: book.isPending, error, aml, confirmAml }
}

export function AmlNotice({ confirmed, onConfirm }: { confirmed: boolean; onConfirm: (value: boolean) => void }) {
  const { t } = useTranslation('finance')
  return (
    <label className="flex min-h-11 items-center gap-2 text-sm">
      <Checkbox checked={confirmed} onCheckedChange={(value) => onConfirm(value === true)} />
      {t('register.amlConfirm')}
    </label>
  )
}

type Row = OldDocumentValues & { key: string }

function paymentBlocker(customer: string, rows: Row[]): CashBlocker | null {
  if (!customer.trim()) return 'customer'
  const today = todayInputValue()
  return rows.every((row) => completeDocument(row, today)) ? null : 'document'
}

function confirmBlocker(paid: ReturnType<typeof useAlreadyPaid>, shown: number, aml: { asked: boolean; confirmed: boolean }) {
  if ((shown > 0 || paid.refused) && !paid.confirmed) return 'confirmPaid' as const
  return aml.asked && !aml.confirmed ? ('confirmAml' as const) : null
}

function DocumentRows({
  rows,
  setRows,
  onNumberDone,
}: {
  rows: Row[]
  setRows: (rows: Row[]) => void
  onNumberDone: (number: string) => void
}) {
  const { t } = useTranslation('finance')
  const change = (key: string, patch: Partial<Row>) =>
    setRows(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)))
  return (
    <>
      {rows.map((row) => (
        <fieldset key={row.key} className="space-y-3 rounded-md border p-3">
          <TextField
            label={t('cashBook.old.number')}
            maxLength={60}
            value={row.number}
            onChange={(number) => change(row.key, { number })}
            onBlur={() => onNumberDone(row.number)}
          />
          <DateRow label={t('cashBook.old.date')} value={row.date} onChange={(date) => change(row.key, { date })} />
          <AmountField label={t('cashBook.amount')} value={row.amount} onChange={(amount) => change(row.key, { amount })} />
        </fieldset>
      ))}
      <Button
        type="button"
        variant="ghost"
        className="min-h-11"
        data-action-exempt="ui-state"
        disabled={rows.length >= 20}
        onClick={() => setRows([...rows, emptyRow()])}
      >
        {t('cashBook.old.addInvoice')}
      </Button>
    </>
  )
}

/** "Alte Rechnung kassieren": old number, date and customer; cash or card (AUT-4490). */
export function OldPaymentDialog(props: Props) {
  const { t } = useTranslation('finance')
  const [idempotencyKey] = useState(generateId)
  const [customer, setCustomer] = useState('')
  const [rows, setRows] = useState<Row[]>(() => [emptyRow()])
  const [tender, setTender] = useState<Tender>('CASH')
  const paid = useAlreadyPaid(props.siteId, 'payment')
  const { submit, pending, error, aml, confirmAml } = useOldSubmit(props, paid)
  const earlier = rows.map((row) => paid.found[row.number.trim()]).filter(Boolean)
  const blocker = paymentBlocker(customer, rows) ?? confirmBlocker(paid, earlier.length, aml)

  return (
    <CashDialog
      title={t('cashBook.actions.oldPayment')}
      hint={{ label: t('cashBook.old.hintLabel'), text: t('cashBook.old.paymentHint') }}
      submitLabel={t('cashBook.old.take', { amount: formatCurrency(documentTotal(rows)) })}
      reason={blocker ? t(`cashBook.blockers.${blocker}`) : null}
      pending={pending}
      error={error}
      onClose={props.onClose}
      onSubmit={() =>
        void submit({
          kind: 'old-payments',
          body: {
            idempotencyKey,
            customerName: customer.trim(),
            tender,
            documents: rows.map((row) => ({
              number: row.number.trim(),
              date: row.date,
              amount: apiAmount(row.amount) ?? '',
            })),
            confirmAlreadyPaid: paid.confirmed,
            amlConfirmed: aml.confirmed,
          },
        })
      }
    >
      <TextField label={t('cashBook.old.customer')} maxLength={140} value={customer} onChange={setCustomer} />
      <DocumentRows rows={rows} setRows={setRows} onNumberDone={(number) => void paid.look(number)} />
      <TenderField value={tender} onChange={setTender} />
      <AlreadyPaidNotice earlier={earlier} required={paid.refused} confirmed={paid.confirmed} onConfirm={paid.setConfirmed} />
      {aml.asked ? <AmlNotice confirmed={aml.confirmed} onConfirm={confirmAml} /> : null}
    </CashDialog>
  )
}

type Payout = {
  customer: string
  creditNoteNumber: string
  creditNoteDate: string
  oldInvoiceNumber: string
  amount: string
  tender: Tender
  reason: string
}

function payoutBlocker(values: Payout, till: number, reasonNeeded: boolean): CashBlocker | null {
  if (!values.customer.trim()) return 'customer'
  const today = todayInputValue()
  const creditNote = values.creditNoteNumber.trim() && values.creditNoteDate && values.creditNoteDate <= today
  if (!creditNote || !values.oldInvoiceNumber.trim()) return 'creditNote'
  const amount = apiAmount(values.amount)
  if (!amount) return 'amount'
  if (values.tender === 'CASH' && Number(amount) > till) return 'tillShort'
  return reasonNeeded && !values.reason.trim() ? 'reason' : null
}

/** The payout for an invoice of the old system, against the credit note accounting issued (AUT-4490). */
export function OldPayoutDialog(props: Props & { till: number }) {
  const { t } = useTranslation('finance')
  const [idempotencyKey] = useState(generateId)
  const [values, setValues] = useState<Payout>({
    customer: '',
    creditNoteNumber: '',
    creditNoteDate: '',
    oldInvoiceNumber: '',
    amount: '',
    tender: 'CASH',
    reason: '',
  })
  const update = (patch: Partial<Payout>) => setValues((current) => ({ ...current, ...patch }))
  const paid = useAlreadyPaid(props.siteId, 'payout')
  const original = useAlreadyPaid(props.siteId, 'payment')
  const { submit, pending, error } = useOldSubmit(props, paid)
  const earlier = paid.found[values.creditNoteNumber.trim()]
  // How the old invoice was paid is only known when ACP took that money.
  const paidAs = original.found[values.oldInvoiceNumber.trim()]?.tender
  const otherWay = paidAs !== undefined && paidAs !== values.tender
  const blocker =
    payoutBlocker(values, props.till, otherWay) ?? confirmBlocker(paid, earlier ? 1 : 0, { asked: false, confirmed: false })

  return (
    <CashDialog
      title={t('cashBook.actions.oldPayout')}
      hint={{ label: t('cashBook.old.hintLabel'), text: t('cashBook.old.payoutHint') }}
      submitLabel={t('cashBook.old.payOut')}
      reason={blocker ? t(`cashBook.blockers.${blocker}`) : null}
      pending={pending}
      error={error}
      onClose={props.onClose}
      onSubmit={() =>
        void submit({
          kind: 'old-payouts',
          body: {
            idempotencyKey,
            customerName: values.customer.trim(),
            creditNoteNumber: values.creditNoteNumber.trim(),
            creditNoteDate: values.creditNoteDate,
            oldInvoiceNumber: values.oldInvoiceNumber.trim(),
            amount: apiAmount(values.amount) ?? '',
            tender: values.tender,
            ...(values.reason.trim() ? { reason: values.reason.trim() } : {}),
            confirmAlreadyPaid: paid.confirmed,
          },
        })
      }
    >
      <TextField label={t('cashBook.old.customer')} maxLength={140} value={values.customer} onChange={(customer) => update({ customer })} />
      <TextField
        label={t('cashBook.old.creditNoteNumber')}
        maxLength={60}
        value={values.creditNoteNumber}
        onChange={(creditNoteNumber) => update({ creditNoteNumber })}
        onBlur={() => void paid.look(values.creditNoteNumber)}
      />
      <DateRow label={t('cashBook.old.creditNoteDate')} value={values.creditNoteDate} onChange={(creditNoteDate) => update({ creditNoteDate })} />
      <TextField
        label={t('cashBook.old.number')}
        maxLength={60}
        value={values.oldInvoiceNumber}
        onChange={(oldInvoiceNumber) => update({ oldInvoiceNumber })}
        onBlur={() => void original.look(values.oldInvoiceNumber)}
      />
      <AmountField label={t('cashBook.amount')} value={values.amount} onChange={(amount) => update({ amount })} />
      <TenderField value={values.tender} onChange={(tender) => update({ tender })} />
      {paidAs ? <p className="text-sm">{t('cashBook.old.paidAs', { tender: t(`cashBook.old.tenders.${paidAs}`) })}</p> : null}
      {otherWay ? (
        <TextField label={t('cashBook.old.otherWayReason')} value={values.reason} onChange={(reason) => update({ reason })} />
      ) : null}
      <AlreadyPaidNotice
        earlier={earlier ? [earlier] : []}
        required={paid.refused}
        confirmed={paid.confirmed}
        onConfirm={paid.setConfirmed}
      />
    </CashDialog>
  )
}
