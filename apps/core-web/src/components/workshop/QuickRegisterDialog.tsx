import { useEffect, useState } from 'react'
import { useForm, type UseFormRegisterReturn } from 'react-hook-form'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { useRegisterIntake } from '../../api/workshop'
import type { RegisterIntakePayload } from '../../api/types'
import { toast } from 'sonner'
import { getErrorBody } from '../../lib/error-utils'
import { QuickRegisterExistingVehicle, parseExistingVehicle, type ExistingVehicle } from './QuickRegisterExistingVehicle'

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

interface QuickRegisterDialogProps {
    open: boolean
    onOpenChange: (open: boolean) => void
    defaultVin?: string
    /** Continues with the vehicle that already exists (e.g. starts the service for it). */
    onUseExistingVehicle?: (vehicle: { id: string, description: string, customerId: string }) => void
}

/** Drops blank optional fields so the API never receives "" and coerces the year. */
export function toRegisterPayload(data: RegisterIntakePayload): RegisterIntakePayload {
    const payload: RegisterIntakePayload = { ...data, year: Number(data.year) }
    for (const key of ['email', 'phone'] as const) {
        const value = payload[key]
        if (typeof value === 'string') {
            const trimmed = value.trim()
            if (trimmed) payload[key] = trimmed
            else delete payload[key]
        }
    }
    return payload
}

function hasEmailFieldError(error: unknown): boolean {
    const messages = getErrorBody(error)?.message
    const list = Array.isArray(messages) ? messages : [messages]
    return list.some((m) => typeof m === 'string' && m.startsWith('email '))
}

function EmailField({ invalid, registration }: { invalid: boolean; registration: UseFormRegisterReturn }) {
    const { t } = useTranslation('workshop')
    return (
        <>
            <Label htmlFor="email">{t('quickRegister.email')}</Label>
            <Input
                id="email"
                type="email"
                aria-invalid={invalid}
                aria-describedby={invalid ? 'email-error' : undefined}
                {...registration}
            />
            {invalid && <span id="email-error" className="text-destructive text-xs">{t('quickRegister.emailInvalid')}</span>}
        </>
    )
}

function reportRegisterError(error: unknown, t: TFunction<'workshop'>, markEmailInvalid: () => void) {
    if (hasEmailFieldError(error)) markEmailInvalid()
    else toast.error(t('quickRegister.error'))
}

