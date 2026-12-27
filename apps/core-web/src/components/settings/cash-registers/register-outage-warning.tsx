import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useReportRegisterOutage, type CashRegisterRecord } from '@/api/cash-registers'
import { Button } from '@/components/ui/button'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateTime } from '@/lib/format'

type Outage = NonNullable<CashRegisterRecord['outage']>
type Props = { siteId: string; register: CashRegisterRecord; canManage: boolean }

/** What has to be reported: by hand once the provider did not answer, and the end after that. */
function reportStep(outage: Outage, byHand: boolean): 'provider' | 'start' | 'end' | null {
  if (outage.endedAt) return outage.reportedManually ? 'end' : null
  if (outage.reportedAt || !outage.reportDue) return null
  return byHand ? 'start' : 'provider'
}

type Step = NonNullable<ReturnType<typeof reportStep>>
type FormProps = Pick<Props, 'siteId' | 'register'> & { step: Step; onNotReachable: () => void }

/** One step of the report: through the provider with one click, or the time it was done by hand. */
function ReportForm({ siteId, register, step, onNotReachable }: FormProps) {
  const { t } = useTranslation('settings')
  const report = useReportRegisterOutage(siteId, register.id)
  const [time, setTime] = React.useState('')
  const id = React.useId()
  const byTime = step !== 'provider'
  const missing = byTime && !time

  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    report.mutate(byTime ? new Date(time).toISOString() : undefined, {
      onSuccess: ({ reported }) => {
        setTime('')
        if (reported) toast.success(t('cashRegisters.outage.saved'))
        else onNotReachable()
      },
      onError: (error) => toast.error(getErrorMessage(error, t('cashRegisters.outage.failed'))),
    })
  }

  return (
    <form onSubmit={submit} className="flex flex-col items-start gap-2 max-sm:items-stretch">
      {step === 'start' ? (
        <p className="text-sm">
          {t('cashRegisters.outage.byHand', {
            register: register.serialNumber ?? register.name,
            date: formatDateTime(register.outage!.startedAt),
          })}
        </p>
      ) : null}
      {byTime ? (
        <div className="grid gap-1">
          <Label htmlFor={id} className={REQUIRED_LABEL_CLASS}>{t('cashRegisters.outage.reportedAt')}</Label>
          <Input
            id={id}
            type="datetime-local"
            className="min-h-11"
            required
            aria-required
            value={time}
            onChange={(event) => setTime(event.target.value)}
          />
        </div>
      ) : null}
      <Button
        type="submit"
        className="max-sm:min-h-11"
        disabled={missing || report.isPending}
        aria-describedby={missing ? `${id}-reason` : undefined}
      >
        {t(byTime ? 'cashRegisters.outage.save' : 'cashRegisters.outage.report')}
      </Button>
      <DisabledReason id={`${id}-reason`} reason={missing ? t('cashRegisters.outage.timeMissing') : null} />
    </form>
  )
}

/** AUT-4499: the signing provider is down; after 24 hours it has to be reported before 48. */
export function RegisterOutageWarning({ siteId, register, canManage }: Props) {
  const { t } = useTranslation('settings')
  const outage = register.outage!
  const [byHand, setByHand] = React.useState(false)
  const step = canManage ? reportStep(outage, byHand) : null

  return (
    <div className="space-y-2">
      <p role="alert" className="text-sm font-medium text-destructive">
        {outage.endedAt
          ? t('cashRegisters.outage.reportEnd', { date: formatDateTime(outage.endedAt) })
          : t('cashRegisters.outage.since', { date: formatDateTime(outage.startedAt) })}
        {outage.reportDue ? ` ${t('cashRegisters.outage.due')}` : ''}
      </p>
      {step ? (
        <ReportForm siteId={siteId} register={register} step={step} onNotReachable={() => setByHand(true)} />
      ) : null}
    </div>
  )
}
