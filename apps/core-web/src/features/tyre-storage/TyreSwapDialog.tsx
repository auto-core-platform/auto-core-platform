import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { LazyNamespaceContentGate } from '@/features/i18n/LazyNamespaceContentGate'
import { useKeyboardInset } from '@/hooks/useKeyboardInset'
import type { TyreSet } from '@/api/tyre-storage'
import { formatDate } from '@/lib/format'
import { NoRackHint } from './NoRackHint'
import { TyreOwnerConfirm } from './TyreOwnerConfirm'
import { TyreOwnerWarning } from './TyreOwnerWarning'
import { StorageFeeOption } from './StorageFeeOption'
import { TyreBinField } from './TyreBinField'
import { TyreOutboundWarningNotice } from './TyreOutboundWarningNotice'
import { parseOdometer } from './odometer-input'
import { RimTypeChoice } from './RimTypeChoice'
import { seasonLabelKey } from './tyre-einlagern-model'
import { NEW_SET } from './tyre-swap-model'
import { useTyreSwap, type SwapOrder } from './use-tyre-swap'
import { useTyreSwapMeasurement } from './use-tyre-swap-measurement'

type Props = { open: boolean; onOpenChange: (open: boolean) => void; order: SwapOrder }
type SwapState = ReturnType<typeof useTyreSwap>
const SEASONS = ['WINTER', 'SUMMER', 'ALL_SEASON'] as const

function setLabel(set: TyreSet) {
  return set.locationCode ? `${set.label} · ${set.locationCode}${set.binLabel ? ` · ${set.binLabel}` : ''}` : set.label
}

function SelectField({ id, label, value, onChange, disabled, placeholder, children }: {
  id: string; label: string; value: string; onChange: (value: string) => void; disabled?: boolean; placeholder?: string
  children: ReactNode
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} onValueChange={onChange} disabled={disabled}>
        <SelectTrigger id={id} className="min-h-11"><SelectValue placeholder={placeholder} /></SelectTrigger>
        <SelectContent>{children}</SelectContent>
      </Select>
    </div>
  )
}

function SetSection({ swap }: { swap: SwapState }) {
  const { t } = useTranslation('inventory')
  const { draft, patch, sets, pending } = swap
  // A chosen set stays listed when a reload shows that an unconfirmed swap was booked after all.
  const stored = sets.filter((set) => set.status === 'IN_STORAGE' || set.id === draft.outgoingId)
  const onVehicle = sets.filter((set) => set.id !== draft.outgoingId && (set.status === 'ON_VEHICLE' || set.id === draft.incomingId))
  return (
    <>
      <SelectField id="tyre-swap-out" label={t('tyreStorage.swap.outgoing')} value={draft.outgoingId}
        onChange={(outgoingId) => patch({ outgoingId })} disabled={pending}>
        {stored.map((set) => <SelectItem key={set.id} value={set.id}>{setLabel(set)}</SelectItem>)}
      </SelectField>
      <TyreOwnerConfirm notice={swap.outgoingOwner.notice} confirmed={swap.outgoingOwner.confirmed} onConfirmedChange={swap.outgoingOwner.setConfirmed} disabled={pending} />
      <SelectField id="tyre-swap-in" label={t('tyreStorage.swap.incoming')} value={draft.incomingId}
        onChange={(incomingId) => patch({ incomingId, rimType: '' })} disabled={pending}>
        <SelectItem value={NEW_SET}>{t('tyreStorage.swap.newSet')}</SelectItem>
        {onVehicle.map((set) => <SelectItem key={set.id} value={set.id}>{set.label}</SelectItem>)}
      </SelectField>
      <TyreOwnerWarning notice={swap.incomingOwner} />
      {draft.incomingId === NEW_SET ? (
        <>
          <SelectField id="tyre-swap-season" label={t('tyreStorage.swap.season')} value={draft.season}
            onChange={(season) => patch({ season: season as typeof draft.season })} disabled={pending}>
            {SEASONS.map((season) => <SelectItem key={season} value={season}>{t(seasonLabelKey(season))}</SelectItem>)}
          </SelectField>
          <div className="space-y-2">
            <Label htmlFor="tyre-swap-label">{t('tyreStorage.swap.label')}</Label>
            <Input id="tyre-swap-label" className="min-h-11" maxLength={120} value={draft.label} disabled={pending}
              onChange={(event) => swap.editLabel(event.target.value)} />
          </div>
        </>
      ) : null}
      <RimTypeChoice id="tyre-swap-rim" disabled={pending}
        value={draft.rimType || sets.find((set) => set.id === draft.incomingId)?.rimType}
        onChange={(rimType) => patch({ rimType })} />
    </>
  )
}

