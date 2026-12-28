import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { EstimateSentChangeAlert } from '@/components/workshop/EstimateSentChangeAlert'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Checkbox } from '@/components/ui/checkbox'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import type {
  RecordWorkshopEstimateDecisionBody,
  WorkshopEstimateVersionSummary,
} from '@/api/workshop-estimates'
import {
  advisorChannelOptions,
  recordDecisionErrorMessages,
  formatEstimateMoney,
  reactionOptionsFor,
  type AdvisorChannel,
  type CustomerReaction,
  type EstimateDecision,
  buildDecisionBody,
  counterState,
  isCounterChannel,
  decisionBlocker,
  formatGrossAmountInput,
  isSameGrossAmount,
  messageForErrorCode,
  normalizeGrossAmount,
} from '@/features/workshop/workshop-estimate-decision'
import { EstimateTaskPicker, useAdvisorTaskSelection } from '@/components/workshop/EstimateTaskPicker'
import { getErrorCode } from '@/lib/error-utils'
import { Textarea } from '@/components/ui/textarea'
import { GrossAmountField, SubmitWithReason } from './EstimateDialogFields'

export interface RecordEstimateDecisionDialogProps {
  version: WorkshopEstimateVersionSummary | null
  onSubmit: (body: RecordWorkshopEstimateDecisionBody) => Promise<void>
  onClose: () => void
}

/**
 * The advisor records what the customer answered by phone, in person or by email. The amount has to be the gross
 * total of the sent version, and the note is required. Nothing is sent to the customer from here.
 */
