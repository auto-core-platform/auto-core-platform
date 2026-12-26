import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useDownloadRegisterExport, type RegisterExportPart } from '@/api/cash-registers'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { InfoHint } from '@/components/ui/info-hint'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { getErrorMessage } from '@/lib/error-utils'
import { viennaToday } from '@/lib/remaining-days'

type Props = { siteId: string; registerId: string; registerName: string }

function periodProblem(from: string, to: string): 'missing' | 'order' | null {
  if (!from || !to) return 'missing'
  return from > to ? 'order' : null
}

function PeriodDownload({ siteId, registerId }: { siteId: string; registerId: string }) {
  const { t } = useTranslation('settings')
  const today = viennaToday()
  const [from, setFrom] = React.useState(`${today.slice(0, 4)}-01-01`)
  const [to, setTo] = React.useState(today)
  const download = useDownloadRegisterExport(siteId, registerId)
  const id = React.useId()
  const problem = periodProblem(from, to)
  const run = (part: RegisterExportPart) =>
    download.mutate(
      { from, to, part },
      { onError: (error) => toast.error(getErrorMessage(error, t('cashRegisters.export.failed'))) },
    )
  const dates = [
    ['from', from, setFrom],
    ['to', to, setTo],
  ] as const
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        {dates.map(([key, value, set]) => (
          <div key={key} className="grid gap-2">
            <Label htmlFor={`${id}-${key}`} className={REQUIRED_LABEL_CLASS}>{t(`cashRegisters.export.${key}`)}</Label>
            <DateField id={`${id}-${key}`} className="min-h-11" required value={value} onChange={set} />
          </div>
        ))}
      </div>
      <div className="flex flex-col gap-2">
        {(['log', 'receipts'] as const).map((part) => (
          <Button
            key={part}
            type="button"
            variant={part === 'log' ? 'default' : 'outline'}
            className="min-h-11"
            disabled={problem !== null || download.isPending}
            aria-describedby={problem ? `${id}-reason` : undefined}
            onClick={() => run(part)}
          >
            {t(`cashRegisters.export.${part}`)}
          </Button>
        ))}
        <DisabledReason id={`${id}-reason`} reason={problem ? t(`cashRegisters.export.${problem}`) : null} />
      </div>
    </div>
  )
}

/** Data log and receipt contents of a period, for an auditor (AUT-4500). */
export function RegisterExportDialog({ siteId, registerId, registerName }: Props) {
  const { t } = useTranslation('settings')
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button type="button" variant="outline" className="max-sm:min-h-11">{t('cashRegisters.export.open')}</Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined} className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <div className="flex items-center gap-1">
            <DialogTitle>{t('cashRegisters.export.title', { name: registerName })}</DialogTitle>
            <InfoHint label={t('cashRegisters.export.hintLabel')}>{t('cashRegisters.export.info')}</InfoHint>
          </div>
        </DialogHeader>
        <PeriodDownload siteId={siteId} registerId={registerId} />
      </DialogContent>
    </Dialog>
  )
}
