import { useEffect, useState } from 'react'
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
import { storedLayout } from '@/features/tyre-report/tyre-wheel-layout'
import { useKeyboardInset } from '@/hooks/useKeyboardInset'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { isStorageStepValid, type EinlagernDraft } from './tyre-einlagern-model'
import { EinlagernSections } from './tyre-einlagern-sections'
import type { BinOccupancyGate } from './use-bin-occupancy-gate'
import { useDiscardGuard, useEinlagernData, useEinlagernGuards, useFocusFirstInvalid } from './use-einlagern-dialog-state'
import { useEinlagernDraft, useEinlagernSave, type EinlagernOrder } from './use-einlagern-flow'
import { useEinlagernMeasurementSync } from './use-einlagern-measurement-sync'
import { useEinlagernPhotos } from './use-einlagern-photos'

type Props = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Preset from the list filter, a customer card or a vehicle page. */
  customerId?: string | null
  vehicleId?: string | null
  /** The open work order the dialog was opened from (AUT-4183). */
  order?: EinlagernOrder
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

/** Why saving is disabled; a pending or unconfirmed bin check names itself instead of the generic storage hint. */
function useBlockedReason(invalidStep: string | null | undefined, draft: EinlagernDraft, bin: BinOccupancyGate) {
  const { t } = useTranslation(['inventory', 'common'])
  if (!invalidStep) return null
  if (invalidStep === 'storage' && bin.blocked && isStorageStepValid(draft)) {
    return t(bin.pending ? 'inventory:tyreStorage.einlagern.reason.binPending' : 'inventory:tyreStorage.einlagern.reason.binOccupied')
  }
  return t(invalidStep === 'set' ? 'inventory:tyreStorage.einlagern.reason.set' : 'inventory:tyreStorage.einlagern.reason.storage')
}

function EinlagernTitle({ isExisting }: { isExisting: boolean }) {
  const { t } = useTranslation(['inventory', 'common'])
  return <>{isExisting ? t('inventory:tyreStorage.einlagern.titleExisting') : t('inventory:tyreStorage.einlagern.title')}</>
}

function EinlagernDialog({ onOpenChange, existing, onReuse, ...preset }: Omit<Props, 'open'> & { onReuse: (set: TyreSet) => void }) {
  const { t } = useTranslation(['inventory', 'common'])
  /** What the page that opened the dialog already knows. */
  const { customerId, vehicleId, order } = preset
  useKeyboardInset(true)
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])

  const { draft, update, hydrate, touched } = useEinlagernDraft(existing, vehicleId, order)
  const { vehicles, storageLocations, prefill, sameSeasonSets } = useEinlagernData({ existing, customerId, draft, hydrate, order })
  const { bin, steps, step, setStep, showErrors, focusTick, goToStep, guardSubmit, invalidStep } = useEinlagernGuards(existing, draft, sameSeasonSets)
  const blockedReason = useBlockedReason(invalidStep, draft, bin)
  const discard = useDiscardGuard(touched, () => onOpenChange(false))

  const { save, confirmDialog } = useEinlagernSave({ existing, draft, onClose: () => onOpenChange(false), onFail: () => setStep('measurement'), binConfirmation: bin.confirmation })
  const photos = useEinlagernPhotos()
  const measurement = useTyreMeasurementForm({
    onPhoto: photos.onPhoto,
    mediaUrls: photos.mediaUrls,
    onSave: save,
    initial: prefill,
    wheelLayout: storedLayout(existing?.tyreCount, existing?.latestMeasurement),
    season: draft.season || undefined,
    seasonRecord: existing?.latestMeasurement,
    seasonAskedElsewhere: true,
    collapseDetails: Boolean(prefill),
    hideDiscard: true,
    submitLabel: t('inventory:tyreStorage.einlagern.submit'),
    submitBlockedReason: blockedReason,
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
                <EinlagernTitle isExisting={Boolean(existing)} />
              </DialogTitle>
            </DialogHeader>
            <EinlagernSections steps={steps} step={step} onStep={goToStep} existing={existing} presetCustomer={customerId} suggestOpenOrder={Boolean(vehicleId)}
              draft={draft} update={update} hydrate={hydrate} vehicles={vehicles} locations={storageLocations}
              showErrors={showErrors} touched={touched} bin={bin} measurement={measurement.body}
              sameSeasonSets={sameSeasonSets} onReuse={onReuse} />
            {measurement.footer}
          </form>
        </DialogContent>
      </Dialog>
      {confirmDialog}
      <DiscardDialog open={discard.discardOpen} onKeep={discard.keepEditing} onDiscard={() => onOpenChange(false)} />
    </>
  )
}

/** Satz → Messung → Lager in one dialog and one save (phone: three steps, from md: one page with an anchored stepper). */
export function TyreSetEinlagernFlow({ open, ...rest }: Props) {
  /** A set of the vehicle picked in step 1: the dialog restarts as Re-Einlagern on that set (data and history stay). */
  const [reuse, setReuse] = useState<TyreSet | null>(null)
  if (!open) {
    if (reuse) setReuse(null)
    return null
  }
  return (
    <LazyNamespaceContentGate namespaces={['workshop']}>
      <EinlagernDialog key={reuse?.id ?? 'new'} {...rest} existing={reuse ?? rest.existing} onReuse={setReuse} />
    </LazyNamespaceContentGate>
  )
}
