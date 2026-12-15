import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useRegisterIntake } from '@/api/workshop'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { maxVehicleYear, VEHICLE_YEAR_MIN, vehicleYearProblem } from '@/components/vehicles/vehicle-year'
import { RequiredField } from '@/components/workshop/IntakeRequiredField'
import { QuickRegisterCustomerMatch, customerMatchFromError, type CustomerMatchCandidate, type CustomerMatchChoice } from '@/components/workshop/QuickRegisterCustomerMatch'
import { intakeReasonText } from '@/components/workshop/intake-reason-text'
import { parseExistingVehicle } from '@/components/workshop/parse-existing-vehicle'
import { NEW_CUSTOMER_LABEL_KEY } from '@/components/workshop/use-intake-customer-identity'
import { buildRegisterPayload, missingNewCustomerFields, type NewCustomerForm, type NewVehicleForm } from '@/features/workshop/intake-form'
import type { PlannerSearchVehicle } from '@/features/workshop/planner/planner-search-results'
import {
  quickRegisterReason,
  quickRegisterDuplicateQueries,
  quickRegisterPrefill,
} from '@/features/workshop/planner/planner-quick-register'
import { usePlannerQuickRegisterDuplicates } from '@/features/workshop/planner/usePlannerQuickRegisterDuplicates'
import { getErrorMessage } from '@/lib/error-utils'

type PlannerQuickRegisterProps = {
  /** The searched term that found nothing; spread over name, plate or VIN. */
  searchTerm: string
  /** The created vehicle with its customer: the sheet selects it and keeps the chosen slot. */
  onCreated: (vehicle: PlannerSearchVehicle) => void
  /** A vehicle with this VIN/plate exists: the sheet searches for it. */
  onExisting: (term: string) => void
}