export function QuickRegisterDialog({ open, onOpenChange, defaultVin, onUseExistingVehicle }: QuickRegisterDialogProps) {
    const { t } = useTranslation('workshop')
    const { register, handleSubmit, reset, setError, watch, formState: { errors } } = useForm<RegisterIntakePayload>({
        defaultValues: {
            vin: defaultVin || '',
            year: new Date().getFullYear(),
        }
    })

    const mutation = useRegisterIntake()
    const [existing, setExisting] = useState<ExistingVehicle | null>(null)

    // The panel names the vehicle of the submitted values: any edit (or closing) withdraws it.
    useEffect(() => {
        const subscription = watch(() => setExisting(null))
        return () => subscription.unsubscribe()
    }, [watch])
    const handleOpenChange = (next: boolean) => {
        if (!next) setExisting(null)
        onOpenChange(next)
    }

    const submit = (payload: RegisterIntakePayload) => {
        mutation.mutate(payload, {
            onSuccess: () => {
                toast.success(t('quickRegister.success'))
                onOpenChange(false)
                reset()
                setExisting(null)
            },
            onError: (error) => {
                const found = parseExistingVehicle(error)
                if (found) {
                    setExisting(found)
                    return
                }
                reportRegisterError(error, t, () => setError('email', { type: 'server' }))
            }
        })
    }

    const onSubmit = (data: RegisterIntakePayload) => {
        setExisting(null)
        submit(toRegisterPayload(data))
    }
    const onConfirmOwnerChange = (data: RegisterIntakePayload) => submit({ ...toRegisterPayload(data), confirmOwnerChange: true })

    const useExisting = () => {
        if (!existing) return
        onUseExistingVehicle?.({
            id: existing.vehicleId,
            description: `${existing.make} ${existing.model} (${existing.plate})`,
            customerId: existing.ownerCustomerId,
        })
        onOpenChange(false)
        reset()
        setExisting(null)
    }

    return (
        <Dialog open={open} onOpenChange={handleOpenChange}>
            <DialogContent fullScreenOnPhone className="sm:max-w-[425px]">
                <DialogHeader>
                    <DialogTitle>{t('quickRegister.title')}</DialogTitle>
                </DialogHeader>
                {existing && (
                    <QuickRegisterExistingVehicle
                        vehicle={existing}
                        pending={mutation.isPending}
                        onUse={useExisting}
                        onChangeOwner={handleSubmit(onConfirmOwnerChange)}
                    />
                )}
                <form id="quick-register-form" noValidate onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                        <div className="space-y-2">
                            <Label htmlFor="vin">{t('quickRegister.vin')}</Label>
                            <Input
                                id="vin"
                                aria-invalid={Boolean(errors.vin)}
                                aria-describedby={errors.vin ? 'vin-error' : undefined}
                                {...register('vin', { required: true })}
                            />
                            {errors.vin && <span id="vin-error" className="text-destructive text-xs">{t('quickRegister.required')}</span>}
                        </div>
                        <div className="space-y-2">
                            <Label htmlFor="plate">{t('quickRegister.plate')}</Label>
                            <Input
                                id="plate"
                                aria-invalid={Boolean(errors.plate)}
                                aria-describedby={errors.plate ? 'plate-error' : undefined}
                                {...register('plate', { required: true })}
                            />
                            {errors.plate && <span id="plate-error" className="text-destructive text-xs">{t('quickRegister.required')}</span>}
                        </div>
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                         <div className="space-y-2">
                            <Label htmlFor="make">{t('quickRegister.make')}</Label>
                            <Input
                                id="make"
                                aria-invalid={Boolean(errors.make)}
                                aria-describedby={errors.make ? 'make-error' : undefined}
                                {...register('make', { required: true })}
                            />
                            {errors.make && <span id="make-error" className="text-destructive text-xs">{t('quickRegister.required')}</span>}
                        </div>
                         <div className="space-y-2">
                            <Label htmlFor="model">{t('quickRegister.model')}</Label>
                            <Input
                                id="model"
                                aria-invalid={Boolean(errors.model)}
                                aria-describedby={errors.model ? 'model-error' : undefined}
                                {...register('model', { required: true })}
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
                            {...register('year', { required: true, min: 1900 })}
                        />
                        {errors.year && <span id="year-error" className="text-destructive text-xs">{t('quickRegister.yearInvalid')}</span>}
                    </div>

                    <div className="pt-2 border-t">
                        <h3 className="text-sm font-medium mb-2">{t('quickRegister.newCustomer')}</h3>
                        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                            <div className="space-y-2">
                                <Label htmlFor="firstName">{t('quickRegister.firstName')}</Label>
                                <Input
                                    id="firstName"
                                    aria-invalid={Boolean(errors.firstName)}
                                    aria-describedby={errors.firstName ? 'firstName-error' : undefined}
                                    {...register('firstName', { required: true })}
                                />
                                {errors.firstName && <span id="firstName-error" className="text-destructive text-xs">{t('quickRegister.required')}</span>}
                            </div>
                            <div className="space-y-2">
                                <Label htmlFor="lastName">{t('quickRegister.lastName')}</Label>
                                <Input
                                    id="lastName"
                                    aria-invalid={Boolean(errors.lastName)}
                                    aria-describedby={errors.lastName ? 'lastName-error' : undefined}
                                    {...register('lastName', { required: true })}
                                />
                                {errors.lastName && <span id="lastName-error" className="text-destructive text-xs">{t('quickRegister.required')}</span>}
                            </div>
                        </div>
                         <div className="space-y-2 mt-2">
                            <EmailField invalid={Boolean(errors.email)} registration={register('email', { pattern: EMAIL_PATTERN })} />
                        </div>
                        <div className="space-y-2 mt-2">
                            <Label htmlFor="phone">{t('quickRegister.phone')}</Label>
                            <Input id="phone" type="tel" autoComplete="tel" {...register('phone')} />
                        </div>
                    </div>

                </form>
                <DialogFooter>
                    <Button type="submit" form="quick-register-form" disabled={mutation.isPending}>
                        {mutation.isPending ? t('quickRegister.registering') : t('quickRegister.register')}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
