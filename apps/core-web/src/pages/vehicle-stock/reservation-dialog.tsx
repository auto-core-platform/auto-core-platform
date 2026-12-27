import { useId, useState } from 'react'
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
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { NumberField } from '@/components/vehicle-stock/NumberField'
import { viennaToday } from '@/lib/remaining-days'
import { BuyerBlockNotice, useBuyerBlock } from './buyer-block'
import { DepositReceivedFields, DepositResolutionField } from './deposit-fields'
import { toReservedCustomer } from './reserved-customer'
import {
  depositDraft,
  depositLeaving,
  depositPatch,
  emptyDeposit,
  expectedReservation,
  hasDeposit,
  initialReservationUntil,
  isPastDay,
  keepsStoredDeposit,
  missingAnswer,
  NO_DEPOSIT_ANSWER,
  registerBlock,
  seenReservation,
  type DepositAnswer,
  type DepositDraft,
  type ReservationConflict,
  type SeenReservation,
} from './stock-reservation'

function useReservationForm(vehicle: VehicleStockDetail) {
  // Fixed when the dialog opens (it is remounted per opening), so a later refresh cannot move it.
  const [seen, setSeen] = useState<SeenReservation>(() => seenReservation(vehicle))
  const [customer, setCustomer] = useState<Customer | null>(() => toReservedCustomer(vehicle))
  const initial = toReservedCustomer(vehicle) ? vehicle : null
  const [until, setUntil] = useState(() => initialReservationUntil(initial?.reserved_until, new Date()))
  const [note, setNote] = useState(initial?.reservation_note ?? '')
  const [draft, setDraft] = useState<DepositDraft>(() => (initial ? depositDraft(initial) : emptyDeposit()))
  const [answer, setAnswer] = useState<DepositAnswer>(NO_DEPOSIT_ANSWER)
  const [conflict, setConflict] = useState<ReservationConflict | null>(null)

  /** A deposit belongs to the customer who paid it and never moves to another one. */
  const depositFor = (next: Customer | null, reservation: SeenReservation): DepositDraft =>
    next?.id === reservation.customerId ? reservation : emptyDeposit()

  const pickCustomer = (next: Customer | null) => {
    setCustomer(next)
    setAnswer(NO_DEPOSIT_ANSWER)
    if (seen.customerId) setDraft(depositFor(next, seen))
  }

  /** Go on against the reservation that got there first. */
  const rebase = () => {
    if (!conflict) return
    const unchanged = (vehicle.reserved_at ?? null) === conflict.reservedAt
    const next: SeenReservation = {
      customerId: conflict.customerId,
      reservedAt: conflict.reservedAt,
      ...(unchanged ? depositDraft(vehicle) : emptyDeposit()),
    }
    setSeen(next)
    setDraft(depositFor(customer, next))
    setAnswer(NO_DEPOSIT_ANSWER)
    setConflict(null)
  }

  const changeDraft = (change: Partial<DepositDraft>) => setDraft((current) => ({ ...current, ...change }))
  const depositInvalid = Number.isNaN(Number(draft.deposit))
  const { held, leaving } = depositLeaving(vehicle, seen, customer?.id, draft)
  const acpRegister = vehicle.reservation_deposit_acp_register === true
  const stored = keepsStoredDeposit(draft, seen, customer?.id)
  const register = registerBlock(draft, { acpRegister, stored })
  const storedMethod = customer?.id === seen.customerId && hasDeposit(seen) ? seen.method : null
  return {
    seen, customer, pickCustomer, until, setUntil, note, setNote, draft, changeDraft, answer, setAnswer,
    held, leaving, depositInvalid, conflict, setConflict, rebase, acpRegister, stored, register, storedMethod,
  }
}

/** Why the reservation cannot be saved yet; null when it can (an unclear amount says so on its own field). */
function useBlockedReason(form: ReturnType<typeof useReservationForm>): string | null {
  const { t } = useTranslation('vehicleStock')
  if (!form.customer) return t('reservation.blocked.customer')
  if (isPastDay(form.until)) return t('reservation.blocked.untilPast')
  if (hasDeposit(form.draft) && !form.draft.method) return t('reservation.blocked.method')
  if (form.register) return t(`reservation.blocked.${form.register}`)
  const missing = form.leaving ? missingAnswer(form.answer) : null
  return missing ? t(`reservation.blocked.${missing}`) : null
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

/** "Gültig bis": a day before today is named at the field (AUT-3596). */
function ReservationUntilField({ value, onChange }: { value: string; onChange: (day: string) => void }) {
  const { t } = useTranslation('vehicleStock')
  const errorId = useId()
  const past = isPastDay(value)
  return (
    <div>
      <Label htmlFor="reservation-until" className="mb-1 text-xs text-muted-foreground">
        {t('reservation.until')}
      </Label>
      <DateField
        id="reservation-until"
        value={value}
        onChange={onChange}
        minDate={viennaToday()}
        aria-label={t('reservation.until')}
        aria-describedby={past ? errorId : undefined}
      />
      {past ? (
        <p id={errorId} role="alert" className="text-xs text-destructive">
          {t('reservation.blocked.untilPast')}
        </p>
      ) : null}
    </div>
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
  const reason = useBlockedReason(form)
  const reasonId = useId()

  const submit = async () => {
    if (!customer) return
    const saved = await onSubmit(
      {
        reserved_for_customer_id: customer.id,
        ...expectedReservation(form.seen),
        reserved_until: form.until || null,
        reservation_note: form.note.trim() || null,
        ...depositPatch(form.draft, form.leaving ? form.answer : NO_DEPOSIT_ANSWER),
      },
      form.setConflict,
    )
    if (saved) onOpenChange(false)
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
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
          <ReservationUntilField value={form.until} onChange={form.setUntil} />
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
              value={form.draft.deposit}
              className="h-11 md:h-9"
              onValueChange={(deposit) => form.changeDraft({ deposit })}
            />
          </div>
          {hasDeposit(form.draft) ? (
            <DepositReceivedFields
              draft={form.draft}
              onChange={form.changeDraft}
              acpRegister={form.acpRegister}
              storedMethod={form.storedMethod}
              receiptRequired={!form.acpRegister && !form.stored}
            />
          ) : null}
          {form.leaving ? (
            <DepositResolutionField amount={form.held} value={form.answer} onChange={form.setAnswer} />
          ) : null}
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
            <div className="flex flex-col gap-1">
              <Button
                className="h-11 md:h-9"
                disabled={reason !== null || form.depositInvalid || pending}
                aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
                onClick={guardDateSave(submit)}
              >
                {t('reservation.save')}
              </Button>
              <DisabledReason id={reasonId} reason={reason} />
            </div>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
