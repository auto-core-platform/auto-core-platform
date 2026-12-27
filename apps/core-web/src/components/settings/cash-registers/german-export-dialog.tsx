import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  useCreateGermanExport,
  useDownloadGermanExport,
  useGermanExports,
  type GermanExportFile,
} from '@/api/cash-register-exports'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDate } from '@/lib/format'
import { viennaToday } from '@/lib/remaining-days'

import { defaultExportFrom, providerDataFrom } from './provider-retention'

/** '2027-01' as '01.2027'. */
const monthLabel = (month: string) => month.split('-').reverse().join('.')

function usePeriodLabel() {
  const { t } = useTranslation('settings')
  return (file: GermanExportFile) => {
    if (file.month === 'FINAL') return t('cashRegisters.taxExport.final')
    if (file.month) return t('cashRegisters.taxExport.month', { month: monthLabel(file.month) })
    return `${formatDate(file.from!)} – ${formatDate(file.to!)}`
  }
}

function FileRow({ siteId, file }: { siteId: string; file: GermanExportFile }) {
  const { t } = useTranslation('settings')
  const download = useDownloadGermanExport(siteId)
  const label = usePeriodLabel()
  const name = `${t(`cashRegisters.taxExport.kind.${file.kind}`)} · ${label(file)}`
  const run = () =>
    download.mutate(file.id, {
      onError: (error) => toast.error(getErrorMessage(error, t('cashRegisters.taxExport.downloadFailed'))),
    })
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 rounded-lg border p-3">
      <div className="min-w-0">
        <p className="break-words font-medium">{name}</p>
        {file.failure ? (
          <p className="text-destructive">{t(`cashRegisters.taxExport.failure.${file.failure}`)}</p>
        ) : null}
        {!file.failure && file.state === 'REQUESTED' ? (
          <p className="text-muted-foreground">{t('cashRegisters.taxExport.preparing')}</p>
        ) : null}
      </div>
      {file.state === 'READY' ? (
        <Button
          type="button"
          variant="outline"
          className="min-h-11"
          disabled={download.isPending}
          aria-label={`${t('cashRegisters.taxExport.download')}: ${name}`}
          onClick={run}
        >
          {t('cashRegisters.taxExport.download')}
        </Button>
      ) : null}
    </li>
  )
}

function periodProblem(from: string, to: string, oldest: string): 'missing' | 'order' | 'tooOld' | null {
  if (!from || !to) return 'missing'
  if (from > to) return 'order'
  return from < oldest ? 'tooOld' : null
}

function PeriodForm({ siteId }: { siteId: string }) {
  const { t } = useTranslation('settings')
  const today = viennaToday()
  const [from, setFrom] = React.useState(() => defaultExportFrom(today))
  const [to, setTo] = React.useState(today)
  const create = useCreateGermanExport(siteId)
  const id = React.useId()
  const oldest = providerDataFrom(today)
  const problem = periodProblem(from, to, oldest)
  const reason = () => {
    if (!problem) return null
    return problem === 'tooOld'
      ? t('cashRegisters.taxExport.tooOld', { date: formatDate(oldest) })
      : t(`cashRegisters.export.${problem}`)
  }
  const run = () =>
    create.mutate(
      { from, to },
      { onError: (error) => toast.error(getErrorMessage(error, t('cashRegisters.taxExport.createFailed'))) },
    )
  const dates = [
    ['from', from, setFrom],
    ['to', to, setTo],
  ] as const
  return (
    <div className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {dates.map(([field, value, set]) => (
          <div key={field} className="grid gap-2">
            <Label htmlFor={`${id}-${field}`} className={REQUIRED_LABEL_CLASS}>{t(`cashRegisters.export.${field}`)}</Label>
            <DateField id={`${id}-${field}`} className="min-h-11" required value={value} onChange={set} />
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-1">
        <Button
          type="button"
          className="min-h-11"
          disabled={problem !== null || create.isPending}
          aria-describedby={problem ? `${id}-reason` : undefined}
          onClick={run}
        >
          {t('cashRegisters.taxExport.create')}
        </Button>
        <DisabledReason id={`${id}-reason`} reason={reason()} />
      </div>
    </div>
  )
}

function Files({ siteId, open }: { siteId: string; open: boolean }) {
  const { t } = useTranslation('settings')
  const { data, error, hasNextPage, isFetchingNextPage, fetchNextPage } = useGermanExports(siteId, open)
  if (!data) {
    return error ? (
      <p role="alert" className="text-destructive">{getErrorMessage(error, t('cashRegisters.taxExport.loadFailed'))}</p>
    ) : null
  }
  if (data.files.length === 0) return <p className="text-muted-foreground">{t('cashRegisters.taxExport.empty')}</p>
  return (
    <div className="space-y-2">
      <ul className="space-y-2">
        {data.files.map((file) => (
          <FileRow key={file.id} siteId={siteId} file={file} />
        ))}
      </ul>
      {hasNextPage ? (
        <Button
          type="button"
          variant="outline"
          className="min-h-11 w-full"
          data-action-exempt="ui-state"
          disabled={isFetchingNextPage}
          onClick={() => void fetchNextPage()}
        >
          {t('cashRegisters.taxExport.more')}
        </Button>
      ) : null}
    </div>
  )
}

/** DSFinV-K file and TSE export for an auditor, with the monthly archive (AUT-4495). */
export function GermanExportDialog({ siteId }: { siteId: string }) {
  const { t } = useTranslation('settings')
  const [open, setOpen] = React.useState(false)
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="max-sm:min-h-11">{t('cashRegisters.taxExport.open')}</Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined} className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center gap-1">
            <DialogTitle>{t('cashRegisters.taxExport.title')}</DialogTitle>
            <InfoHint label={t('cashRegisters.taxExport.hintLabel')}>{t('cashRegisters.taxExport.info')}</InfoHint>
          </div>
        </DialogHeader>
        <div className="space-y-4 text-sm">
          <PeriodForm siteId={siteId} />
          <Files siteId={siteId} open={open} />
        </div>
      </DialogContent>
    </Dialog>
  )
}
