import { useCallback, useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { TFunction } from 'i18next'

import type {
  PatchVehicleStockInput,
  VehicleReservationEntry,
  VehicleReservationEvent,
  VehicleStockDetail,
} from '@/api/vehicle-stock'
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
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { useActionAccess } from '@/features/actions/use-action-access'
import { createVehicleStockReservationActions } from '@/features/actions/vehicle-stock-actions'
import { Badge } from '@/components/ui/badge'
import { formatCurrency } from '@/lib/utils'
import { viennaToday } from '@/lib/remaining-days'
import {
  formatReservationDay,
  answerPatch,
  hasDeposit,
  missingAnswer,
  NO_DEPOSIT_ANSWER,
  isReservationExpired,
  reservedByName,
  reservedCustomerName,
  expectedReservation,
  seenReservation,
  type DepositAnswer,
  type ReservationConflict,
  type SeenReservation,
} from './stock-reservation'
import { DepositResolutionField } from './deposit-fields'
import { ReservationDialog } from './reservation-dialog'
import { toReservedCustomer } from './reserved-customer'

/** `seen` is the reservation the question was asked about. */
type Confirm = { kind: 'change' | 'release'; seen: SeenReservation } | null

function ReservationConfirm({
  confirm,
  onCancel,
  onConfirm,
}: {
  confirm: Confirm
  onCancel: () => void
  onConfirm: (answer: DepositAnswer) => void
}) {
  const { t } = useTranslation('vehicleStock')
  const [answer, setAnswer] = useState<DepositAnswer>(NO_DEPOSIT_ANSWER)
  const reasonId = useId()
  const kind = confirm?.kind ?? null
  // Lifting takes the money off the reservation; a change asks in the form, once the customer is known.
  const asksMoney = confirm !== null && confirm.kind === 'release' && hasDeposit(confirm.seen)
  const missing = asksMoney ? missingAnswer(answer) : null
  const reason = missing ? t(`reservation.blocked.${missing}`) : null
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
  const close = (run: () => void) => {
    setAnswer(NO_DEPOSIT_ANSWER)
    run()
  }
  return (
    <AlertDialog open={kind !== null} onOpenChange={(open) => !open && close(onCancel)}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{current.title}</AlertDialogTitle>
          <AlertDialogDescription>{current.description}</AlertDialogDescription>
        </AlertDialogHeader>
        {asksMoney ? (
          <DepositResolutionField amount={confirm.seen.deposit} value={answer} onChange={setAnswer} />
        ) : null}
        <AlertDialogFooter>
          <AlertDialogCancel className="h-11 md:h-9">{t('reservation.cancel')}</AlertDialogCancel>
          <div className="flex flex-col gap-1">
            <AlertDialogAction
              className="h-11 md:h-9"
              disabled={reason !== null}
              aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
              onClick={() => close(() => onConfirm(asksMoney ? answer : NO_DEPOSIT_ANSWER))}
            >
              {current.action}
            </AlertDialogAction>
            <DisabledReason id={reasonId} reason={reason} />
          </div>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}

/** "Anzahlung 500 € · Überweisung am 05.01.2026"; one taken before the type was recorded says so. */
function depositSummary(vehicle: VehicleStockDetail, t: TFunction<'vehicleStock'>): string | null {
  const amount = vehicle.reservation_deposit
  if (amount == null || Number(amount) <= 0) return null
  const line = t('reservation.depositLine', { amount: formatCurrency(amount) })
  const method = vehicle.reservation_deposit_method
  if (method === null) return `${line} · ${t('reservation.methodMissing')}`
  if (!method) return line
  const date = formatReservationDay(vehicle.reservation_deposit_received_on)
  return `${line} · ${t('reservation.receivedAs', { method: t(`reservation.methods.${method}`), date })}`
}

function ReservationSummary({ vehicle }: { vehicle: VehicleStockDetail }) {
  const { t } = useTranslation('vehicleStock')
  const expired = isReservationExpired(vehicle, new Date())
  const by = reservedByName(vehicle.reserved_by)
  const until = formatReservationDay(vehicle.reserved_until)
  const name = reservedCustomerName(vehicle.reserved_for_customer)
  const deposit = depositSummary(vehicle, t)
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
      {deposit ? <p className="text-muted-foreground">{deposit}</p> : null}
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

/** The deposit of a history step, plus the one it replaced. */
function depositAmounts(entry: VehicleReservationEntry, t: TFunction<'vehicleStock'>): string[] {
  const amount = Number(entry.deposit ?? 0)
  const previous = Number(entry.previous_deposit ?? 0)
  const parts: string[] = []
  if (amount > 0) parts.push(t('reservation.depositLine', { amount: formatCurrency(amount) }))
  if (previous > 0 && previous !== amount) {
    const before = formatCurrency(previous)
    parts.push(amount > 0 || entry.event === 'RESERVATION_CHANGED'
      ? t('reservation.previousDeposit', { amount: before })
      : t('reservation.depositLine', { amount: before }))
  }
  return parts
}

/** The amounts of a step and, when money left the reservation, what happened to it. */
function depositHistory(entry: VehicleReservationEntry, t: TFunction<'vehicleStock'>): string {
  const parts = depositAmounts(entry, t)
  if (entry.deposit_resolution) parts.push(t(`reservation.resolved.${entry.deposit_resolution}`))
  return parts.length ? ` · ${parts.join(', ')}` : ''
}

function ReservationHistory({ entries }: { entries: NonNullable<VehicleStockDetail['reservation_history']> }) {
  const { t } = useTranslation('vehicleStock')
  const eventLabels = useEventLabels()
  if (entries.length === 0) return null
  return (
    <div>
      <div className="text-xs text-muted-foreground">{t('reservation.history')}</div>
      <ul className="space-y-0.5 text-xs" data-testid="stock-reservation-history">
        {entries.slice(0, 5).map((entry) => (
          <li key={entry.id}>
            {formatReservationDay(viennaToday(new Date(entry.occurred_at)))} ·{' '}
            {entry.event ? eventLabels(entry)[entry.event] : ''}
            {depositHistory(entry, t)}
            {entry.reserved_until ? ` ${t('reservation.untilShort', { date: formatReservationDay(entry.reserved_until) })}` : ''}
            {entry.actor_name ? ` ${t('reservation.by', { name: entry.actor_name })}` : ''}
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
  reserve: (patch: PatchVehicleStockInput, onConflict?: (conflict: ReservationConflict) => void) => Promise<boolean>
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
      change: () => setConfirm({ kind: 'change', seen: seenReservation(vehicle) }),
      release: () => setConfirm({ kind: 'release', seen: seenReservation(vehicle) }),
    }),
    [openForm, vehicle],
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

  const confirmed = (answer: DepositAnswer) => {
    if (!confirm) return
    setConfirm(null)
    if (confirm.kind === 'change') {
      openForm()
      return
    }
    void reserve({
      reserved_for_customer_id: null,
      ...expectedReservation(confirm.seen),
      ...answerPatch(answer),
    })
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
      <ReservationConfirm confirm={confirm} onCancel={() => setConfirm(null)} onConfirm={confirmed} />
      <ReservationDialog
        key={formKey}
        open={formOpen}
        onOpenChange={setFormOpen}
        pending={reserving}
        onSubmit={reserve}
        vehicle={vehicle}
      />
    </div>
  )
}

