import { useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { Access } from '@/access/access'
import {
  fetchClosingPdf,
  useCancelCount,
  useCancelOpenPayment,
  useCloseCashDay,
  useStartCount,
  type CashClosing,
  type CashReport,
} from '@/api/cash-closing'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createClosingActions } from '@/features/actions/cash-closing-actions'
import { getErrorCode, getErrorMessage } from '@/lib/error-utils'
import { generateId } from '@/lib/id'
import { openDocumentInNewTab } from '@/lib/open-document'
import { apiAmount } from './cash-book-form'
import { AmountField, CashDialog, TextField } from './cash-dialog'
import { closingBlocker, closingBody, difference, needsTerminal, type ClosingValues } from './closing-form'
import { money, Rows } from './closing-summary'
import { DenominationFields } from './denomination-fields'
import { denominationTotal } from './denominations'

type Props = { siteId: string; registerId: string; access: Access; onClose: () => void }

export const CLOSING_DIALOG_CLASS = 'max-h-[90dvh] overflow-y-auto max-sm:max-w-[calc(100vw-2rem)]'

/** The count locks the register; leaving without closing frees it again. */
function useCount(siteId: string, registerId: string) {
  const start = useStartCount(siteId, registerId)
  const cancel = useCancelCount(siteId, registerId)
  const closed = useRef(false)
  const { mutate } = start
  useEffect(() => mutate(), [mutate])
  // Kept while counting anew, so the fields stay on screen with what was typed into them.
  const [report, setReport] = useState<CashReport>()
  if (start.data && start.data !== report) setReport(start.data)
  return {
    report,
    loading: start.isPending,
    error: start.error,
    reload: () => mutate(),
    finish: () => {
      closed.current = true
    },
    leave: () => {
      if (!closed.current && report) cancel.mutate()
    },
  }
}

function OpenPayments({ siteId, report, access, onChanged }: { siteId: string; report: CashReport; access: Access; onChanged: () => void }) {
  const { t } = useTranslation('finance')
  const actions = useMemo(() => createClosingActions(t), [t])
  const cancel = useCancelOpenPayment(siteId)
  if (report.openPayments.length === 0) return null
  return (
    <section className="space-y-1 rounded-md border border-warning p-3" aria-label={t('closing.openPayments')}>
      <h3 className="text-sm font-medium">{t('closing.openPayments')}</h3>
      {report.openPayments.map((payment) => (
        <div key={payment.id} className="flex flex-wrap items-center justify-between gap-2 text-sm">
          <span>
            {[`#${payment.number}`, payment.userName, payment.waiting ? t('closing.waitingSignature') : null]
              .filter(Boolean)
              .join(' · ')}
          </span>
          {payment.own && !payment.waiting ? (
            <RegistryActionButton
              action={actions.cancelPayment}
              record={payment}
              runContext={{
                run: () =>
                  cancel.mutate(payment.id, {
                    onSuccess: onChanged,
                    onError: (error) => toast.error(getErrorMessage(error, t('cashBook.failed'))),
                  }),
              }}
              access={access}
              variant="outline"
              size="sm"
              className="min-h-11"
            />
          ) : null}
        </div>
      ))}
    </section>
  )
}

function CountedInput({ onChange }: { onChange: (counted: string | null) => void }) {
  const { t } = useTranslation('finance')
  const [byPiece, setByPiece] = useState(false)
  const [total, setTotal] = useState('')
  const [counts, setCounts] = useState<Record<number, string>>({})
  const toggle = () => {
    setByPiece(!byPiece)
    onChange(byPiece ? apiAmount(total, true) : denominationTotal(counts))
  }
  return (
    <div className="space-y-2">
      {byPiece ? (
        <DenominationFields
          counts={counts}
          onChange={(next) => {
            setCounts(next)
            onChange(denominationTotal(next))
          }}
        />
      ) : (
        <AmountField
          label={t('closing.counted')}
          value={total}
          onChange={(value) => {
            setTotal(value)
            onChange(apiAmount(value, true))
          }}
        />
      )}
      <Button type="button" variant="outline" className="min-h-11" onClick={toggle} data-action-exempt="ui-state">
        {t(byPiece ? 'closing.asTotal' : 'closing.byPiece')}
      </Button>
    </div>
  )
}

function Differences({ report, values, set }: { report: CashReport; values: ClosingValues; set: (patch: Partial<ClosingValues>) => void }) {
  const { t } = useTranslation('finance')
  const counted = values.counted === null ? 0 : difference(values.counted, report.expectedCash)
  const total = apiAmount(values.terminal, true)
  const terminal = total === null ? 0 : difference(total, report.terminalExpected)
  return (
    <>
      {counted !== 0 ? (
        <>
          <p className="text-sm font-medium text-warning">{t('closing.difference', { amount: money(String(counted)) })}</p>
          {!report.decidesAlone && Math.abs(counted) > report.differenceLimit ? (
            <p className="text-sm text-muted-foreground">{t('closing.secondPersonNeeded')}</p>
          ) : null}
          <TextField label={t('closing.note')} value={values.note} onChange={(note) => set({ note })} />
        </>
      ) : null}
      <AmountFieldWithHint report={report} value={values.terminal} onChange={(value) => set({ terminal: value })} />
      {terminal !== 0 ? (
        <>
          <p className="text-sm font-medium text-warning">
            {t('closing.terminalDifference', { amount: money(String(terminal)) })}
          </p>
          <TextField label={t('closing.terminalNote')} value={values.terminalNote} onChange={(note) => set({ terminalNote: note })} />
        </>
      ) : null}
    </>
  )
}

