import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { can } from '@/access/access'
import { useUploadLoanLetter, useVehicleLoan, type VehicleLoanView } from '@/api/vehicle-loans'
import { HiddenFileInput } from '@/components/ui/hidden-file-input'
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from '@/components/ui/alert-dialog'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { parseLocalDate } from '@/lib/date-utils'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency, formatDate } from '@/lib/format'
import { useVehicleLoanActions } from './use-vehicle-loan-actions'
import { VehicleLoanForm } from './VehicleLoanForm'
import { VehicleLoanSplitLines } from './VehicleLoanSplitLines'

function day(value: string | null | undefined): string {
    const date = value ? parseLocalDate(value) : null
    return date ? formatDate(date) : ''
}

/** Each amount the bank named, so a changed amount stays visible. */
function AmountHistory({ view }: { view: VehicleLoanView }) {
    const { t } = useTranslation('vehicleStock')
    const amounts = view.record?.amounts ?? []
    if (amounts.length < 2) return null
    return (
        <ul className="text-xs text-muted-foreground" aria-label={t('loan.history')}>
            {amounts.map((entry) => (
                <li key={entry.recorded_at} className="tabular-nums">
                    {formatDate(new Date(entry.recorded_at))} · {formatCurrency(Number(entry.amount))}
                </li>
            ))}
        </ul>
    )
}

function LoanFacts({ view, inForm }: { view: VehicleLoanView; inForm: boolean }) {
    const { t } = useTranslation('vehicleStock')
    const { split, record } = view
    return (
        <>
            {view.state && (
                <p className="text-sm font-medium">
                    {t(`loan.state.${view.state}`)}
                    {view.bank_paid_on ? ` · ${day(view.bank_paid_on)}` : ''}
                </p>
            )}
            {split && <VehicleLoanSplitLines bank={split.bank_amount} customerShare={split.customer_share} customerOwes={split.customer_owes} />}
            {!inForm && record?.valid_until && <p className="text-sm text-muted-foreground">{t('loan.validUntilLine', { date: day(record.valid_until) })}</p>}
            <AmountHistory view={view} />
        </>
    )
}

function RemoveLoanDialog({
    open,
    onOpenChange,
    actionId,
    remove,
}: {
    open: boolean
    onOpenChange: (open: boolean) => void
    actionId: string
    remove: ReturnType<typeof useVehicleLoanActions>['remove']
}) {
    const { t } = useTranslation('vehicleStock')
    return (
        <AlertDialog open={open} onOpenChange={onOpenChange}>
            <AlertDialogContent>
                <AlertDialogHeader>
                    <AlertDialogTitle>{t('loan.removeTitle')}</AlertDialogTitle>
                    <AlertDialogDescription>{t('loan.removeText')}</AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                    <AlertDialogCancel className="min-h-11">{t('loan.keep')}</AlertDialogCancel>
                    <AlertDialogAction
                        className="min-h-11"
                        data-action-id={actionId}
                        onClick={() =>
                            remove.mutate(undefined, {
                                onSuccess: () => toast.success(t('loan.removed')),
                                onError: (error) => toast.error(getErrorMessage(error)),
                            })
                        }
                    >
                        {t('loan.actions.remove')}
                    </AlertDialogAction>
                </AlertDialogFooter>
            </AlertDialogContent>
        </AlertDialog>
    )
}

function LoanButtons({
    loan,
    offerRecord,
    uploading,
}: {
    loan: Omit<ReturnType<typeof useVehicleLoanActions>, 'letterInput'>
    offerRecord: boolean
    uploading: boolean
}) {
    const { actions, record, runContext, access, papers } = loan
    const button = { record, runContext, access, className: 'min-h-11' }
    return (
        <div className="flex flex-wrap gap-2">
            {offerRecord && <RegistryActionButton action={actions.record} {...button} />}
            <RegistryActionButton action={actions.papers} {...button} variant="default" loading={papers.isPending} />
            <RegistryActionButton action={actions.uploadLetter} {...button} variant="outline" loading={uploading} />
            <RegistryActionButton action={actions.openLetter} {...button} variant="outline" />
            <RegistryActionButton action={actions.remove} {...button} variant="ghost" />
        </div>
    )
}

function LoanContent({ purchaseId, view }: { purchaseId: string; view: VehicleLoanView }) {
    const { t } = useTranslation('vehicleStock')
    const { letterInput, ...loan } = useVehicleLoanActions(purchaseId, view)
    const upload = useUploadLoanLetter(purchaseId)
    const { actions, access } = loan
    const editable = can(access, 'vehicle_purchase.update') && !view.cancelled && !view.bank_paid_on
    const showForm = editable && (loan.editing || Boolean(view.record))
    return (
        <section aria-label={t('loan.title')} className="space-y-3 rounded-lg border p-4">
            <h2 className="font-medium">{t('loan.title')}</h2>
            <LoanFacts view={view} inForm={showForm} />
            {showForm ? (
                <VehicleLoanForm key={view.record?.amount ?? 'new'} purchaseId={purchaseId} view={view} onSaved={() => loan.setEditing(false)} />
            ) : null}
            <LoanButtons
                loan={loan}
                offerRecord={!showForm && !view.cancelled}
                uploading={upload.isPending}
            />
            <HiddenFileInput
                ref={letterInput}
                label={t('loan.letterFile')}
                onFile={(file) => upload.mutate(file, { onSuccess: () => toast.success(t('loan.letterSaved')), onError: (error) => toast.error(getErrorMessage(error)) })}
            />
            <RemoveLoanDialog open={loan.removing} onOpenChange={loan.setRemoving} actionId={actions.remove.id} remove={loan.remove} />
        </section>
    )
}

/** "Offene Finanzierung" of a bought or traded-in car (AUT-4601). */
export function VehicleLoanSection({ purchaseId }: { purchaseId: string | null | undefined }) {
    return purchaseId ? <PermittedLoan purchaseId={purchaseId} /> : null
}

/** Accounting opens sales but not purchases: no request and no section for them. */
function PermittedLoan({ purchaseId }: { purchaseId: string }) {
    const access = useActionAccess()
    return can(access, 'vehicle_purchase.read') ? <LoadedLoan purchaseId={purchaseId} /> : null
}

function LoadedLoan({ purchaseId }: { purchaseId: string }) {
    const { t } = useTranslation('vehicleStock')
    const query = useVehicleLoan(purchaseId)
    if (query.isError) return <p role="alert" className="text-sm text-destructive">{t('loan.loadFailed')}</p>
    const view = query.data
    if (!view || (view.cancelled && !view.record)) return null
    return <LoanContent purchaseId={purchaseId} view={view} />
}

/** The loan of a stored purchase or trade-in; nothing before there is one. */
export function PurchaseLoanSection({ purchase }: { purchase: { id: string } | null | undefined }) {
    return <VehicleLoanSection purchaseId={purchase?.id} />
}
