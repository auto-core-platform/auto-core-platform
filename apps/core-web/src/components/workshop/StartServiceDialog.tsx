import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/dialog'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { useCreateWorkshopOrder, useLastKnownOdometer } from '../../api/workshop'
import { OdometerField } from './StartServiceOdometerField'
import { parseOdometer } from '@/features/tyre-storage/odometer-input'
import { useOdometerConfirm } from '@/features/workshop/use-odometer-confirm'
import type { CreateWorkshopOrderPayload } from '../../api/types'
import { toast } from 'sonner'
import { VehicleNoticeBanner } from '@/components/vehicles/VehicleNoticeBanner'
import { Alert, AlertDescription } from '../ui/alert'
import { conflictFromError, type ExistingOrderConflict } from '@/features/workshop/intake-form'
import { getErrorMessage } from '@/lib/error-utils'
import { useIntakeNoticeTasks } from '@/features/workshop/use-intake-notice-tasks'
import { LocaleBundleLoadFailed, useLazyNamespaceBundleReady } from '@/lib/i18n'

interface StartServiceDialogProps {
    open?: boolean
    onOpenChange: (open: boolean) => void
    customerId: string
    vehicleId: string
    vehicleDescription: string
    onCreated?: (order: { id: string }) => void
}

export function StartServiceDialog({ open = true, onOpenChange, ...rest }: StartServiceDialogProps) {
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            {open ? <StartServiceDialogBody onOpenChange={onOpenChange} {...rest} /> : null}
        </Dialog>
    )
}

function StartServiceDialogBody(props: Omit<StartServiceDialogProps, 'open'>) {
    const { status, retry } = useLazyNamespaceBundleReady(['workshop'])
    const { t } = useTranslation('common')

    const shellTitle =
        status === 'loading'
            ? t('shell.loading')
            : status === 'failed'
              ? t('localeBundle.loadFailed')
              : null

    return (
        <DialogContent className="sm:max-w-[425px]" fullScreenOnPhone>
            {shellTitle ? (
                <DialogHeader>
                    <DialogTitle>{shellTitle}</DialogTitle>
                </DialogHeader>
            ) : null}
            {status === 'loading' ? (
                <p className="text-sm text-muted-foreground">{t('shell.loading')}</p>
            ) : null}
            {status === 'failed' ? (
                <LocaleBundleLoadFailed onRetry={retry} className="py-8" />
            ) : null}
            {status === 'ready' ? <StartServiceDialogForm {...props} /> : null}
        </DialogContent>
    )
}

/** An empty fuel field is "required"; a value outside 0-100 is a range error. */
function fuelErrorKey(type: string): 'startService.required' | 'startService.fuelRange' {
    return type === 'required' ? 'startService.required' : 'startService.fuelRange'
}

type StartServiceFormValues = Omit<CreateWorkshopOrderPayload, 'odometer'> & { odometer: string }

function submitLabelKey(busy: boolean, needsConfirm: boolean) {
    if (busy) return 'startService.creating'
    return needsConfirm ? 'startService.confirmSubmit' : 'startService.submit'
}

function toOrderPayload(form: StartServiceFormValues, customerId: string, vehicleId: string): CreateWorkshopOrderPayload {
    return {
        ...form,
        customerId,
        vehicleId,
        odometer: parseOdometer(String(form.odometer)).value ?? 0,
        fuelLevel: Number(form.fuelLevel),
    }
}

function ConflictAlert({ conflict, onOpenOrder }: { conflict: ExistingOrderConflict; onOpenOrder: (orderId: string) => void }) {
    const { t } = useTranslation('workshop')
    return (
        <Alert>
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                <span>{conflict.message}</span>
                <Button
                    type="button"
                    variant="link"
                    className="h-auto min-h-11 p-0"
                    onClick={() => onOpenOrder(conflict.orderId)}
                >
                    {conflict.orderNumber
                        ? t('orderIntake.openOrderNumber', { orderNumber: conflict.orderNumber })
                        : t('orderIntake.openExistingOrder')}
                </Button>
            </AlertDescription>
        </Alert>
    )
}

