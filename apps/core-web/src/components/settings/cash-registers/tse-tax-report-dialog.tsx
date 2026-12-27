import * as React from 'react'
import { useTranslation } from 'react-i18next'

import { useTseTaxReport, type TseTaxReport } from '@/api/cash-registers'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { InfoHint } from '@/components/ui/info-hint'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDate } from '@/lib/format'
import { viennaToday } from '@/lib/remaining-days'
import { openDeadline, reportDeadline } from './tax-report-deadline'

function Field({ label, value }: { label: string; value: string | null }) {
  return (
    <div className="grid grid-cols-[minmax(7rem,auto)_minmax(0,1fr)] gap-2">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="break-words">{value ?? '—'}</dd>
    </div>
  )
}

function Lifetime({ acquiredAt, endedAt }: { acquiredAt: string; endedAt: string | null }) {
  const { t } = useTranslation('settings')
  return (
    <>
      <Field label={t('cashRegisters.taxReport.acquired')} value={formatDate(acquiredAt)} />
      {endedAt ? <Field label={t('cashRegisters.taxReport.ended')} value={formatDate(endedAt)} /> : null}
      <Field label={t('cashRegisters.taxReport.reportBy')} value={formatDate(reportDeadline(endedAt ?? acquiredAt))} />
    </>
  )
}

function Report({ report }: { report: TseTaxReport }) {
  const { t } = useTranslation('settings')
  return (
    <div className="space-y-4 text-sm">
      <dl className="space-y-1">
        <Field label={t('cashRegisters.taxReport.company')} value={report.companyName} />
        <Field label={t('cashRegisters.taxReport.address')} value={report.companyAddress} />
        <Field label={t('cashRegisters.taxReport.taxNumber')} value={report.taxNumber} />
        <Field label={t('cashRegisters.taxReport.vatId')} value={report.vatId} />
        <Field label={t('cashRegisters.taxReport.site')} value={[report.siteName, report.siteAddress].filter(Boolean).join(', ')} />
      </dl>
      <section className="space-y-2">
        <h3 className="font-medium">{t('cashRegisters.taxReport.tse')}</h3>
        {report.units.length === 0 ? <p>{t('cashRegisters.taxReport.noTse')}</p> : null}
        {report.units.map((unit) => (
          <dl key={unit.acquiredAt} className="space-y-1 rounded-lg border p-3">
            <Field label={t('cashRegisters.taxReport.tseKind')} value={t('cashRegisters.taxReport.tseKindValue')} />
            <Field label={t('cashRegisters.taxReport.serial')} value={unit.serialNumber} />
            <Field label={t('cashRegisters.taxReport.certification')} value={unit.certificationId} />
            <Lifetime acquiredAt={unit.acquiredAt} endedAt={unit.endedAt} />
          </dl>
        ))}
      </section>
      <section className="space-y-2">
        <h3 className="font-medium">{t('cashRegisters.taxReport.registers', { count: report.registers.length })}</h3>
        <p className="text-muted-foreground">{t('cashRegisters.taxReport.registerKind')}</p>
        {report.registers.map((register) => (
          <dl key={register.serialNumber ?? register.name} className="space-y-1 rounded-lg border p-3">
            <dt className="font-medium">{register.name}</dt>
            <Field label={t('cashRegisters.taxReport.serial')} value={register.serialNumber} />
            <Lifetime acquiredAt={register.acquiredAt} endedAt={register.endedAt} />
          </dl>
        ))}
      </section>
    </div>
  )
}

/** Data for the notification to the tax office; the dealer files it (AUT-4687). */
export function TseTaxReportDialog({ siteId }: { siteId: string }) {
  const { t } = useTranslation('settings')
  const [open, setOpen] = React.useState(false)
  const { data, error } = useTseTaxReport(siteId, open)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="max-sm:min-h-11">{t('cashRegisters.taxReport.open')}</Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center gap-1">
            <DialogTitle>{t('cashRegisters.taxReport.title')}</DialogTitle>
            <InfoHint label={t('cashRegisters.taxReport.hintLabel')}>{t('cashRegisters.taxReport.info')}</InfoHint>
          </div>
          <DialogDescription className="sr-only">{t('cashRegisters.taxReport.info')}</DialogDescription>
        </DialogHeader>
        {data ? <Report report={data} /> : null}
        {error ? (
          <p role="alert" className="text-sm text-destructive">{getErrorMessage(error, t('cashRegisters.taxReport.loadFailed'))}</p>
        ) : null}
      </DialogContent>
    </Dialog>
  )
}

/** Reminds of the one-month period while it is running (AUT-4495). */
export function TaxReportReminder({ siteId }: { siteId: string }) {
  const { t } = useTranslation('settings')
  const { data } = useTseTaxReport(siteId, true)
  const deadline = data ? openDeadline(data, viennaToday()) : null
  if (!deadline) return null
  return <p role="status" className="text-sm font-medium">{t('cashRegisters.taxReport.reminder', { date: formatDate(deadline) })}</p>
}
