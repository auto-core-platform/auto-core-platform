import { useEffect } from 'react'
import { useForm, type UseFormReturn } from 'react-hook-form'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import type { RegisterIntakePayload } from '../../api/types'
import { toast } from 'sonner'
import { getErrorBody } from '../../lib/error-utils'
import { QuickRegisterCustomerMatch, useQuickRegisterSubmit } from './QuickRegisterCustomerMatch'
import { QuickRegisterExistingVehicle } from './QuickRegisterExistingVehicle'
import { QuickRegisterCustomerSection, useQuickRegisterCustomer, type QuickRegisterCustomer } from './QuickRegisterCustomerSection'
import { QuickRegisterNewCustomerFields } from './QuickRegisterNewCustomerFields'
import { registerDefaults } from './quick-register-prefill'

/** A required text field counts as filled only with non-blank content. */
const isFilled = (value: string | undefined) => Boolean(value?.trim())

/** Plate or VIN is enough: a walk-in without registration papers gives the plate only (AUT-1948). */
const plateOrVinGiven = (plate: string | undefined, vin: string | undefined) =>
    Boolean(plate?.trim() || vin?.trim())
import { maxVehicleYear, vehicleYearMessage, VEHICLE_YEAR_MIN } from '@/components/vehicles/vehicle-year'

interface QuickRegisterDialogProps {
    open: boolean
    onOpenChange: (open: boolean) => void
    /** Customer to register the vehicle for; skips creating a new customer. */
    customer?: QuickRegisterCustomer
    /** Current search term; opening the dialog prefills VIN, plate or last name from it. */
    searchTerm?: string
    /** Continues with the vehicle that already exists (e.g. starts the service for it). */
    onUseExistingVehicle?: (vehicle: { id: string, description: string, customerId: string }) => void
    /** Continues with the vehicle that was just registered (e.g. starts the service for it). */
    onRegistered?: (vehicle: RegisteredVehicle) => void
}

export type RegisteredVehicle = { id: string, description: string, customerId: string, plate: string }

/** Reads the vehicle (with its customer) the register endpoint returns; null when the shape is unexpected. */
function parseRegisteredVehicle(result: unknown): RegisteredVehicle | null {
    if (typeof result !== 'object' || result === null) return null
    const { id, make, model, plate, customer } = result as Record<string, unknown>
    const customerId = typeof customer === 'object' && customer !== null ? (customer as Record<string, unknown>).id : undefined
    if (typeof id !== 'string' || typeof customerId !== 'string') return null
    const plateText = typeof plate === 'string' ? plate : ''
    const label = [make, model].filter((part) => typeof part === 'string' && part).join(' ')
    return { id, customerId, plate: plateText, description: plateText ? `${label} (${plateText})` : label }
}

/** Drops blank optional fields so the API never receives "" and coerces the year. */
export function toRegisterPayload(data: RegisterIntakePayload, customerId?: string): RegisterIntakePayload {
    const payload: RegisterIntakePayload = { ...data, year: Number(data.year) }
    if (customerId) {
        for (const key of ['firstName', 'lastName', 'email', 'phone'] as const) delete payload[key]
        payload.customerId = customerId
        return payload
    }
    for (const key of ['vin', 'plate', 'email', 'phone'] as const) {
        const value = payload[key]
        if (typeof value === 'string') {
            const trimmed = value.trim()
            if (trimmed) payload[key] = trimmed
            else delete payload[key]
        }
    }
    return payload
}

function handOverRegisteredVehicle(result: unknown, onRegistered?: (vehicle: RegisteredVehicle) => void) {
    const vehicle = parseRegisteredVehicle(result)
    if (vehicle) onRegistered?.(vehicle)
}

function hasEmailFieldError(error: unknown): boolean {
    const messages = getErrorBody(error)?.message
    const list = Array.isArray(messages) ? messages : [messages]
    return list.some((m) => typeof m === 'string' && m.startsWith('email '))
}

function PlateVinFields({ form }: { form: UseFormReturn<RegisterIntakePayload> }) {
    const { t } = useTranslation('workshop')
    const { register, getValues, formState: { errors } } = form
    const invalid = Boolean(errors.plate)
    const described = invalid ? 'plate-error' : undefined
    return (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="space-y-2">
                <Label htmlFor="vin">{t('quickRegister.vin')}</Label>
                <Input id="vin" aria-invalid={invalid} aria-describedby={described} {...register('vin', { deps: ['plate'] })} />
            </div>
            <div className="space-y-2">
                <Label htmlFor="plate">{t('quickRegister.plate')}</Label>
                <Input
                    id="plate"
                    aria-invalid={invalid}
                    aria-describedby={described}
                    {...register('plate', { validate: (value) => plateOrVinGiven(value, getValues('vin')) })}
                />
                {invalid && <span id="plate-error" className="text-destructive text-xs">{t('quickRegister.plateOrVinRequired')}</span>}
            </div>
        </div>
    )
}