function StartServiceDialogForm({
    onOpenChange,
    customerId,
    vehicleId,
    vehicleDescription,
    onCreated,
}: Omit<StartServiceDialogProps, 'open'>) {
    const { t } = useTranslation('workshop')
    const { register, handleSubmit, reset, watch, formState: { errors } } = useForm<StartServiceFormValues>({
        defaultValues: {
            customerId,
            vehicleId,
        }
    })

    const mutation = useCreateWorkshopOrder()
    const noticeTasks = useIntakeNoticeTasks(vehicleId)
    const navigate = useNavigate()
    const busy = [mutation.isPending, noticeTasks.attaching].some(Boolean)
    const [conflict, setConflict] = useState<ExistingOrderConflict | null>(null)
    const lastOdometer = useLastKnownOdometer(vehicleId).data
    const { warning, needsConfirm, confirm } = useOdometerConfirm(watch('odometer'), lastOdometer)

    const onSubmit = (form: StartServiceFormValues) => {
        if (needsConfirm) {
            confirm()
            return
        }
        setConflict(null)
        const data = toOrderPayload(form, customerId, vehicleId)

        mutation.mutate(data, {
            onSuccess: async (order) => {
                toast.success(t('startService.success'))
                await noticeTasks.attach(order.id)
                onOpenChange(false)
                reset()
                onCreated?.(order)
            },
            onError: (error) => {
                const found = conflictFromError(error, { vehicleId, tab: 'existing', formSignature: '' })
                if (found) {
                    setConflict(found)
                    return
                }
                toast.error(getErrorMessage(error, t('startService.error')))
            }
        })
    }

    return (
        <>
            <DialogHeader>
                <DialogTitle>{t('startService.title')}</DialogTitle>
                <p className="text-sm text-muted-foreground">{t('startService.forVehicle', { vehicle: vehicleDescription })}</p>
            </DialogHeader>
            <VehicleNoticeBanner vehicleId={vehicleId} taskSelection={noticeTasks.selection} />
            <form onSubmit={handleSubmit(onSubmit)} className="space-y-4">
                <OdometerField
                    register={register}
                    error={errors.odometer?.message}
                    last={lastOdometer}
                    warning={warning}
                    confirmed={warning !== null && !needsConfirm}
                />
                <div className="space-y-2">
                    <Label htmlFor="fuelLevel">{t('startService.fuelLevel')}</Label>
                    <Input
                        id="fuelLevel"
                        type="number"
                        aria-invalid={Boolean(errors.fuelLevel)}
                        aria-describedby={errors.fuelLevel ? 'fuelLevel-error' : undefined}
                        {...register('fuelLevel', { required: true, min: 0, max: 100 })}
                    />
                    {errors.fuelLevel && <span id="fuelLevel-error" className="text-destructive text-xs">{t(fuelErrorKey(errors.fuelLevel.type))}</span>}
                </div>
                <div className="space-y-2">
                    <Label htmlFor="notes">{t('startService.notes')}</Label>
                    <textarea
                        id="notes"
                        className="flex min-h-[80px] w-full rounded-md border border-input bg-transparent px-3 py-2 text-base md:text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50"
                        placeholder={t('startService.notesPlaceholder')}
                        {...register('notes')}
                    />
                </div>

                {conflict ? <ConflictAlert conflict={conflict} onOpenOrder={(orderId) => {
                    onOpenChange(false)
                    navigate(`/workshop/orders/${orderId}`)
                }} /> : null}

                <div className="flex justify-end pt-4">
                    <Button type="submit" disabled={busy}>
                        {t(submitLabelKey(busy, needsConfirm))}
                    </Button>
                </div>
            </form>
        </>
    )
}
