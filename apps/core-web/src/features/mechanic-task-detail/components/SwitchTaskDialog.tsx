import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { lockedWhile } from './locked-while'
import type { MechanicTaskDetail } from '@/api/mechanic'
import { formatTimeInZone } from '@/lib/format'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { SWITCH_REASONS } from '../constants'
import type { SwitchReason } from '../types'

type SwitchTaskDialogProps = {
  open: boolean
  selectedReason: SwitchReason | null
  runningTask: MechanicTaskDetail['runningTask']
  retrying: boolean
  pending: boolean
  onOpenChange: (open: boolean) => void
  onSelectReason: (reason: SwitchReason) => void
  onConfirm: () => void
}

export function SwitchTaskDialog({
  open,
  selectedReason,
  runningTask,
  retrying,
  pending,
  onOpenChange,
  onSelectReason,
  onConfirm,
}: SwitchTaskDialogProps) {
  const { t } = useTranslation('workshop')
  const description = runningTask
    ? t('mechanic.taskDetail.switch.descriptionRunning', {
        title: runningTask.taskTitle,
        orderNumber: runningTask.orderNumber,
        plate: runningTask.plate ? `, ${runningTask.plate}` : '',
        time: formatTimeInZone(runningTask.startedAt, DEFAULT_TIME_ZONE) ?? '—',
      })
    : t('mechanic.taskDetail.switch.description')
  const reasonRequired = selectedReason ? null : t('mechanic.taskDetail.switch.reasonRequired')
  const reasonLabel = (reason: SwitchReason) => t(`mechanic.taskDetail.switch.reasons.${reason}`)

  return (
    <AlertDialog open={open} onOpenChange={lockedWhile(pending, onOpenChange)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('mechanic.taskDetail.switch.title')}</AlertDialogTitle>
          <AlertDialogDescription id="switch-reason-question">{description}</AlertDialogDescription>
        </AlertDialogHeader>

        <div role="radiogroup" aria-labelledby="switch-reason-question" className="flex flex-col gap-2 py-2">
          {SWITCH_REASONS.map((value) => (
            <button
              key={value}
              type="button"
              role="radio"
              aria-checked={selectedReason === value}
              onClick={() => onSelectReason(value)}
              className={`flex min-h-[48px] items-center rounded-lg border px-4 py-3 text-sm font-medium text-left transition-colors ${
                selectedReason === value
                  ? 'border-foreground bg-foreground text-background'
                  : 'border-border bg-card hover:bg-muted/50'
              }`}
            >
              {reasonLabel(value)}
            </button>
          ))}
        </div>

        {retrying && (
          <p className="text-xs text-muted-foreground flex items-center gap-1">
            <Loader2 className="h-3 w-3 animate-spin" />
            {t('mechanic.taskDetail.switch.retrying')}
          </p>
        )}

        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11" disabled={pending}>{t('actions.cancel')}</AlertDialogCancel>
          <Button
            className="min-h-11"
            onClick={onConfirm}
            disabled={pending || !selectedReason}
            aria-describedby={disabledReasonDescribedBy('switch-reason-required', reasonRequired)}
          >
            {pending ? <Loader2 className="h-4 w-4 animate-spin mr-1" /> : null}
            {t('mechanic.taskDetail.switch.confirm')}
          </Button>
        </AlertDialogFooter>
        <DisabledReason id="switch-reason-required" reason={reasonRequired} className="text-right" />
      </AlertDialogContent>
    </AlertDialog>
  )
}
