import { useState, useEffect, useCallback, useRef } from 'react'
import type { ReactNode } from 'react'
import { useForm } from 'react-hook-form'
import { isHuAuDue } from '@/lib/i18n/inspection-wording'
import { Button } from '@/components/ui/button'
import {
    DialogClose,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@/components/ui/dialog'
import {
    Form,
    FormControl,
    FormField,
    FormItem,
    FormLabel,
    FormMessage,
} from '@/components/ui/form'
import { Input } from '@/components/ui/input'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { ChevronDown } from 'lucide-react'
import { findDetailErrors, hasVehicleExtraDetails, type DetailErrors } from './vehicle-extra-details'
import type { Customer, Vehicle } from '@/api/types'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import { QuickCreateCustomer } from '@/components/sales/QuickCreateCustomer'
import { NewHolderParties } from '@/pages/vehicles/NewHolderParties'
import { normalizeVin, validateVin } from './vehicle-vin'
import { VehicleVinCount } from './VehicleVinCount'
import { VehicleScanIntake } from './VehicleScanIntake'
import { VehicleVinSuggestion } from './VehicleVinSuggestion'
import { useVehicleScanPrefill } from './use-vehicle-scan-prefill'
import { useVehicleDialogSubmit, type VinRefusal } from './use-vehicle-dialog-submit'
import {
  VehicleRegulatorySection,
  type VehicleRegulatoryValues,
} from '@/components/vehicles/VehicleRegulatorySection'
import { useTranslation } from 'react-i18next'
import {
    DEFAULT_VEHICLE,
    type VehicleFormValues,
} from './vehicle-dialog-values'
import { buildVehiclePayload, formValuesFromVehicle, regulatoryFromVehicle } from './vehicle-edit-payload'
import { VehicleFieldConflictNotice } from './VehicleFieldConflictNotice'
import { isVehicleYearRequired, maxVehicleYear, optionalVehicleYearMessage, VEHICLE_YEAR_MIN, yearFromFirstRegistration } from './vehicle-year'
import { describeVinSaveError } from './vehicle-vin-duplicate'
import { useVehiclePlateGuard } from './use-vehicle-plate-guard'
import { CreateCustomFieldsSection } from '@/components/custom-fields/CreateCustomFieldsSection'
import { VehiclePlateField } from './VehiclePlateField'
import { VehicleTechnicalFields } from './VehicleTechnicalFields'
import { PickerlAnnualField } from './PickerlAnnualField'
import { CapabilityGate } from '@/components/CapabilityGate'
import { VehiclePlateConflictNotice } from './VehiclePlateConflictNotice'
import { guardDateTextSubmit } from '@/components/ui/date-guard'
import { DiscardGuardDialog } from '@/components/ui/discard-changes-dialog'

interface VehicleDialogProps {
    vehicle?: Vehicle & { customer?: Customer | null }
    trigger?: ReactNode
    open?: boolean
    onOpenChange?: (open: boolean) => void
    /** Create from a customer page: the owner is fixed and shown as text instead of the search. */
    defaultCustomer?: Customer
    /** Called with the saved vehicle once the server confirmed the create. */
    onSaved?: (vehicle: Vehicle) => void
    /** The caller shows its own created toast, so the dialog shows none. */
    ownCreatedToast?: boolean
}

/** Visual required marker via CSS `::after`; the empty alt text after `/` keeps it out of the accessible name. */
const REQUIRED_LABEL_CLASS = "after:ml-1 after:text-destructive after:content-['*'_/_'']"

const SAVE_REASON_ID = 'vehicle-dialog-save-reason'

function VehicleMoreDetails({ defaultOpen, forceOpen, reveal, children }: { defaultOpen: boolean; forceOpen: DetailErrors; reveal: number; children: ReactNode }) {
    const { t } = useTranslation('vehicles')
    const [open, setOpen] = useState(defaultOpen)
    useEffect(() => {
        if (Object.keys(forceOpen).length > 0 || reveal > 0) setOpen(true)
    }, [forceOpen, reveal])
    return (
        <Collapsible open={open} onOpenChange={setOpen} className="space-y-4">
            <CollapsibleTrigger asChild>
                <Button type="button" variant="ghost" className="group -ml-2 min-h-11 gap-1 px-2" data-testid="vehicle-dialog-more-details">
                    <ChevronDown className="h-4 w-4 transition-transform group-data-[state=open]:rotate-180" aria-hidden="true" />
                    {t('dialog.moreDetails')}
                </Button>
            </CollapsibleTrigger>
            <CollapsibleContent className="space-y-4">{children}</CollapsibleContent>
        </Collapsible>
    )
}

/** Text under the VIN field while it still holds the VIN a refused save named as taken or invalid. */
function VinConflict({ refusal, currentVin }: { refusal: VinRefusal | null; currentVin: string | null | undefined }) {
    if (!refusal || normalizeVin(currentVin) !== refusal.vin) return null
    return (
        <p className="text-sm font-medium text-destructive" role="alert" data-testid="vehicle-vin-refusal">
            {describeVinSaveError(refusal.error)}
        </p>
    )
}

const customerOrNone = (customer?: Customer): Customer | null => customer ?? null

/** Owner and extra values the form starts with for `vehicle`; they live outside the form. */
const initialExtras = (vehicle: VehicleDialogProps['vehicle'], fixedCustomer: Customer | null) => ({
    owner: vehicle ? customerOrNone(vehicle.customer ?? undefined) : fixedCustomer,
    regulatory: regulatoryFromVehicle(vehicle),
})

function VehicleCustomerField({ fixedCustomer, value, onChange }: {
    fixedCustomer?: Customer
    value: Customer | null
    onChange: (customer: Customer | null) => void
}) {
    const { t } = useTranslation('vehicles')
    return (
        <div className="space-y-2">
            <FormLabel id="vehicle-dialog-customer-label">{fixedCustomer ? t('dialog.customer') : t('dialog.customerOptional')}</FormLabel>
            {fixedCustomer ? (
                <p data-testid="vehicle-dialog-customer" className="text-sm">
                    {fixedCustomer.type === 'COMPANY'
                        ? fixedCustomer.company_name
                        : `${fixedCustomer.first_name} ${fixedCustomer.last_name}`}
                </p>
            ) : (
                <CustomerSearch value={value} onChange={onChange} labelledBy="vehicle-dialog-customer-label" quickCreate={QuickCreateCustomer} />
            )}
        </div>
    )
}

export function VehicleDialog({ vehicle, trigger, open: controlledOpen, onOpenChange, defaultCustomer, onSaved, ownCreatedToast }: VehicleDialogProps) {
    const { t } = useTranslation(['vehicles', 'common'])
    const resetCustomer = customerOrNone(defaultCustomer)
    const [open, setOpen] = useState(false)
    const [selectedCustomer, setSelectedCustomer] = useState<Customer | null>(vehicle?.customer || resetCustomer)
    const isEdit = !!vehicle
    const [keepIds, setKeepIds] = useState<string[]>([])
    const [detailErrors, setDetailErrors] = useState<DetailErrors>({})
    const [regulatoryValues, setRegulatoryValues] = useState<VehicleRegulatoryValues>(
        () => regulatoryFromVehicle(vehicle),
    )

    const form = useForm<VehicleFormValues>({
        defaultValues: vehicle ? formValuesFromVehicle(vehicle) : DEFAULT_VEHICLE,
    })

    const yearMessages = {
        required: t('vehicles:dialog.yearRequired'),
        range: t('vehicles:dialog.yearRange', { min: VEHICLE_YEAR_MIN, max: maxVehicleYear() }),
    }
    const yearRequired = isVehicleYearRequired(vehicle)
    /** Only an edit of the first registration suggests a year, so a reopened refused create keeps its typed year. */
    const suggestYear = (date: string | null | undefined) => {
        const suggestion = yearFromFirstRegistration(date)
        if (isEdit || !suggestion || form.getFieldState('year').isDirty) return
        form.setValue('year', suggestion, { shouldValidate: form.formState.isSubmitted })
    }

    const scan = useVehicleScanPrefill(form, regulatoryValues, setRegulatoryValues)

    const isOpen = controlledOpen ?? open
    /** AUT-3634: the vehicle the form was filled from, which a save is compared against. */
    const baseRef = useRef(vehicle)
    const { submit, vinRefusal, conflict, isPending } = useVehicleDialogSubmit({
        vehicleId: vehicle?.id,
        baseRef,
        onOwnerConflict: (current) => {
            setSelectedCustomer(current.customer ?? null)
            return selectedCustomer
        },
        isOpen,
        onSaved,
        ownCreatedToast,
        finish: () => {
            handleOpenChange(false)
            // An edit is refilled by closing; only a create starts over empty. Clearing the owner of an edit
            // would send its removal on the next save (AUT-3634).
            if (vehicle) return
            form.reset()
            setSelectedCustomer(resetCustomer)
        },
    })
    const savingReason = isPending ? t('common:documentSave.saving') : null
    /** Flags what is invalid under "Weitere Angaben" and opens the section; true when nothing is. */
    const checkDetails = (data: VehicleFormValues) => {
        const errors = findDetailErrors(regulatoryValues, data)
        setDetailErrors(errors)
        if (errors.power_kw) form.setError('power_kw', { message: t('vehicles:technical.powerRange') })
        return Object.keys(errors).length === 0
    }
    const onSubmit = (data: VehicleFormValues) => {
        if (!checkDetails(data)) return
        return submit(buildVehiclePayload(data, regulatoryValues, selectedCustomer), keepIds)
    }
    const onInvalid = () => void checkDetails(form.getValues())

    /** Puts form, owner and extra values back to the stored vehicle, or to an empty create. */
    const applyInitial = useCallback(() => {
        baseRef.current = vehicle
        form.reset(vehicle ? formValuesFromVehicle(vehicle) : DEFAULT_VEHICLE)
        const initial = initialExtras(vehicle, resetCustomer)
        setSelectedCustomer(initial.owner)
        setRegulatoryValues(initial.regulatory)
        // Keeps the empty array, so the effect below does not loop.
        setKeepIds((current) => (current.length > 0 ? [] : current))
    }, [vehicle, resetCustomer, form])

    // Never while open: a refetch of the vehicle would discard what is being typed.
    useEffect(() => {
        if (!isOpen) applyInitial()
    }, [applyInitial, isOpen])

    const handleOpenChange = (newOpen: boolean) => {
        setOpen(newOpen)
        onOpenChange?.(newOpen)
        if (newOpen) return
        setDetailErrors({})
        // Drop cancelled input, so hidden "Weitere Angaben" values cannot be saved later.
        applyInitial()
    }

    const { plateConflict, guardedSubmit, openConflicting, confirmAnyway } = useVehiclePlateGuard({
        form,
        vehicle,
        submitVehicle: onSubmit,
        isOpen,
        onOpenChange: handleOpenChange,
    })

    return (
        <DiscardGuardDialog
            isOpen={isOpen}
            onOpenChange={handleOpenChange}
            form={form}
            extras={() => [{ owner: selectedCustomer, regulatory: regulatoryValues }, initialExtras(baseRef.current, resetCustomer)]}
            trigger={trigger}
            fullScreenOnPhone
            className="sm:max-w-[600px]"
        >
                <DialogHeader>
                    <DialogTitle>{isEdit ? t('vehicles:dialog.editTitle') : t('vehicles:dialog.addTitle')}</DialogTitle>
                </DialogHeader>
                <Form {...form}>
                    <form
                        id="vehicle-dialog-form"
                        noValidate
                        onSubmit={guardDateTextSubmit(form.handleSubmit(guardedSubmit, onInvalid))}
                        className="space-y-4"
                    >
                        <VehicleScanIntake hidden={isEdit} onRecognised={scan.apply} />
                        <VehicleCustomerField
                            fixedCustomer={defaultCustomer ?? vehicle?.customer ?? undefined}
                            value={selectedCustomer}
                            onChange={setSelectedCustomer}
                        />
                        {vehicle && !vehicle.customer && selectedCustomer && (
                            <NewHolderParties vehicleId={vehicle.id} keepIds={keepIds} onKeepChange={setKeepIds} />
                        )}

                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <VehiclePlateField control={form.control} onLeave={plateConflict.check} onType={plateConflict.clear} />
                            <FormField
                                control={form.control}
                                name="vin"
                                rules={{ validate: (value, values) => validateVin(value, baseRef.current?.vin, t, values.year) }}
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel>{t('vehicles:dialog.vin')}</FormLabel>
                                        <FormControl>
                                            <Input {...field} value={field.value ?? ''} autoCapitalize="characters" autoComplete="off" />
                                        </FormControl>
                                        <VehicleVinCount value={field.value} year={form.watch('year')} />
                                        <FormMessage />
                                        <VinConflict refusal={vinRefusal} currentVin={field.value} />
                                    </FormItem>
                                )}
                            />
                        </div>

                        <VehicleVinSuggestion hidden={isEdit} form={form} />

                        <VehiclePlateConflictNotice
                            conflict={plateConflict.conflict}
                            isEdit={isEdit}
                            onOpen={openConflicting}
                            onConfirm={confirmAnyway}
                        />

                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <FormField
                                control={form.control}
                                name="make"
                                rules={{ validate: (value) => value.trim().length > 0 || t('vehicles:dialog.makeRequired') }}
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel className={REQUIRED_LABEL_CLASS}>{t('vehicles:dialog.make')}</FormLabel>
                                        <FormControl>
                                            <Input {...field} aria-required />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                            <FormField
                                control={form.control}
                                name="model"
                                rules={{ validate: (value) => value.trim().length > 0 || t('vehicles:dialog.modelRequired') }}
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel className={REQUIRED_LABEL_CLASS}>{t('vehicles:dialog.model')}</FormLabel>
                                        <FormControl>
                                            <Input {...field} aria-required />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                            <FormField
                                control={form.control}
                                name="year"
                                rules={{
                                    validate: (value) => optionalVehicleYearMessage(value, yearRequired, yearMessages),
                                    // The build year decides how long the VIN may be.
                                    deps: ['vin'],
                                }}
                                render={({ field }) => (
                                    <FormItem>
                                        <FormLabel className={yearRequired ? REQUIRED_LABEL_CLASS : undefined}>{t('vehicles:dialog.year')}</FormLabel>
                                        <FormControl>
                                            <Input type="number" inputMode="numeric" {...field} aria-required={yearRequired} />
                                        </FormControl>
                                        <FormMessage />
                                    </FormItem>
                                )}
                            />
                        </div>

                        <VehicleMoreDetails defaultOpen={hasVehicleExtraDetails(vehicle)} forceOpen={detailErrors} reveal={scan.reveal}>
                            <VehicleTechnicalFields control={form.control} />
                            <VehicleRegulatorySection
                                mode="form"
                                values={regulatoryValues}
                                co2Errors={detailErrors}
                                co2ErrorMessage={t('vehicles:dialog.co2OutOfRange')}
                                onChange={(patch) => {
                                    setDetailErrors({})
                                    setRegulatoryValues((current) => ({ ...current, ...patch }))
                                    if ('first_registration_date' in patch) suggestYear(patch.first_registration_date)
                                }}
                            />
                            {isHuAuDue((vehicle as { pickerl_due?: unknown } | undefined)?.pickerl_due) ? null : (
                                <CapabilityGate capability="pickerl57a">
                                    <FormField
                                        control={form.control}
                                        name="pickerl_annual"
                                        render={({ field }) => (
                                            <PickerlAnnualField checked={field.value === true} onChange={field.onChange} />
                                        )}
                                    />
                                </CapabilityGate>
                            )}
                        </VehicleMoreDetails>

                        <CreateCustomFieldsSection
                            entity="VEHICLE"
                            disabled={isEdit}
                            value={form.watch('custom_fields')}
                            onChange={(value) => form.setValue('custom_fields', value)}
                        />

                        <p className="text-xs text-muted-foreground">{t('vehicles:dialog.requiredNote')}</p>
                    </form>
                </Form>
                <DialogFooter className="flex-col gap-2 sm:flex-col sm:space-x-0">
                    <VehicleFieldConflictNotice conflict={conflict} />
                    <div className="flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
                        <DialogClose asChild>
                            <Button type="button" variant="outline">
                                {t('common:actions.cancel')}
                            </Button>
                        </DialogClose>
                        <Button
                            type="submit"
                            form="vehicle-dialog-form"
                            disabled={isPending}
                            aria-describedby={disabledReasonDescribedBy(SAVE_REASON_ID, savingReason)}
                        >
                            {isEdit ? t('vehicles:dialog.saveChanges') : t('vehicles:dialog.create')}
                        </Button>
                    </div>
                    <DisabledReason id={SAVE_REASON_ID} reason={savingReason} className="sm:text-right" />
                </DialogFooter>
        </DiscardGuardDialog>
    )
}
