import { useRef, useState, type FormEvent, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  useResolveWorkshopExtraWork,
  useWorkshopExtraWorkIssued,
  type ResolveWorkshopExtraWorkBody,
  type WorkshopExtraWorkIssued,
} from '@/api/workshop-extra-work'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { TimeField } from '@/components/ui/time-field'
import type { ExtraWorkRequest } from '@/features/workshop/extra-work'
import { issuedBlockerKey, limitBody, type IssuedChoice } from '@/features/workshop/extra-work-issued'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/utils'
import { ExtraWorkIssuedParts } from './ExtraWorkIssuedParts'

const CHANNELS = ['PHONE', 'IN_PERSON', 'EMAIL'] as const
type Channel = (typeof CHANNELS)[number]
type Mode = ResolveWorkshopExtraWorkBody['mode']

interface Consent {
  name: string
  date: string
  time: string
  channel: Channel
  amount: string
}

/** A typed gross amount with a comma or point and up to two decimals, as two decimals; null when it is not one. */
function grossAmountOf(input: string): string | null {
  const candidate = input.trim().replace(',', '.')
  return /^\d{1,8}(\.\d{1,2})?$/.test(candidate) ? Number(candidate).toFixed(2) : null
}

function initialConsent(amount: string): Consent {
  const now = new Date()
  const pad = (value: number) => String(value).padStart(2, '0')
  return {
    name: '',
    date: `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`,
    time: `${pad(now.getHours())}:${pad(now.getMinutes())}`,
    channel: 'PHONE',
    amount,
  }
}

function consentComplete(consent: Consent): boolean {
  return consent.name.trim().length >= 2 && consent.date !== '' && consent.time !== '' && grossAmountOf(consent.amount) !== null
}

function resolutionBody(mode: Mode, consent: Consent, issued: WorkshopExtraWorkIssued | undefined, choice: IssuedChoice): ResolveWorkshopExtraWorkBody {
  if (mode === 'LIMIT_TO_APPROVED') return limitBody(issued, choice)
  return {
    mode,
    agreed_by_name: consent.name.trim(),
    agreed_at: new Date(`${consent.date}T${consent.time}`).toISOString(),
    channel: consent.channel,
    amount_gross: grossAmountOf(consent.amount) ?? consent.amount,
  }
}

function TextField({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="space-y-1">
      <Label htmlFor={id} className={REQUIRED_LABEL_CLASS}>{label}</Label>
      <Input id={id} className="min-h-11" aria-required="true" value={value} onChange={(event) => onChange(event.target.value)} />
    </div>
  )
}

/** Date and time of the consent; a half-typed text reports itself, so the old value is never sent unnoticed. */
function AgreedAtFields({ consent, onChange, onDateInvalid, onTimeInvalid }: ConsentProps) {
  const { t } = useTranslation('workshop')
  return (
    <>
      <div className="space-y-1">
        <Label htmlFor="extra-work-date" className={REQUIRED_LABEL_CLASS}>{t('extraWork.date')}</Label>
        <DateField id="extra-work-date" className="min-h-11" required maxDate={initialConsent('').date} value={consent.date} onChange={(date) => onChange({ date })} onInvalidChange={onDateInvalid} />
      </div>
      <div className="space-y-1">
        <Label htmlFor="extra-work-time" className={REQUIRED_LABEL_CLASS}>{t('extraWork.time')}</Label>
        <TimeField id="extra-work-time" className="min-h-11" required value={consent.time} onChange={(time) => onChange({ time })} onInvalidChange={onTimeInvalid} />
      </div>
    </>
  )
}

interface ConsentProps {
  consent: Consent
  onChange: (patch: Partial<Consent>) => void
  onDateInvalid: (invalid: boolean) => void
  onTimeInvalid: (invalid: boolean) => void
}

