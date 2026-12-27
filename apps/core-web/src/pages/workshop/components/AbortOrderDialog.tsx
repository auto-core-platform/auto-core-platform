import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { buttonVariants } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { MoneyInput } from '@/components/ui/money-input'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Textarea } from '@/components/ui/textarea'
import { OnOrderParts } from '@/features/part-cancellations/OnOrderParts'
import type { useWorkshopOrderAbort } from '../hooks/useWorkshopOrderAbort'
import { hasUnchosenBin } from './staged-return-bins'
import { StagedPartsReturnSection } from './StagedPartsReturnSection'

type AbortState = ReturnType<typeof useWorkshopOrderAbort>

function ChargeChoice({ abort }: { abort: AbortState }) {
  const { t } = useTranslation('workshop')
  const rateId = useId()
  const minutes = abort.trackedMinutes
  const hasTime = Boolean(minutes)
  // "No time clocked" is only true of a loaded 0, not of a preview that is missing.
  const noTimeKey = minutes === 0 ? 'statusMenu.abort.noTime' : 'statusMenu.abort.timeUnknown'
  const hours = `${Math.floor((minutes ?? 0) / 60)}:${String((minutes ?? 0) % 60).padStart(2, '0')}`
  const options = [
    { value: 'NOTHING', label: t('statusMenu.abort.nothing'), disabled: false },
    { value: 'TIME', label: hasTime ? t('statusMenu.abort.time', { hours }) : t(noTimeKey), disabled: !hasTime },
  ] as const

  return (
    <fieldset className="space-y-1">
      <legend className={`text-sm font-medium ${REQUIRED_LABEL_CLASS}`}>{t('statusMenu.abort.charge')}</legend>
      {options.map((option) => (
        <label key={option.value} className="flex min-h-11 items-center gap-2 text-sm">
          <input
            type="radio"
            name="abort-charge"
            className="h-4 w-4"
            checked={abort.charge === option.value}
            disabled={option.disabled || abort.isSaving}
            onChange={() => abort.setCharge(option.value)}
          />
          {option.label}
        </label>
      ))}
      {abort.charge === 'TIME' ? (
        <div className="space-y-1">
          <Label htmlFor={rateId} className={REQUIRED_LABEL_CLASS}>{t('statusMenu.abort.rate')}</Label>
          <MoneyInput id={rateId} className="min-h-11" aria-required value={abort.rateText} onValueChange={abort.setRate} />
        </div>
      ) : null}
    </fieldset>
  )
}

/** Loading and load errors block: without the preview neither the time nor the staged parts are known. */
function blockedKey(abort: AbortState, missingBin: boolean) {
  if (abort.returnParts.isLoadingPreview) return 'statusMenu.dialog.loadingReason' as const
  if (abort.returnParts.previewError) return 'statusMenu.dialog.loadErrorReason' as const
  return abort.missingReasonKey ?? (missingBin ? 'statusMenu.dialog.missingBinReason' as const : null)
}

/** "Stop work": reason, what to bill and where staged parts go (AUT-3202). The server re-checks every rule. */
export function AbortOrderDialog({ abort }: { abort: AbortState }) {
  const { t } = useTranslation('workshop')
  const reasonId = useId()
  const blockedId = useId()
  const { returnParts } = abort
  const previewReady = returnParts.hasStagedParts && !returnParts.isLoadingPreview && !returnParts.previewError
  const missingBin = hasUnchosenBin(previewReady, returnParts.stagedParts, returnParts.selectedLocations)
  const key = blockedKey(abort, missingBin)
  const blocked = key ? t(key) : null

  return (
    <AlertDialog open={abort.open} onOpenChange={(next) => !next && abort.close()}>
      <AlertDialogContent className="max-h-[90dvh] w-[calc(100vw-2rem)] max-w-lg overflow-y-auto">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('statusMenu.abort.title')}</AlertDialogTitle>
          <AlertDialogDescription>{t('statusMenu.abort.body')}</AlertDialogDescription>
        </AlertDialogHeader>

        <div className="space-y-1">
          <Label htmlFor={reasonId} className={REQUIRED_LABEL_CLASS}>{t('statusMenu.abort.reason')}</Label>
          <Textarea
            id={reasonId}
            aria-required
            maxLength={500}
            value={abort.reason}
            disabled={abort.isSaving}
            onChange={(event) => abort.setReason(event.target.value)}
          />
        </div>

        <ChargeChoice abort={abort} />
        <StagedPartsReturnSection {...returnParts} isCancelling={abort.isSaving} />
        <OnOrderParts {...abort.onOrder} />

        <AlertDialogFooter className="flex-col items-stretch gap-2 sm:flex-row sm:items-start sm:justify-end">
          <AlertDialogCancel className="min-h-11" disabled={abort.isSaving}>
            {t('statusMenu.dialog.keep')}
          </AlertDialogCancel>
          <div className="flex flex-col items-stretch gap-1 sm:items-end">
            <AlertDialogAction
              className={`${buttonVariants({ variant: 'destructive' })} min-h-11`}
              disabled={abort.isSaving || Boolean(blocked)}
              aria-describedby={disabledReasonDescribedBy(blockedId, blocked)}
              onClick={(event) => {
                event.preventDefault()
                void abort.confirm()
              }}
            >
              {t('statusMenu.abort.confirm')}
            </AlertDialogAction>
            <DisabledReason id={blockedId} reason={blocked} />
          </div>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