function StorageSection({ swap }: { swap: SwapState }) {
  const { t } = useTranslation('inventory')
  const { draft, patch, racks, pending } = swap
  const odometerInvalid = !parseOdometer(draft.odometer).valid
  return (
    <>
      <SelectField id="tyre-swap-rack" label={t('tyreStorage.actionDialog.location')} value={draft.locationId}
        onChange={(locationId) => patch({ locationId })} disabled={pending} placeholder={t('tyreStorage.actionDialog.selectRack')}>
        {racks.map((rack) => <SelectItem key={rack.id} value={rack.id}>{rack.name && rack.name !== rack.code ? `${rack.name} · ${rack.code}` : rack.code}</SelectItem>)}
      </SelectField>
      <NoRackHint show={racks.length === 0} otherRacksOnly={false} />
      <TyreBinField id="tyre-swap-bin" label={t('tyreStorage.swap.bin')} value={draft.binLabel} gate={swap.bin}
        disabled={pending} onChange={(binLabel) => patch({ binLabel })} />
      {swap.feeCents !== null && (
        <StorageFeeOption id="tyre-swap-fee" orderId={swap.orderId} cents={swap.feeCents} checked={draft.billStorageFee} disabled={pending}
          onChange={(billStorageFee) => patch({ billStorageFee })} />
      )}
      <div className="space-y-2">
        <Label htmlFor="tyre-swap-odometer">{t('tyreStorage.actionDialog.odometer')}</Label>
        <Input id="tyre-swap-odometer" className="min-h-11" inputMode="numeric" value={draft.odometer} disabled={pending}
          aria-invalid={odometerInvalid} aria-describedby={odometerInvalid ? 'tyre-swap-odometer-error' : undefined}
          onChange={(event) => patch({ odometer: event.target.value })} />
        {odometerInvalid ? <p id="tyre-swap-odometer-error" role="alert" className="text-sm text-destructive">{t('tyreStorage.actionDialog.odometerInvalid')}</p> : null}
      </div>
    </>
  )
}

function MeasureToggle({ checked, disabled, lastMeasuredAt, onChange }: {
  checked: boolean; disabled: boolean; lastMeasuredAt: string | undefined; onChange: (checked: boolean) => void
}) {
  const { t } = useTranslation('inventory')
  return (
    <div className="space-y-1">
      <Label htmlFor="tyre-swap-measure" className="flex min-h-11 items-center gap-2">
        <Checkbox id="tyre-swap-measure" checked={checked} disabled={disabled} onCheckedChange={(next) => onChange(next === true)} />
        {t('tyreStorage.swap.measure')}
      </Label>
      {!checked && (
        <p className="text-sm text-muted-foreground" data-testid="tyre-swap-unmeasured">
          {lastMeasuredAt
            ? t('tyreStorage.einlagern.lastMeasurement', { date: formatDate(lastMeasuredAt) })
            : t('tyreStorage.swap.unmeasured')}
        </p>
      )}
    </div>
  )
}

function SwapDialog({ onOpenChange, order }: Omit<Props, 'open'>) {
  const { t } = useTranslation('inventory')
  useKeyboardInset(true)
  const swap = useTyreSwap(order, () => onOpenChange(false))
  const reason = swap.blockedReason ? t(swap.blockedReason) : null
  const { measurement, measure, setMeasure, lastMeasuredAt } = useTyreSwapMeasurement({
    draft: swap.draft, sets: swap.sets, incoming: swap.incoming, pending: swap.pending,
    submitLabel: t('tyreStorage.swap.submit'), blockedReason: reason, onSave: swap.book,
  })
  const { onSubmit: onMeasuredSubmit, ...formProps } = measurement.formProps
  return (
    <Dialog open onOpenChange={onOpenChange}>
      {/* `relative` body: the hidden file, select and checkbox inputs stay in its scroll area, so focusing a field
          never scrolls the dialog itself and pushes title and close button out of view. */}
      <DialogContent fullScreenOnPhone
        className="max-h-[90dvh] sm:max-w-3xl [&_.dialog-body]:relative max-sm:pb-[calc(1rem+env(safe-area-inset-bottom,0px)+var(--kb-inset,0px))]">
        <form {...formProps}
          onSubmit={measure ? onMeasuredSubmit : (event) => { event.preventDefault(); void swap.submit() }}>
          <DialogHeader><DialogTitle>{t('tyreStorage.swap.title')}</DialogTitle></DialogHeader>
          <div className="space-y-4">
            <TyreOutboundWarningNotice warning={swap.warning} />
            {swap.unconfirmed ? <p role="alert" className="text-sm text-destructive">{t('tyreStorage.swap.unconfirmed')}</p> : null}
            <SetSection swap={swap} />
            <MeasureToggle checked={measure} disabled={swap.pending} lastMeasuredAt={lastMeasuredAt} onChange={setMeasure} />
            {measure ? measurement.body : null}
            <StorageSection swap={swap} />
          </div>
          {measure ? measurement.footer : (
            <DialogFooter>
              <div className="flex flex-col gap-1 sm:items-end">
                <Button type="submit" className="min-h-11" disabled={swap.pending || Boolean(reason)}
                  aria-describedby={disabledReasonDescribedBy('tyre-swap-reason', reason)}>
                  {t('tyreStorage.swap.submit')}
                </Button>
                <DisabledReason id="tyre-swap-reason" reason={reason} />
              </div>
            </DialogFooter>
          )}
        </form>
      </DialogContent>
      {swap.confirmDialog}
    </Dialog>
  )
}

/** Räderwechsel: the stored set goes out and the removed set goes in, in one dialog, with one odometer. */
export function TyreSwapDialog({ open, ...rest }: Props) {
  if (!open) return null
  return (
    <LazyNamespaceContentGate namespaces={['inventory', 'workshop']}>
      <SwapDialog {...rest} />
    </LazyNamespaceContentGate>
  )
}