/** "Neuer Kunde / neues Fahrzeug" inside the planner sheet, for 0 search hits (AUT-2076). */
export function PlannerQuickRegister({ searchTerm, onCreated, onExisting }: PlannerQuickRegisterProps) {
  const { t } = useTranslation('workshop')
  const register = useRegisterIntake()
  const [open, setOpen] = useState(false)
  const [form, setForm] = useState(() => quickRegisterPrefill(searchTerm))
  const [match, setMatch] = useState<CustomerMatchCandidate | null>(null)
  // Editing the form drops the match prompt, so a retry never resends stale values.
  useEffect(() => setMatch(null), [form])
  const duplicates = usePlannerQuickRegisterDuplicates(
    open ? quickRegisterDuplicateQueries(form, searchTerm) : [],
  )
  const { customer, vehicle } = form
  const setCustomer = (patch: Partial<NewCustomerForm>) => setForm((f) => ({ ...f, customer: { ...f.customer, ...patch } }))
  const setVehicle = (patch: Partial<NewVehicleForm>) => setForm((f) => ({ ...f, vehicle: { ...f.vehicle, ...patch } }))
  const yearInvalid = vehicleYearProblem(vehicle.year) === 'range'
  const { t: tc } = useTranslation('customers')
  const blockedLabels = missingNewCustomerFields(customer)
    .map((field) => tc(NEW_CUSTOMER_LABEL_KEY[field]))
    .join(', ')
  const reason = quickRegisterReason(form)
  const reasonText = intakeReasonText(t, reason, blockedLabels ? t('orderIntake.blocked.customerFields', { fields: blockedLabels }) : undefined)

  if (!open) {
    return (
      <Button type="button" variant="outline" className="min-h-11 w-full" data-testid="planner-quick-register-open" onClick={() => setOpen(true)}>
        {t('planner.quickRegister.open')}
      </Button>
    )
  }

  async function submit(choice?: CustomerMatchChoice) {
    try {
      const created = await register.mutateAsync({ ...buildRegisterPayload(vehicle, customer, 'new'), ...choice })
      if (!created.customer?.id) {
        toast.error(t('planner.createSheet.toastSelectVehicle'))
        return
      }
      toast.success(t('planner.quickRegister.created'))
      onCreated(created as PlannerSearchVehicle)
    } catch (error) {
      const candidate = customerMatchFromError(error)
      if (candidate) {
        setMatch(candidate)
        return
      }
      const existing = parseExistingVehicle(error)
      if (existing) onExisting(existing.plate || vehicle.vin || vehicle.plate)
      toast.error(getErrorMessage(error, t('quickRegister.error')))
    }
  }

  return (
    <div className="space-y-3 rounded-md border p-3" data-testid="planner-quick-register">
      <p className="text-sm font-medium">{t('planner.quickRegister.title')}</p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <RequiredField label={t('orderIntake.firstName')} value={customer.firstName} onChange={(firstName) => setCustomer({ firstName })} autoComplete="given-name" />
        <RequiredField label={t('orderIntake.lastName')} value={customer.lastName} onChange={(lastName) => setCustomer({ lastName })} autoComplete="family-name" />
        <RequiredField className="sm:col-span-2" label={t('orderIntake.street')} value={customer.addressStreet} onChange={(addressStreet) => setCustomer({ addressStreet })} autoComplete="street-address" />
        <RequiredField label={t('orderIntake.zip')} value={customer.addressZip} onChange={(addressZip) => setCustomer({ addressZip })} autoComplete="postal-code" />
        <RequiredField label={t('orderIntake.city')} value={customer.addressCity} onChange={(addressCity) => setCustomer({ addressCity })} autoComplete="address-level2" />
        <Input aria-label={t('orderIntake.phone')} placeholder={t('orderIntake.phone')} type="tel" autoComplete="tel" value={customer.phone} onChange={(e) => setCustomer({ phone: e.target.value })} />
        <Input aria-label={t('orderIntake.platePlaceholder')} placeholder={t('orderIntake.platePlaceholder')} value={vehicle.plate} onChange={(e) => setVehicle({ plate: e.target.value })} />
        <Input aria-label={t('orderIntake.vinPlaceholder')} placeholder={t('orderIntake.vinPlaceholder')} value={vehicle.vin} onChange={(e) => setVehicle({ vin: e.target.value })} />
        <Input aria-label={t('orderIntake.makePlaceholder')} placeholder={t('orderIntake.makePlaceholder')} value={vehicle.make} onChange={(e) => setVehicle({ make: e.target.value })} />
        <Input aria-label={t('orderIntake.modelPlaceholder')} placeholder={t('orderIntake.modelPlaceholder')} value={vehicle.model} onChange={(e) => setVehicle({ model: e.target.value })} />
        <div>
          <Input aria-label={t('orderIntake.yearPlaceholder')} placeholder={t('orderIntake.yearPlaceholder')} type="number" inputMode="numeric" aria-invalid={yearInvalid} value={vehicle.year} onChange={(e) => setVehicle({ year: e.target.value })} />
          {yearInvalid && (
            <span className="text-xs text-destructive">{t('orderIntake.yearRange', { min: VEHICLE_YEAR_MIN, max: maxVehicleYear() })}</span>
          )}
        </div>
      </div>
      {duplicates.length > 0 && (
        <Alert data-testid="planner-quick-register-duplicate">
          <AlertTitle>{t('planner.quickRegister.duplicateTitle')}</AlertTitle>
          <AlertDescription>{duplicates.join(', ')}</AlertDescription>
        </Alert>
      )}
      <QuickRegisterCustomerMatch candidate={match} disabled={register.isPending} onChoose={submit} />
      <div className="flex items-start gap-2">
        <div className="flex flex-col gap-1">
          <Button type="button" className="min-h-11" disabled={reason !== null || register.isPending} aria-describedby={disabledReasonDescribedBy('quick-register-reason', reasonText)} onClick={() => submit()}>
            {t('planner.quickRegister.save')}
          </Button>
          <DisabledReason id="quick-register-reason" reason={reasonText} />
        </div>
        <Button type="button" variant="ghost" className="min-h-11" onClick={() => setOpen(false)}>
          {t('planner.quickRegister.cancel')}
        </Button>
      </div>
    </div>
  )
}
