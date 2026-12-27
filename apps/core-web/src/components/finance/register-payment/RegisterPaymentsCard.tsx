import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import {
  printRegisterReceipt,
  useCorrectRegisterPayment,
  useRegisterPayments,
  type RegisterPayment,
} from '@/api/register-payments'
import { FinanceLocaleGate } from '@/components/finance/FinanceLocaleGate'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Textarea } from '@/components/ui/textarea'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createRegisterPaymentActions } from '@/features/actions/invoice-settlement-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatIsoDateTimeInZone } from '@/lib/format'
import { generateId } from '@/lib/id'
import { openDocumentInNewTab } from '@/lib/open-document'
import { REGISTER_DIALOG_CLASS } from './RegisterPaymentDialog'
import { RegisterReceiptStep } from './RegisterReceiptStep'

type Props = { siteId: string; invoiceId: string; timeZone?: string }

function CorrectDialog({
  siteId,
  invoiceId,
  entry,
  customerEmail,
  onClose,
}: {
  siteId: string
  invoiceId: string
  entry: RegisterPayment
  customerEmail: string | null
  onClose: () => void
}) {
  const { t } = useTranslation('finance')
  const ids = { reason: useId(), disabled: useId() }
  const [reason, setReason] = useState('')
  const [idempotencyKey] = useState(generateId)
  const correct = useCorrectRegisterPayment(siteId, invoiceId)
  const [correction, setCorrection] = useState<RegisterPayment | null>(null)
  const [finishable, setFinishable] = useState(false)
  const disabled = reason.trim() ? null : t('register.disabled.reason')
  const locked = correct.isPending || (correction !== null && !finishable)

  const submit = async () => {
    if (disabled || correct.isPending) return
    try {
      setCorrection(await correct.mutateAsync({ movementId: entry.id, idempotencyKey, reason: reason.trim() }))
    } catch (error) {
      toast.error(getErrorMessage(error, t('register.failed')))
    }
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
            {correction
              ? t('register.receipt.title', { number: correction.number })
              : t('register.correctTitle', { number: entry.number })}
          </DialogTitle>
        </DialogHeader>
        {correction ? (
          <RegisterReceiptStep
            siteId={siteId}
            payment={correction}
            customerEmail={customerEmail}
            onDone={onClose}
            onFinishable={() => setFinishable(true)}
          />
        ) : (
          <div className="space-y-3">
            <p className="text-sm text-muted-foreground">{t('register.correctHint')}</p>
            <div className="space-y-1">
              <Label htmlFor={ids.reason} className={REQUIRED_LABEL_CLASS}>{t('register.reason')}</Label>
              <Textarea
                id={ids.reason}
                aria-required
                maxLength={200}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
            <DialogFooter className="flex-col gap-1 sm:flex-col sm:space-x-0">
              <Button
                type="button"
                variant="destructive"
                className="min-h-11"
                disabled={Boolean(disabled) || correct.isPending}
                aria-describedby={disabledReasonDescribedBy(ids.disabled, disabled)}
                onClick={() => void submit()}
              >
                {t('register.confirmCorrect')}
              </Button>
              <DisabledReason id={ids.disabled} reason={disabled} />
            </DialogFooter>
          </div>
        )}
      </DialogContent>
    </Dialog>
  )
}

function statusNotes(entry: RegisterPayment) {
  return [
    entry.isCorrection ? ('register.list.correction' as const) : null,
    entry.corrected ? ('register.list.corrected' as const) : null,
    entry.state === 'UNSIGNED_TSE_FAILURE' ? ('register.list.unsigned' as const) : null,
    entry.state === 'UNSIGNED_REPLAY_PENDING' ? ('register.list.waiting' as const) : null,
    entry.state === 'PENDING' ? ('register.list.pending' as const) : null,
  ].filter((note) => note !== null)
}