function reportRegisterError(error: unknown, t: TFunction<'workshop'>, markEmailInvalid: () => void) {
    if (hasEmailFieldError(error)) markEmailInvalid()
    else toast.error(t('quickRegister.error'))
}

export function QuickRegisterDialog({ open, onOpenChange, customer, searchTerm, onUseExistingVehicle, onRegistered }: QuickRegisterDialogProps) {
    const { t } = useTranslation('workshop')
    const form = useForm<RegisterIntakePayload>({
        defaultValues: registerDefaults(searchTerm)
    })
    const { register, handleSubmit, reset, setError, watch, formState: { errors } } = form

    useEffect(() => {
        if (open) reset(registerDefaults(searchTerm))
    }, [open, searchTerm, reset])

    const yearMessages = {
        required: t('quickRegister.yearRequired'),
        range: t('quickRegister.yearRange', { min: VEHICLE_YEAR_MIN, max: maxVehicleYear() }),
    }


    const { isPending, candidate, existingVehicle, submit, choose, confirmOwnerChange, clearMatch } = useQuickRegisterSubmit({
        watch,
        onRegistered: (result) => {
            onOpenChange(false)
            reset()
            handOverRegisteredVehicle(result, onRegistered)
        },
        onOtherError: (error) => reportRegisterError(error, t, () => setError('email', { type: 'server' })),
    })

    const customerChoice = useQuickRegisterCustomer(open, customer, clearMatch)

    const onSubmit = (data: RegisterIntakePayload) => {
        clearMatch()
        const customerId = customerChoice.resolveCustomerId()
        if (customerId === null) return
        submit(toRegisterPayload(data, customerId))
    }

    const handleOpenChange = (next: boolean) => {
        if (!next) clearMatch()
        onOpenChange(next)
    }

    const useExisting = () => {
        if (!existingVehicle) return
        onUseExistingVehicle?.({
            id: existingVehicle.vehicleId,
            description: `${existingVehicle.make} ${existingVehicle.model} (${existingVehicle.plate})`,
            customerId: existingVehicle.ownerCustomerId,
        })
        onOpenChange(false)
        reset()
        clearMatch()
    }

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogContent fullScreenOnPhone className="sm:max-w-[425px]">
                <DialogHeader>
                    <DialogTitle>{t('quickRegister.title')}</DialogTitle>
                </DialogHeader>
                <QuickRegisterCustomerMatch candidate={candidate} disabled={isPending} onChoose={choose} />
                {existingVehicle && (
                    <QuickRegisterExistingVehicle
                        vehicle={existingVehicle}
                        pending={isPending}
                        onUse={useExisting}
                        onChangeOwner={confirmOwnerChange}
                    />
                )}
                <form id="quick-register-form" noValidate onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                    <PlateVinFields form={form} />
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                         <div className="space-y-2">
                            <Label htmlFor="make">{t('quickRegister.make')}</Label>
                            <Input
                                id="make"
                                aria-invalid={Boolean(errors.make)}
                                aria-describedby={errors.make ? 'make-error' : undefined}
                                {...register('make', { validate: isFilled })}
                            />
                            {errors.make && <span id="make-error" className="text-destructive text-xs">{t('quickRegister.required')}</span>}
                        </div>
                         <div className="space-y-2">
                            <Label htmlFor="model">{t('quickRegister.model')}</Label>
                            <Input
                                id="model"
                                aria-invalid={Boolean(errors.model)}
                                aria-describedby={errors.model ? 'model-error' : undefined}
                                {...register('model', { validate: isFilled })}
                            />
                            {errors.model && <span id="model-error" className="text-destructive text-xs">{t('quickRegister.required')}</span>}
                        </div>
                    </div>
                    <div className="space-y-2">
                        <Label htmlFor="year">{t('quickRegister.year')}</Label>
                        <Input
                            id="year"
                            type="number"
                            aria-invalid={Boolean(errors.year)}
                            aria-describedby={errors.year ? 'year-error' : undefined}
                            inputMode="numeric"
                            placeholder={t('quickRegister.yearPlaceholder')}
                            {...register('year', { validate: (value) => vehicleYearMessage(value, yearMessages) })}
                        />
                        {errors.year && <span id="year-error" className="text-destructive text-xs">{errors.year.message}</span>}
                    </div>

                    <QuickRegisterCustomerSection choice={customerChoice}>
                        <QuickRegisterNewCustomerFields
                            register={register}
                            errors={errors}
                            required={customerChoice.mode === 'new'}
                        />
                    </QuickRegisterCustomerSection>

                </form>
                <DialogFooter>
                    <Button type="submit" form="quick-register-form" disabled={isPending}>
                        {isPending ? t('quickRegister.registering') : t('quickRegister.register')}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
