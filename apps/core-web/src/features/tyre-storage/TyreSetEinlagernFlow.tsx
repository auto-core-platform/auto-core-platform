import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import type { TyreSet } from '@/api/tyre-storage'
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
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { LazyNamespaceContentGate } from '@/features/i18n/LazyNamespaceContentGate'
import { useTyreMeasurementForm } from '@/features/tyre-report/TyreMeasurementForm'
import { useKeyboardInset } from '@/hooks/useKeyboardInset'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { useStorageFeeChoice } from './StorageFeeOption'
import { EinlagernSections } from './tyre-einlagern-sections'
import { useDiscardGuard, useEinlagernData, useEinlagernSteps, useFocusFirstInvalid } from './use-einlagern-dialog-state'
import { useEinlagernDraft, useEinlagernSave } from './use-einlagern-flow'
import { useEinlagernMeasurementSync } from './use-einlagern-measurement-sync'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Preset from the list filter, a customer card or a vehicle page. */
  customerId?: string | null
  vehicleId?: string | null
  /** A set that is already stored in the system (Einlagern / Re-Einlagern): step 1 is skipped. */
  existing?: TyreSet | null
}

function DiscardDialog({ open, onKeep, onDiscard }: { open: boolean; onKeep: () => void; onDiscard: () => void }) {
  const { t } = useTranslation('inventory')
  return (
    <AlertDialog open={open} onOpenChange={(next) => { if (!next) onKeep() }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{t('tyreStorage.einlagern.discard.title')}</AlertDialogTitle>
          <AlertDialogDescription>{t('tyreStorage.einlagern.discard.body')}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="min-h-11">{t('tyreStorage.einlagern.discard.keep')}</AlertDialogCancel>
          <AlertDialogAction className="min-h-11" onClick={onDiscard}>{t('tyreStorage.einlagern.discard.confirm')}</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function EinlagernDialog({ onOpenChange, customerId, vehicleId, existing }: Omit<Props, 'open'>) {
  const { t } = useTranslation(['inventory', 'common'])
  useKeyboardInset(true)
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])

  const { draft, update, hydrate, touched } = useEinlagernDraft(existing, vehicleId)
  const { vehicles, storageLocations, prefill } = useEinlagernData({ existing, customerId, draft, hydrate })
  const { steps, step, setStep, showErrors, focusTick, goToStep, guardSubmit } = useEinlagernSteps(existing, draft)
  const discard = useDiscardGuard(touched, () => onOpenChange(false))

  const { feeCents, billFee } = useStorageFeeChoice(true, draft.workshopOrderId, existing?.storageFeePeriod, draft.billStorageFee)
  const save = useEinlagernSave({ existing, draft, onClose: () => onOpenChange(false), onFail: () => setStep('measurement'), billFee })
  const measurement = useTyreMeasurementForm({
    onSave: save,
    initial: prefill,
    season: draft.season || undefined,
    seasonAskedElsewhere: true,
    collapseDetails: Boolean(prefill),
    hideDiscard: true,
    submitLabel: t('inventory:tyreStorage.einlagern.submit'),
    onStateChange: discard.onMeasurementState,
  })
  useEinlagernMeasurementSync(measurement.form, draft.season, prefill)
  const { onSubmit: submitMeasurement, ...formProps } = measurement.formProps
  useFocusFirstInvalid(formProps.ref, focusTick)

  return (
    <>
      <Dialog open onOpenChange={(next) => { if (!next) discard.requestClose() }}>
        {/* The form is the direct child so DialogContent pins the footer; --kb-inset lifts it above the iOS keyboard. */}
        <DialogContent fullScreenOnPhone
          className="max-h-[90dvh] sm:max-w-3xl max-sm:pb-[calc(1rem+env(safe-area-inset-bottom,0px)+var(--kb-inset,0px))]">
          <form {...formProps} onSubmit={(event) => guardSubmit(event, submitMeasurement)}>
            <DialogHeader>
              <DialogTitle>
                {existing ? t('inventory:tyreStorage.einlagern.titleExisting') : t('inventory:tyreStorage.einlagern.title')}
              </DialogTitle>
            </DialogHeader>
            <EinlagernSections steps={steps} step={step} onStep={goToStep} existing={existing} presetCustomer={customerId}
              draft={draft} update={update} hydrate={hydrate} vehicles={vehicles} locations={storageLocations}
              showErrors={showErrors} measurement={measurement.body} feeCents={feeCents} />
            {measurement.footer}
          </form>
        </DialogContent>
      </Dialog>
      <DiscardDialog open={discard.discardOpen} onKeep={discard.keepEditing} onDiscard={() => onOpenChange(false)} />
    </>
  )
}

/** Satz → Messung → Lager in one dialog and one save (phone: three steps, from md: one page with an anchored stepper). */
export function TyreSetEinlagernFlow({ open, ...rest }: Props) {
  if (!open) return null
  return (
    <LazyNamespaceContentGate namespaces={['workshop']}>
      <EinlagernDialog {...rest} />
    </LazyNamespaceContentGate>
  )
}