function AmountFieldWithHint({ report, value, onChange }: { report: CashReport; value: string; onChange: (value: string) => void }) {
  const { t } = useTranslation('finance')
  return (
    <div className="space-y-1">
      <AmountField
        label={t(needsTerminal(report) ? 'closing.terminal' : 'closing.terminalOptional')}
        value={value}
        onChange={onChange}
        required={needsTerminal(report)}
      />
      <p className="text-sm text-muted-foreground">{t('closing.cardPayments', { amount: money(report.terminalExpected) })}</p>
    </div>
  )
}

function Closed({ siteId, registerId, closing, access, onClose }: Props & { closing: CashClosing }) {
  const { t } = useTranslation('finance')
  const actions = useMemo(() => createClosingActions(t), [t])
  const print = async () => {
    try {
      await openDocumentInNewTab(() => fetchClosingPdf(siteId, registerId, closing.id), `Kassenabschluss-${closing.number}.pdf`)
    } catch (error) {
      toast.error(getErrorMessage(error, t('cashBook.failed')))
    }
  }
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className={CLOSING_DIALOG_CLASS} aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('closing.done', { number: closing.number })}</DialogTitle>
        </DialogHeader>
        <Rows
          rows={[
            [t('closing.expected'), money(closing.expectedCash)],
            [t('closing.counted'), money(closing.countedCash)],
            [t('closing.differenceLabel'), money(closing.difference)],
          ]}
        />
        {closing.secondPerson === 'OPEN' ? <p className="text-sm text-warning">{t('closing.secondPersonOpen')}</p> : null}
        <RegistryActionButton
          action={actions.printClosing}
          record={closing}
          runContext={{ run: () => void print() }}
          access={access}
          className="min-h-11"
        />
      </DialogContent>
    </Dialog>
  )
}

/** The typed values and their submission; a refused closing reads the till again. */
function useClosingForm(siteId: string, registerId: string, count: ReturnType<typeof useCount>) {
  const { t } = useTranslation('finance')
  const [idempotencyKey] = useState(generateId)
  const [values, setValues] = useState<ClosingValues>({ counted: null, note: '', terminal: '', terminalNote: '' })
  const [error, setError] = useState<string | null>(null)
  const [closing, setClosing] = useState<CashClosing | null>(null)
  // A changed till makes the count worthless: a new round starts with empty count fields.
  const [round, setRound] = useState(0)
  const close = useCloseCashDay(siteId, registerId)
  const set = (patch: Partial<ClosingValues>) => setValues((current) => ({ ...current, ...patch }))
  const recountWhenChanged = (failure: unknown) => {
    if (getErrorCode(failure) !== 'REGISTER_CLOSING_CHANGED') return
    set({ counted: null })
    setRound((current) => current + 1)
  }
  const submit = async () => {
    if (!count.report) return
    setError(null)
    try {
      const result = await close.mutateAsync(closingBody(count.report, values, idempotencyKey))
      count.finish()
      setClosing(result)
    } catch (failure) {
      setError(getErrorMessage(failure, t('cashBook.failed')))
      recountWhenChanged(failure)
      count.reload()
    }
  }
  const countError = count.error ? getErrorMessage(count.error, t('cashBook.failed')) : null
  return { values, set, round, closing, submit, pending: close.isPending, error: error ?? countError }
}

/** Why the day cannot be closed yet; the till is being read while there is no current report. */
function useBlockedReason(count: ReturnType<typeof useCount>, values: ClosingValues): string | null {
  const { t } = useTranslation('finance')
  if (!count.report || count.loading) return t('closing.loading')
  const blocker = closingBlocker(count.report, values)
  return blocker ? t(`closing.blockers.${blocker}`) : null
}

/** AUT-4491: count the till, explain a difference and close the day. */
export function ClosingDialog(props: Props) {
  const { siteId, registerId, access, onClose } = props
  const { t } = useTranslation('finance')
  const count = useCount(siteId, registerId)
  const form = useClosingForm(siteId, registerId, count)
  const reason = useBlockedReason(count, form.values)
  const { report } = count
  const leave = () => {
    count.leave()
    onClose()
  }

  if (form.closing) return <Closed {...props} closing={form.closing} />
  return (
    <CashDialog
      title={t('closing.title')}
      hint={{ label: t('closing.hintLabel'), text: t('closing.closeHint') }}
      submitLabel={t('closing.submit')}
      reason={reason}
      pending={form.pending}
      error={form.error}
      onSubmit={() => void form.submit()}
      onClose={leave}
    >
      {report ? (
        <>
          <Rows rows={[[t('closing.expected'), money(report.expectedCash)]]} />
          <OpenPayments siteId={siteId} report={report} access={access} onChanged={count.reload} />
          <CountedInput key={form.round} onChange={(counted) => form.set({ counted })} />
          <Differences report={report} values={form.values} set={form.set} />
        </>
      ) : null}
    </CashDialog>
  )
}