function ConsentFields(props: ConsentProps) {
  const { consent, onChange } = props
  const { t } = useTranslation('workshop')
  return (
    <div className="grid gap-3 sm:grid-cols-2" data-testid="extra-work-consent">
      <TextField id="extra-work-name" label={t('extraWork.name')} value={consent.name} onChange={(name) => onChange({ name })} />
      <div className="space-y-1">
        <Label htmlFor="extra-work-channel" className={REQUIRED_LABEL_CLASS}>{t('extraWork.channel')}</Label>
        <Select value={consent.channel} onValueChange={(channel) => onChange({ channel: channel as Channel })}>
          <SelectTrigger id="extra-work-channel" className="min-h-11" aria-required="true">
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {CHANNELS.map((channel) => (
              <SelectItem key={channel} value={channel} className="min-h-11">{t(`extraWork.channels.${channel}`)}</SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>
      <AgreedAtFields {...props} />
      <TextField id="extra-work-amount" label={t('extraWork.amount')} value={consent.amount} onChange={(amount) => onChange({ amount })} />
    </div>
  )
}

function ModeOption({ mode, selected, onSelect, inputRef }: { mode: Mode; selected: Mode; onSelect: (mode: Mode) => void; inputRef?: Ref<HTMLInputElement> }) {
  const { t } = useTranslation('workshop')
  return (
    <label className="flex min-h-11 cursor-pointer items-center gap-2 rounded-md border px-3 py-2">
      <input ref={inputRef} type="radio" name="extra-work-mode" className="h-4 w-4 shrink-0" checked={selected === mode} onChange={() => onSelect(mode)} />
      <span>{t(`extraWork.modes.${mode}`)}</span>
    </label>
  )
}

function Amounts({ conflict }: { conflict: ExtraWorkRequest['conflict'] }) {
  const { t } = useTranslation('workshop')
  return (
    <dl className="grid grid-cols-[1fr_auto] gap-x-3 text-sm" data-testid="extra-work-amounts">
      <dt>{t('extraWork.approved')}</dt>
      <dd className="tabular-nums">{formatCurrency(Number(conflict.approvedGross))}</dd>
      <dt>{t('extraWork.current')}</dt>
      <dd className="font-medium tabular-nums">{formatCurrency(Number(conflict.currentGross))}</dd>
    </dl>
  )
}

/** The issued parts of the order and the advisor's answer for them; `blocker` is why limiting cannot go ahead yet. */
function useIssuedParts(orderId: string) {
  const { t } = useTranslation('workshop')
  const query = useWorkshopExtraWorkIssued(orderId)
  const [choice, setChoice] = useState<IssuedChoice>({ bearer: 'INTERNAL', reason: '' })
  const key = issuedBlockerKey(query.data, query.isLoading, choice)
  return {
    issued: query.data,
    failed: query.isError,
    retry: () => void query.refetch(),
    choice,
    change: (patch: Partial<IssuedChoice>) => setChoice((current) => ({ ...current, ...patch })),
    blocker: key ? t(`extraWork.issued.${key}`) : null,
  }
}

/** AUT-3871: declined or unconfirmed extra work is never invoiced without one of these two answers. */
export default function ExtraWorkDialog({ orderId, conflict, resume, onClose }: ExtraWorkRequest & { onClose: () => void }) {
  const { t, i18n } = useTranslation('workshop')
  const resolve = useResolveWorkshopExtraWork()
  const [mode, setMode] = useState<Mode>('LIMIT_TO_APPROVED')
  const [consent, setConsent] = useState(() =>
    initialConsent(i18n.language.startsWith('de') ? conflict.currentGross.replace('.', ',') : conflict.currentGross),
  )
  const [dateInvalid, setDateInvalid] = useState(false)
  const [timeInvalid, setTimeInvalid] = useState(false)
  const preselected = useRef<HTMLInputElement>(null)
  const complete = consentComplete(consent) && !dateInvalid && !timeInvalid
  const parts = useIssuedParts(orderId)
  const consentMissing = complete ? null : t('extraWork.fieldsMissing')
  const missing = mode === 'CUSTOMER_AGREED' ? consentMissing : parts.blocker

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (missing || resolve.isPending) return
    try {
      await resolve.mutateAsync({ orderId, body: resolutionBody(mode, consent, parts.issued, parts.choice) })
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('extraWork.failed')))
      return
    }
    onClose()
    resume()
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-xl" aria-describedby={undefined}
        // The first focusable element is the info button, whose tooltip would cover the amounts.
        onOpenAutoFocus={(event) => {
          event.preventDefault()
          preselected.current?.focus()
        }}
      >
        <DialogHeader>
          <DialogTitle>{t('extraWork.title', { number: conflict.estimateNumber })}</DialogTitle>
        </DialogHeader>
        <form className="space-y-4" onSubmit={(event) => void submit(event)} noValidate>
          {conflict.declined ? <p className="text-sm font-medium text-warning">{t('extraWork.declined')}</p> : null}
          <Amounts conflict={conflict} />
          <fieldset className="space-y-2 text-sm">
            <legend className="mb-1 flex items-center gap-1 font-medium">
              {t('extraWork.question')}
              <InfoHint label={t('extraWork.hintLabel')}>{t('extraWork.info')}</InfoHint>
            </legend>
            <ModeOption mode="LIMIT_TO_APPROVED" selected={mode} onSelect={setMode} inputRef={preselected} />
            <ModeOption mode="CUSTOMER_AGREED" selected={mode} onSelect={setMode} />
          </fieldset>
          {mode === 'LIMIT_TO_APPROVED' ? (
            <ExtraWorkIssuedParts orderId={orderId} issued={parts.issued} failed={parts.failed} onRetry={parts.retry} choice={parts.choice} onChange={parts.change} onLeave={onClose} />
          ) : null}
          {mode === 'CUSTOMER_AGREED' ? (
            <ConsentFields
              consent={consent}
              onChange={(patch) => setConsent((current) => ({ ...current, ...patch }))}
              onDateInvalid={setDateInvalid}
              onTimeInvalid={setTimeInvalid}
            />
          ) : null}
          <DialogFooter className="gap-2">
            <Button type="button" variant="outline" className="min-h-11" data-action-exempt="ui-state" onClick={onClose}>
              {t('extraWork.cancel')}
            </Button>
            <Button
              type="submit"
              className="min-h-11"
              disabled={missing !== null || resolve.isPending}
              aria-describedby={disabledReasonDescribedBy('extra-work-reason', missing)}
            >
              {t('extraWork.confirm')}
            </Button>
          </DialogFooter>
          <DisabledReason id="extra-work-reason" reason={missing} className="text-right" />
        </form>
      </DialogContent>
    </Dialog>
  )
}
