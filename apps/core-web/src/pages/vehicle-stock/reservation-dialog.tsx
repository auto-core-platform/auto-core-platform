import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import type { Customer } from '@/api/types'
import type { PatchVehicleStockInput, VehicleStockDetail } from '@/api/vehicle-stock'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { guardDateSave } from '@/components/ui/date-guard'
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
import { NumberField } from '@/components/vehicle-stock/NumberField'
import { BuyerBlockNotice, useBuyerBlock } from './buyer-block'
import { toReservedCustomer } from './reserved-customer'
import {
  defaultReservationUntil,
  depositText,
  expectedReservation,
  reservationDay,
  seenReservation,
  type ReservationConflict,
  type SeenReservation,
} from './stock-reservation'

function useReservationForm(vehicle: VehicleStockDetail) {
  // Fixed when the dialog opens (it is remounted per opening), so a later refresh cannot move it.
  const [seen, setSeen] = useState<SeenReservation>(() => seenReservation(vehicle))
  const [customer, setCustomer] = useState<Customer | null>(() => toReservedCustomer(vehicle))
  const initial = toReservedCustomer(vehicle) ? vehicle : null
  const [until, setUntil] = useState(() => reservationDay(initial?.reserved_until) ?? defaultReservationUntil(new Date()))
  const [note, setNote] = useState(initial?.reservation_note ?? '')
  const [deposit, setDeposit] = useState(initial ? seen.deposit : '')
  const [conflict, setConflict] = useState<ReservationConflict | null>(null)

  /** A deposit belongs to the customer who paid it and never moves to another one. */
  const depositFor = (next: Customer | null, reservation: SeenReservation) =>
    next?.id === reservation.customerId ? reservation.deposit : ''

  const pickCustomer = (next: Customer | null) => {
    setCustomer(next)
    if (seen.customerId) setDeposit(depositFor(next, seen))
  }

  /** Go on against the reservation that got there first. */
  const rebase = () => {
    if (!conflict) return
    const next = {
      customerId: conflict.customerId,
      reservedAt: conflict.reservedAt,
      deposit: (vehicle.reserved_at ?? null) === conflict.reservedAt ? depositText(vehicle.reservation_deposit) : '',
    }
    setSeen(next)
    setDeposit(depositFor(customer, next))
    setConflict(null)
  }

  const depositValue = deposit === '' ? null : Number(deposit)
  return {
    seen, customer, pickCustomer, until, setUntil, note, setNote, deposit, setDeposit, depositValue,
    depositInvalid: Number.isNaN(depositValue),
    conflict, setConflict, rebase,
  }
}

function ConflictNotice({ conflict }: { conflict: ReservationConflict }) {
  const { t } = useTranslation('vehicleStock')
  const { customerName: name, reservedByName: seller } = conflict
  let text = t('reservation.conflict.released')
  if (name) {
    text = seller ? t('reservation.conflict.takenBy', { name, seller }) : t('reservation.conflict.taken', { name })
  }
  return (
    <Alert variant="destructive" className="mb-2" data-testid="reservation-conflict">
      <AlertDescription>{text}</AlertDescription>
    </Alert>
  )
}

export function ReservationDialog({
  open,
  onOpenChange,
  pending,
  onSubmit,
  vehicle,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  pending: boolean
  onSubmit: (patch: PatchVehicleStockInput, onConflict: (conflict: ReservationConflict) => void) => Promise<boolean>
  /** The current reservation prefills a re-reservation, so only what changes has to be edited. */
  vehicle: VehicleStockDetail
}) {
  const { t } = useTranslation('vehicleStock')
  const form = useReservationForm(vehicle)
  const { customer, conflict } = form
  const buyerBlock = useBuyerBlock(customer?.id, open)

  const submit = async () => {
    if (!customer) return
    const saved = await onSubmit(
      {
        reserved_for_customer_id: customer.id,
        ...expectedReservation(form.seen),
        reserved_until: form.until || null,
        reservation_note: form.note.trim() || null,
        reservation_deposit: form.depositValue,
      },
      form.setConflict,
    )
    if (saved) onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('reservation.dialogTitle')}</DialogTitle>
          <DialogDescription className="sr-only">{t('reservation.dialogTitle')}</DialogDescription>
        </DialogHeader>
        {conflict ? <ConflictNotice conflict={conflict} /> : null}
        <div className="space-y-3">
          <div>
            <div id="reservation-customer-label" className="mb-1 text-xs text-muted-foreground">
              {t('reservation.customer')}
            </div>
            <CustomerSearch value={customer} onChange={form.pickCustomer} labelledBy="reservation-customer-label" />
            <BuyerBlockNotice block={buyerBlock} />
          </div>
          <div>
            <Label htmlFor="reservation-until" className="mb-1 text-xs text-muted-foreground">
              {t('reservation.until')}
            </Label>
            <DateField id="reservation-until" value={form.until} onChange={form.setUntil} aria-label={t('reservation.until')} />
          </div>
          <div>
            <Label htmlFor="reservation-note" className="mb-1 text-xs text-muted-foreground">
              {t('reservation.note')}
            </Label>
            <Input
              id="reservation-note"
              value={form.note}
              maxLength={500}
              className="h-11 md:h-9"
              onChange={(event) => form.setNote(event.target.value)}
            />
          </div>
          <div>
            <Label htmlFor="reservation-deposit" className="mb-1 text-xs text-muted-foreground">
              {t('reservation.deposit')}
            </Label>
            <NumberField
              kind="amount"
              id="reservation-deposit"
              value={form.deposit}
              className="h-11 md:h-9"
              onValueChange={form.setDeposit}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" className="h-11 md:h-9" onClick={() => onOpenChange(false)}>
            {t('reservation.cancel')}
          </Button>
          {conflict ? (
            <Button className="h-11 md:h-9" data-action-exempt="ui-state" onClick={form.rebase}>
              {conflict.customerName ? t('reservation.confirm.change.action') : t('reservation.conflict.continue')}
            </Button>
          ) : (
            <Button className="h-11 md:h-9" disabled={!customer || form.depositInvalid || pending} onClick={guardDateSave(submit)}>
              {t('reservation.save')}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