export function RecordEstimateDecisionDialog({ version, onSubmit, onClose }: RecordEstimateDecisionDialogProps) {
  return (
    <Dialog open={version !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-lg">
        {version && <DecisionForm key={version.id} version={version} onSubmit={onSubmit} onClose={onClose} />}
      </DialogContent>
    </Dialog>
  )
}

/** Runs the submit and keeps its busy flag and the refusal text, so the form itself stays small. */
function useRecordSubmit(onSubmit: (body: RecordWorkshopEstimateDecisionBody) => Promise<void>) {
  const { t } = useTranslation('workshop')
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const run = async (body: RecordWorkshopEstimateDecisionBody) => {
    setSubmitting(true)
    setError(null)
    try {
      await onSubmit(body)
    } catch (caught: unknown) {
      setError(
        messageForErrorCode(
          recordDecisionErrorMessages(),
          getErrorCode(caught),
          t('estimateDecision.record.submitFailed'),
        ),
      )
    } finally {
      setSubmitting(false)
    }
  }
  return { submitting, error, run }
}

function DecisionForm({
  version,
  onSubmit,
  onClose,
}: {
  version: WorkshopEstimateVersionSummary
  onSubmit: (body: RecordWorkshopEstimateDecisionBody) => Promise<void>
  onClose: () => void
}) {
  const { t } = useTranslation('workshop')
  const [decision, setDecision] = useState<EstimateDecision | ''>('')
  const [channel, setChannel] = useState<AdvisorChannel | ''>('')
  const [amount, setAmount] = useState(formatGrossAmountInput(version.total_gross))
  const selection = useAdvisorTaskSelection(version, (gross) => setAmount(formatGrossAmountInput(gross)))
  const [reaction, setReaction] = useState<CustomerReaction | ''>('')
  const [decidedAt, setDecidedAt] = useState('')
  const [note, setNote] = useState('')
  const [customerName, setCustomerName] = useState('')
  const [customerConfirmed, setCustomerConfirmed] = useState(false)
  const { submitting, error, run } = useRecordSubmit(onSubmit)

  const reactionOptions = decision === '' ? [] : reactionOptionsFor(decision)
  /** A reaction that does not fit the new decision is cleared, so the form never sends one. */
  const changeDecision = (next: EstimateDecision) => {
    setDecision(next)
    if (next === 'DECLINED') selection.reset()
    setReaction((current) => (reactionOptionsFor(next).some((option) => option.value === current) ? current : ''))
  }

  const normalizedAmount = normalizeGrossAmount(amount)
  const amountMatches = normalizedAmount !== null && isSameGrossAmount(normalizedAmount, selection.expectedGross)
  const counter = counterState({ channel, name: customerName, confirmed: customerConfirmed })
  const noteOptional = counter.noteOptional
  const blocker = decisionBlocker({ decision, channel, amountMatches, note, noteOptional, counterUsable: counter.usable, nothingSelected: selection.nothingSelected })
  const amountError = amountMatches
    ? null
    : t('estimateDecision.record.amountExpected', { total: formatEstimateMoney(selection.expectedGross) })

  const handleSubmit = () => {
    if (decision === '' || channel === '' || normalizedAmount === null || blocker !== null || submitting) return
    void run({
      ...buildDecisionBody({ decision, channel, amount: normalizedAmount, note, reaction, decidedAt, proof: counter.proof }),
      ...(selection.declinedKeys.length > 0 ? { declined_task_keys: selection.declinedKeys } : {}),
    })
  }

  const title = t('estimateDecision.record.title', {
    version: version.version,
    total: formatEstimateMoney(version.total_gross),
  })

  return (
    <form
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault()
        handleSubmit()
      }}
    >
      <DialogHeader>
        <DialogTitle>{title}</DialogTitle>
        <DialogDescription className="sr-only">{title}</DialogDescription>
      </DialogHeader>

      <EstimateSentChangeAlert version={version} />

      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="decision-kind" className={REQUIRED_LABEL_CLASS}>{t('estimateDecision.record.decision')}</Label>
          <Select value={decision} onValueChange={(value) => changeDecision(value as EstimateDecision)}>
            <SelectTrigger id="decision-kind" data-dialog-autofocus aria-required="true" aria-label={t('estimateDecision.record.decision')}>
              <SelectValue placeholder={t('estimateDecision.record.decisionPlaceholder')} />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="APPROVED">{t('estimateDecision.record.decisionApproved')}</SelectItem>
              <SelectItem value="DECLINED">{t('estimateDecision.record.decisionDeclined')}</SelectItem>
            </SelectContent>
          </Select>
        </div>

        <div className="space-y-2">
          <Label htmlFor="decision-channel">{t('estimateDecision.record.channel')}</Label>
          <Select value={channel} onValueChange={(value) => setChannel(value as AdvisorChannel)}>
            <SelectTrigger id="decision-channel" aria-label={t('estimateDecision.record.channel')}>
              <SelectValue placeholder={t('estimateDecision.record.channelPlaceholder')} />
            </SelectTrigger>
            <SelectContent>
              {advisorChannelOptions().map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>

        <GrossAmountField
          id="decision-amount"
          label={t('estimateDecision.record.amount')}
          value={amount}
          onChange={setAmount}
          error={amountError}
        />

        <div className="space-y-2">
          <Label htmlFor="decision-reaction">{t('estimateDecision.record.reaction')}</Label>
          <Select value={reaction} onValueChange={(value) => setReaction(value as CustomerReaction)}>
            <SelectTrigger id="decision-reaction" aria-label={t('estimateDecision.record.reaction')}>
              <SelectValue placeholder={t('estimateDecision.record.reactionPlaceholder')} />
            </SelectTrigger>
            <SelectContent>
              {reactionOptions.map((option) => (
                <SelectItem key={option.value} value={option.value}>
                  {option.label}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      <div className="space-y-2">
        <Label htmlFor="decision-at">{t('estimateDecision.record.decidedAt')}</Label>
        <Input
          id="decision-at"
          type="datetime-local"
          value={decidedAt}
          onChange={(event) => setDecidedAt(event.target.value)}
        />
      </div>

      {decision === 'APPROVED' && <EstimateTaskPicker selection={selection} />}

      <CounterConfirmation
        channel={channel}
        decision={decision}
        name={customerName}
        confirmed={customerConfirmed}
        onNameChange={setCustomerName}
        onConfirmedChange={setCustomerConfirmed}
      />

      <NoteField value={note} optional={noteOptional} onChange={setNote} />

      {error && (
        <Alert variant="destructive" role="alert">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      <DialogFooter>
        <Button type="button" variant="outline" onClick={onClose} disabled={submitting}>
          {t('estimateDecision.record.cancel')}
        </Button>
        <SubmitWithReason
          id="decision-blocked"
          label={t('estimateDecision.record.submit')}
          blocker={blocker}
          busy={submitting}
        />
      </DialogFooter>
    </form>
  )
}

/** The customer enters their name and confirms on the device at the counter; this replaces the required note. */
function CounterConfirmation({
  channel,
  decision,
  name,
  confirmed,
  onNameChange,
  onConfirmedChange,
}: {
  channel: AdvisorChannel | ''
  decision: EstimateDecision | ''
  name: string
  confirmed: boolean
  onNameChange: (value: string) => void
  onConfirmedChange: (value: boolean) => void
}) {
  const { t } = useTranslation('workshop')
  if (decision === '' || !isCounterChannel(channel)) return null
  return (
    <fieldset className="space-y-3 rounded-md border p-3" data-testid="decision-counter-proof">
      <legend className="px-1 text-sm font-medium">{t('estimateDecision.record.counterTitle')}</legend>
      <div className="space-y-2">
        <Label htmlFor="decision-customer-name">{t('estimateDecision.record.counterName')}</Label>
        <Input
          id="decision-customer-name"
          className="h-11"
          autoComplete="off"
          value={name}
          onChange={(event) => onNameChange(event.target.value)}
          placeholder={t('estimateDecision.record.counterNamePlaceholder')}
        />
      </div>
      <label htmlFor="decision-customer-confirmed" className="flex min-h-11 items-center gap-3 text-sm">
        <Checkbox
          id="decision-customer-confirmed"
          className="h-6 w-6"
          checked={confirmed}
          onCheckedChange={(value) => onConfirmedChange(value === true)}
        />
        <span>{t(decision === 'APPROVED' ? 'estimateDecision.record.counterConfirmApproved' : 'estimateDecision.record.counterConfirmDeclined')}</span>
      </label>
    </fieldset>
  )
}

function NoteField({ value, optional, onChange }: { value: string; optional: boolean; onChange: (value: string) => void }) {
  const { t } = useTranslation('workshop')
  return (
    <div className="space-y-2">
      <Label htmlFor="decision-note">
        {optional ? t('estimateDecision.record.noteOptional') : t('estimateDecision.record.note')}
      </Label>
      <Textarea
        id="decision-note"
        className="flex min-h-[80px] w-full rounded-md border border-input bg-transparent px-3 py-2 text-base md:text-sm placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={t('estimateDecision.record.notePlaceholder')}
      />
    </div>
  )
}
