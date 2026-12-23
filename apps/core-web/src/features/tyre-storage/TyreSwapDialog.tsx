import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { LazyNamespaceContentGate } from '@/features/i18n/LazyNamespaceContentGate'
import { useKeyboardInset } from '@/hooks/useKeyboardInset'
import type { TyreSet } from '@/api/tyre-storage'
import { NoRackHint } from './NoRackHint'
import { TyreOwnerConfirm } from './TyreOwnerConfirm'
import { TyreOwnerWarning } from './TyreOwnerWarning'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { parseOdometer } from './odometer-input'
import { seasonLabelKey } from './tyre-einlagern-model'
import { NEW_SET } from './tyre-swap-model'
import { useTyreSwap, type SwapOrder } from './use-tyre-swap'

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
  const { draft, patch, sets, checkedOut, pending } = swap
  const stored = sets.filter((set) => set.status === 'IN_STORAGE')
  const onVehicle = sets.filter((set) => set.status === 'ON_VEHICLE' && set.id !== draft.outgoingId)
  return (
    <>
      <SelectField id="tyre-swap-out" label={t('tyreStorage.swap.outgoing')} value={draft.outgoingId}
        onChange={(outgoingId) => patch({ outgoingId })} disabled={pending || checkedOut}>
        {(checkedOut ? sets : stored).map((set) => <SelectItem key={set.id} value={set.id}>{setLabel(set)}</SelectItem>)}
      </SelectField>
      <TyreOwnerConfirm notice={swap.outgoingOwner.notice} confirmed={swap.outgoingOwner.confirmed} onConfirmedChange={swap.outgoingOwner.setConfirmed} disabled={pending} />
      <SelectField id="tyre-swap-in" label={t('tyreStorage.swap.incoming')} value={draft.incomingId}
        onChange={(incomingId) => patch({ incomingId })} disabled={pending}>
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
            <Input id="tyre-swap-label" className="min-h-11" value={draft.label} disabled={pending}
              onChange={(event) => swap.editLabel(event.target.value)} />
          </div>
        </>
      ) : null}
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
      <div className="space-y-2">
        <Label htmlFor="tyre-swap-bin">{t('tyreStorage.swap.bin')}</Label>
        <Input id="tyre-swap-bin" className="min-h-11" value={draft.binLabel} disabled={pending}
          onChange={(event) => patch({ binLabel: event.target.value })} />
      </div>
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

function SwapDialog({ onOpenChange, order }: Omit<Props, 'open'>) {
  const { t } = useTranslation('inventory')
  useKeyboardInset(true)
  const swap = useTyreSwap(order, () => onOpenChange(false))
  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent fullScreenOnPhone
        className="max-h-[90dvh] sm:max-w-xl max-sm:pb-[calc(1rem+env(safe-area-inset-bottom,0px)+var(--kb-inset,0px))]">
        <form onSubmit={(event) => { event.preventDefault(); void swap.submit() }}>
          <DialogHeader><DialogTitle>{t('tyreStorage.swap.title')}</DialogTitle></DialogHeader>
          <div className="space-y-3">
            {swap.checkedOut ? <p role="alert" className="text-sm text-destructive">{t('tyreStorage.swap.partial')}</p> : null}
            <SetSection swap={swap} />
            <StorageSection swap={swap} />
          </div>
          <DialogFooter>
            <div className="flex flex-col gap-1 sm:items-end">
              <Button type="submit" className="min-h-11" disabled={swap.pending || !swap.valid}
                aria-describedby={disabledReasonDescribedBy('tyre-swap-owner-reason', swap.outgoingOwner.reason)}>{t('tyreStorage.swap.submit')}</Button>
              <DisabledReason id="tyre-swap-owner-reason" reason={swap.outgoingOwner.reason} />
            </div>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

/** Räderwechsel: the stored set goes out and the removed set goes in, in one dialog, with one odometer. */
export function TyreSwapDialog({ open, ...rest }: Props) {
  if (!open) return null
  return (
    <LazyNamespaceContentGate namespaces={['inventory']}>
      <SwapDialog {...rest} />
    </LazyNamespaceContentGate>
  )
}