/** Cmd+K: reprint of the latest receipt; correction only while the entry meant is unambiguous. */
function usePublishEntryActions(
  invoiceId: string,
  entries: RegisterPayment[],
  print: (entry: RegisterPayment) => void,
  correct: (entry: RegisterPayment) => void,
) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const latest = entries.find((entry) => entry.state !== 'PENDING')
  const open = entries.filter((entry) => entry.state !== 'PENDING' && !entry.isCorrection && !entry.corrected)
  const only = open.length === 1 ? open[0] : undefined
  const actions = createRegisterPaymentActions(t)
  const record = useMemo(() => ({ id: invoiceId }), [invoiceId])
  usePublishCurrentRecordActions(
    'invoice', record, latest ? [actions.printRegisterReceipt] : [], { run: () => latest && print(latest) }, access, '',
  )
  usePublishCurrentRecordActions(
    'invoice', record, only ? [actions.correctRegisterPayment] : [], { run: () => only && correct(only) }, access, '',
  )
}

function RegisterPaymentsList({ siteId, invoiceId, timeZone = 'Europe/Berlin' }: Props) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const list = useRegisterPayments(siteId, invoiceId)
  const [correcting, setCorrecting] = useState<RegisterPayment | null>(null)
  const actions = createRegisterPaymentActions(t)
  const entries = list.data?.data ?? []
  const [printing, setPrinting] = useState(false)

  const print = async (entry: RegisterPayment) => {
    setPrinting(true)
    try {
      await openDocumentInNewTab(() => printRegisterReceipt(siteId, entry.id, 'THERMAL'), `Beleg-${entry.number}.pdf`)
    } catch (error) {
      toast.error(getErrorMessage(error, t('register.receipt.printFailed')))
    } finally {
      setPrinting(false)
    }
  }
  usePublishEntryActions(invoiceId, entries, (entry) => void print(entry), setCorrecting)

  if (entries.length === 0 && !correcting) return null

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base font-semibold">{t('register.list.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        <ul className="divide-y">
          {entries.map((entry) => {
            const signed = entry.state !== 'PENDING'
            const record = { id: entry.id }
            return (
              <li key={entry.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <div>
                  <p>
                    {t('register.list.entry', {
                      number: entry.number,
                      date: formatIsoDateTimeInZone(Date.parse(entry.createdAt), timeZone),
                      register: entry.registerName,
                    })}
                  </p>
                  <p className="tabular-nums">
                    {[
                      Number(entry.cash) !== 0 ? `${t('register.cash')} ${formatCurrency(Number(entry.cash))}` : null,
                      Number(entry.card) !== 0 ? `${t('register.card')} ${formatCurrency(Number(entry.card))}` : null,
                      ...statusNotes(entry).map((note) => t(note)),
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </p>
                </div>
                {signed ? (
                  <div className="flex gap-2">
                    <RegistryActionButton
                      action={actions.printRegisterReceipt}
                      record={record}
                      runContext={{ run: () => void print(entry) }}
                      access={access}
                      size="sm"
                      className="min-h-11"
                      disabled={printing}
                    />
                    {!entry.isCorrection && !entry.corrected ? (
                      <RegistryActionButton
                        action={actions.correctRegisterPayment}
                        record={record}
                        runContext={{ run: () => setCorrecting(entry) }}
                        access={access}
                        size="sm"
                        className="min-h-11"
                      />
                    ) : null}
                  </div>
                ) : null}
              </li>
            )
          })}
        </ul>
      </CardContent>
      {correcting ? (
        <CorrectDialog
          siteId={siteId}
          invoiceId={invoiceId}
          entry={correcting}
          customerEmail={list.data?.customerEmail ?? null}
          onClose={() => setCorrecting(null)}
        />
      ) : null}
    </Card>
  )
}

/** The register entries of one invoice, with reprint and correction. */
export function RegisterPaymentsCard(props: Props) {
  return (
    <FinanceLocaleGate>
      <RegisterPaymentsList {...props} />
    </FinanceLocaleGate>
  )
}
