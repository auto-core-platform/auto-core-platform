import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '../ui/dialog'
import { Button } from '../ui/button'
import { Input } from '../ui/input'
import { Label } from '../ui/label'
import { useCreateWorkshopOrder } from '../../api/workshop'
import type { CreateWorkshopOrderPayload } from '../../api/types'
import { toast } from 'sonner'
import { VehicleNoticeBanner } from '@/components/vehicles/VehicleNoticeBanner'
import { Alert, AlertDescription } from '../ui/alert'
import { conflictFromError, type ExistingOrderConflict } from '@/features/workshop/intake-form'
import { getErrorMessage } from '@/lib/error-utils'
import { useIntakeNoticeTasks } from '@/features/workshop/use-intake-notice-tasks'
import { useScheduledOrderDecision } from '@/features/workshop/scheduled-order-choice'
import { ScheduledOrderChoiceField } from './ScheduledOrderChoiceField'
import { useIntakeLoaner } from '@/features/workshop/intake-loaner'
import { IntakeLoanerSection } from './IntakeLoanerSection'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { LocaleBundleLoadFailed, useLazyNamespaceBundleReady } from '@/lib/i18n'

const TEXTAREA_CLASS =
    'flex min-h-[80px] w-full rounded-md border border-input bg-transparent px-3 py-2 text-base md:text-sm ring-offset-background placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 disabled:cursor-not-allowed disabled:opacity-50'

interface StartServiceDialogProps {
    open?: boolean
    onOpenChange: (open: boolean) => void
    customerId: string
    vehicleId: string
    vehicleDescription: string
    onCreated?: (order: { id: string }) => void
    /** Intake: open the vehicle check-in after creating (skippable). */
    offerCheckIn?: boolean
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

function ExistingOrderConflictAlert({
    conflict,
    onOpen,
}: {
    conflict: ExistingOrderConflict | null
    onOpen: (orderId: string) => void
}) {
    const { t } = useTranslation('workshop')
    if (!conflict) return null
    return (
        <Alert>
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                <span>{conflict.message}</span>
                <Button type="button" variant="link" className="h-auto min-h-11 p-0" onClick={() => onOpen(conflict.orderId)}>
                    {conflict.orderNumber
                        ? t('orderIntake.openOrderNumber', { orderNumber: conflict.orderNumber })
                        : t('orderIntake.openExistingOrder')}
                </Button>
            </AlertDescription>
        </Alert>
    )
}

function StartServiceActions({ busy, offerCheckIn, onLater }: { busy: boolean; offerCheckIn: boolean; onLater: () => void }) {
    const { t } = useTranslation('workshop')
    return (
        <div className="flex flex-col-reverse gap-2 pt-4 sm:flex-row sm:justify-end">
            {offerCheckIn ? (
                <Button type="button" variant="outline" className="min-h-11" disabled={busy} onClick={onLater}>
                    {t('startService.checkInLater')}
                </Button>
            ) : null}
            <Button type="submit" className="min-h-11" disabled={busy}>
                {busy ? t('startService.creating') : t('startService.submit')}
            </Button>
        </div>
    )
}

function StartServiceDialogForm({
    onOpenChange,
    customerId,
    vehicleId,
    vehicleDescription,
    onCreated,
    offerCheckIn = false,
}: Omit<StartServiceDialogProps, 'open'>) {
    const { t } = useTranslation('workshop')
    const { register, handleSubmit, reset, formState: { errors } } = useForm<CreateWorkshopOrderPayload>({
        defaultValues: {
            customerId,
            vehicleId,
        }
    })

    const mutation = useCreateWorkshopOrder()
    const noticeTasks = useIntakeNoticeTasks(vehicleId)
    const navigate = useNavigate()
    const loaner = useIntakeLoaner(customerId)
    const busy = [mutation.isPending, noticeTasks.attaching, loaner.pending].some(Boolean)
    const [conflict, setConflict] = useState<ExistingOrderConflict | null>(null)
    const decision = useScheduledOrderDecision(vehicleId)

    const openConflictOrder = (orderId: string) => {
        onOpenChange(false)
        navigate(`/workshop/orders/${orderId}`)
    }

    const onSubmit = (data: CreateWorkshopOrderPayload, later = false) => {
        setConflict(null)
        data.customerId = customerId
        data.vehicleId = vehicleId
        data.odometer = Number(data.odometer)
        data.fuelLevel = Number(data.fuelLevel)
        data.reportedIssue = data.reportedIssue?.trim() || undefined
        data.notes = data.notes?.trim() || undefined

        mutation.mutate(data, {
            onSuccess: async (order) => {
                toast.success(
                    t(offerCheckIn && later ? 'startService.successCheckInLater' : decision.successKey, {
                        orderNumber: order.order_number,
                    }),
                    {
                        action: {
                            label: t('startService.openOrder'),
                            onClick: () => navigate(APP_ROUTE_PATHS.workshopOrderDetail.replace(':id', order.id)),
                        },
                    },
                )
                await noticeTasks.attach(order.id)
                await loaner.book(order.id, t('startService.loaner.bookFailed'))
                onOpenChange(false)
                reset()
                onCreated?.(order)
                if (offerCheckIn && !later) {
                    navigate(APP_ROUTE_PATHS.workshopOrderCheckIn.replace(':id', order.id))
                }
            },
            onError: (error) => {
                decision.refetchOnDecisionRequired(error)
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
            <form onSubmit={handleSubmit(decision.guard((data) => onSubmit(data)))} className="space-y-4">
                <div className="space-y-2">
                    <Label htmlFor="odometer">{t('startService.odometer')}</Label>
                    <Input
                        id="odometer"
                        type="number"
                        aria-invalid={Boolean(errors.odometer)}
                        aria-describedby={errors.odometer ? 'odometer-error' : undefined}
                        {...register('odometer', { required: true, min: 0 })}
                    />
                    {errors.odometer && <span id="odometer-error" className="text-destructive text-xs">{t('startService.required')}</span>}
                </div>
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
                    <Label htmlFor="reportedIssue">{t('startService.reportedIssue')}</Label>
                    <textarea
                        id="reportedIssue"
                        className={TEXTAREA_CLASS}
                        placeholder={t('startService.reportedIssuePlaceholder')}
                        {...register('reportedIssue')}
                    />
                </div>
                <div className="space-y-2">
                    <Label htmlFor="notes">{t('startService.notes')}</Label>
                    <textarea
                        id="notes"
                        className={TEXTAREA_CLASS}
                        placeholder={t('startService.notesPlaceholder')}
                        {...register('notes')}
                    />
                </div>

                <ScheduledOrderChoiceField decision={decision} />

                <IntakeLoanerSection loaner={loaner} />

                <ExistingOrderConflictAlert conflict={conflict} onOpen={openConflictOrder} />

                <StartServiceActions busy={busy} offerCheckIn={offerCheckIn} onLater={handleSubmit(decision.guard((data) => onSubmit(data, true)))} />
            </form>
        </>
    )
}
