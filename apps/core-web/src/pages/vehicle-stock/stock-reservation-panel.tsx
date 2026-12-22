import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { Customer } from '@/api/types'
import type {
  PatchVehicleStockInput,
  VehicleReservationEntry,
  VehicleReservationEvent,
  VehicleStockDetail,
} from '@/api/vehicle-stock'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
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
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { useActionAccess } from '@/features/actions/use-action-access'
import { createVehicleStockReservationActions } from '@/features/actions/vehicle-stock-actions'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { formatCurrency } from '@/lib/utils'
import {
  defaultReservationUntil,
  formatReservationDay,
  isReservationExpired,
  reservationDay,
  reservedByName,
  reservedCustomerName,
} from './stock-reservation'
import { toReservedCustomer } from './reserved-customer'

type Confirm = 'change' | 'release' | null

function depositText(deposit: VehicleStockDetail['reservation_deposit']): string {
  if (deposit == null || Number(deposit) === 0) return ''
  return String(Number(deposit)).replace('.', ',')
}

function ReservationDialog({
  open,
  onOpenChange,
  pending,
  onSubmit,
  initial,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  pending: boolean
  onSubmit: (patch: PatchVehicleStockInput) => Promise<boolean>
  /** The current reservation when re-reserving, so only what changes has to be edited. */
  initial: VehicleStockDetail | null
}) {
  const { t } = useTranslation('vehicleStock')
  const [customer, setCustomer] = useState<Customer | null>(() => (initial ? toReservedCustomer(initial) : null))
  const [until, setUntil] = useState(() => reservationDay(initial?.reserved_until) ?? defaultReservationUntil(new Date()))
  const [note, setNote] = useState(initial?.reservation_note ?? '')
  const [deposit, setDeposit] = useState(() => depositText(initial?.reservation_deposit))
  const depositValue = deposit.trim() === '' ? null : Number(deposit.replace(',', '.'))
  const depositInvalid = depositValue !== null && (!Number.isFinite(depositValue) || depositValue < 0)

  const submit = async () => {
    if (!customer) return
    const saved = await onSubmit({
      reserved_for_customer_id: customer.id,
      reserved_until: until || null,
      reservation_note: note.trim() || null,
      reservation_deposit: depositValue,
    })
    if (saved) onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('reservation.dialogTitle')}</DialogTitle>
          <DialogDescription className="sr-only">{t('reservation.dialogTitle')}</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div>
            <div id="reservation-customer-label" className="mb-1 text-xs text-muted-foreground">
              {t('reservation.customer')}
            </div>
            <CustomerSearch value={customer} onChange={setCustomer} labelledBy="reservation-customer-label" />
          </div>
          <div>
            <Label htmlFor="reservation-until" className="mb-1 text-xs text-muted-foreground">
              {t('reservation.until')}
            </Label>
            <DateField id="reservation-until" value={until} onChange={setUntil} aria-label={t('reservation.until')} />
          </div>
          <div>
            <Label htmlFor="reservation-note" className="mb-1 text-xs text-muted-foreground">
              {t('reservation.note')}
            </Label>
            <Input
              id="reservation-note"
              value={note}
              maxLength={500}
              className="h-11 md:h-9"
              onChange={(event) => setNote(event.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="reservation-deposit" className="mb-1 text-xs text-muted-foreground">
              {t('reservation.deposit')}
            </Label>
            <Input
              id="reservation-deposit"
              inputMode="decimal"
              value={deposit}
              aria-invalid={depositInvalid}
              className="h-11 md:h-9"
              onChange={(event) => setDeposit(event.target.value)}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" className="h-11 md:h-9" onClick={() => onOpenChange(false)}>
            {t('reservation.cancel')}
          </Button>
          <Button className="h-11 md:h-9" disabled={!customer || depositInvalid || pending} onClick={() => void submit()}>
            {t('reservation.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function ReservationConfirm({
  kind,
  onCancel,
  onConfirm,
}: {
  kind: Confirm
  onCancel: () => void
  onConfirm: () => void
}) {
  const { t } = useTranslation('vehicleStock')
  const copy = {
    change: {
      title: t('reservation.confirm.change.title'),
      description: t('reservation.confirm.change.question'),
      action: t('reservation.confirm.change.action'),
    },
    release: {
      title: t('reservation.confirm.release.title'),
      description: t('reservation.confirm.release.question'),
      action: t('reservation.confirm.release.action'),
    },
  }
  const current = kind ? copy[kind] : { title: '', description: '', action: '' }
  return (
    <AlertDialog open={kind !== null} onOpenChange={(open) => !open && onCancel()}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{current.title}</AlertDialogTitle>
          <AlertDialogDescription>{current.description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel className="h-11 md:h-9">{t('reservation.cancel')}</AlertDialogCancel>
          <AlertDialogAction className="h-11 md:h-9" onClick={onConfirm}>
            {current.action}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

function ReservationSummary({ vehicle }: { vehicle: VehicleStockDetail }) {
  const { t } = useTranslation('vehicleStock')
  const expired = isReservationExpired(vehicle, new Date())
  const by = reservedByName(vehicle.reserved_by)
  const until = formatReservationDay(vehicle.reserved_until)
  const name = reservedCustomerName(vehicle.reserved_for_customer)
  const deposit = vehicle.reservation_deposit
  return (
    <div className="space-y-1 text-sm" data-testid="stock-reservation-summary">
      <div className="flex flex-wrap items-center gap-2">
        <span className="font-medium">
          {until ? t('reservation.summaryUntil', { name, date: until }) : name}
          {by ? ` ${t('reservation.by', { name: by })}` : ''}
        </span>
        {expired ? <Badge variant="destructive">{t('reservation.expired')}</Badge> : null}
      </div>
      {vehicle.reservation_note ? <p className="text-muted-foreground">{vehicle.reservation_note}</p> : null}
      {deposit != null && Number(deposit) > 0 ? (
        <p className="text-muted-foreground">{t('reservation.depositLine', { amount: formatCurrency(deposit) })}</p>
      ) : null}
    </div>
  )
}

function useEventLabels() {
  const { t } = useTranslation('vehicleStock')
  return (entry: VehicleReservationEntry): Record<VehicleReservationEvent, string> => {
    const names = { name: entry.customer_name ?? '', previous: entry.previous_customer_name ?? '' }
    return {
      RESERVED: t('reservation.events.RESERVED', names),
      RESERVATION_CHANGED: t('reservation.events.RESERVATION_CHANGED', names),
      RESERVATION_RELEASED: t('reservation.events.RESERVATION_RELEASED', names),
    }
  }
}

function useDepositSuffix() {
  const { t } = useTranslation('vehicleStock')
  return (deposit: VehicleReservationEntry['deposit']) =>
    Number(deposit) > 0 ? ` · ${t('reservation.depositLine', { amount: formatCurrency(Number(deposit)) })}` : ''
}

function ReservationHistory({ entries }: { entries: NonNullable<VehicleStockDetail['reservation_history']> }) {
  const { t } = useTranslation('vehicleStock')
  const eventLabels = useEventLabels()
  const depositSuffix = useDepositSuffix()
  if (entries.length === 0) return null
  return (
    <div>
      <div className="text-xs text-muted-foreground">{t('reservation.history')}</div>
      <ul className="space-y-0.5 text-xs" data-testid="stock-reservation-history">
        {entries.slice(0, 5).map((entry) => (
          <li key={entry.id}>
            {formatReservationDay(entry.occurred_at)} ·{' '}
            {entry.event ? eventLabels(entry)[entry.event] : ''}
            {entry.reserved_until ? ` ${t('reservation.untilShort', { date: formatReservationDay(entry.reserved_until) })}` : ''}
            {entry.actor_name ? ` ${t('reservation.by', { name: entry.actor_name })}` : ''}
            {depositSuffix(entry.deposit)}
          </li>
        ))}
      </ul>
    </div>
  )
}

/** Reservation of a stock vehicle: who, until when, note, deposit, who made it, and the journal of changes. */
export function StockReservation({
  vehicle,
  reserving,
  reserve,
}: {
  vehicle: VehicleStockDetail
  reserving: boolean
  reserve: (patch: PatchVehicleStockInput) => Promise<boolean>
}) {
  const { t } = useTranslation('vehicleStock')
  const [confirm, setConfirm] = useState<Confirm>(null)
  const [formKey, setFormKey] = useState(0)
  const [formOpen, setFormOpen] = useState(false)
  const reserved = toReservedCustomer(vehicle) !== null
  const openForm = useCallback(() => {
    setFormKey((key) => key + 1)
    setFormOpen(true)
  }, [])
  const access = useActionAccess()
  const actions = useMemo(() => createVehicleStockReservationActions(t), [t])
  const runContext = useMemo(
    () => ({
      reserve: openForm,
      change: () => setConfirm('change'),
      release: () => setConfirm('release'),
    }),
    [openForm],
  )
  // Cmd+K offers the same actions the buttons show: reserve while free, re-reserve and release while reserved.
  const paletteActions = useMemo(
    () => (reserved ? [actions.change, actions.release] : [actions.reserve]),
    [actions, reserved],
  )
  usePublishCurrentRecordActions('vehicle_stock', vehicle, paletteActions, runContext, access, t('stockDetail.reservedFor'))
  const buttonProps = {
    record: vehicle,
    access,
    variant: 'outline' as const,
    showIcon: false,
    whenUnavailable: 'disable' as const,
    disabled: reserving,
    className: 'h-11 md:h-8',
    runContext,
  }

  const confirmed = () => {
    const kind = confirm
    setConfirm(null)
    if (kind === 'change') openForm()
    if (kind === 'release') void reserve({ reserved_for_customer_id: null })
  }

  return (
    <div className="space-y-2">
      <div className="text-xs text-muted-foreground">{t('stockDetail.reservedFor')}</div>
      {reserved ? <ReservationSummary vehicle={vehicle} /> : <p className="text-sm text-muted-foreground">{t('reservation.none')}</p>}
      <div className="flex flex-wrap gap-2">
        {reserved ? (
          <>
            <RegistryActionButton {...buttonProps} action={actions.change} />
            <RegistryActionButton {...buttonProps} action={actions.release} />
          </>
        ) : (
          <RegistryActionButton {...buttonProps} action={actions.reserve} />
        )}
      </div>
      <ReservationHistory entries={vehicle.reservation_history ?? []} />
      <ReservationConfirm kind={confirm} onCancel={() => setConfirm(null)} onConfirm={confirmed} />
      <ReservationDialog
        key={formKey}
        open={formOpen}
        onOpenChange={setFormOpen}
        pending={reserving}
        onSubmit={reserve}
        initial={reserved ? vehicle : null}
      />
    </div>
  )
}

