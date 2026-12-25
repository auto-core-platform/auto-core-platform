import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { fetchVehicleContract, useUploadVehicleContract, useVehiclePayable, type VehiclePayableDetail } from '@/api/vehicle-payables'
import { Alert, AlertDescription } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { createVehiclePayableActions } from '@/features/actions/vehicle-payable-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { formatCurrency } from '@/lib/format'
import { VehiclePayableFacts } from './VehiclePayableFacts'
import { VehiclePayablePaymentForm } from './VehiclePayablePaymentForm'
import { VehiclePayablePayments } from './VehiclePayablePayments'

async function openContractFile(id: string) {
    const url = URL.createObjectURL(await fetchVehicleContract(id))
    const link = document.createElement('a')
    link.href = url
    link.target = '_blank'
    link.rel = 'noopener'
    link.click()
    // The new tab needs a moment to read the file before the address is released.
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

function VehiclePayableContent({ payable }: { payable: VehiclePayableDetail }) {
    const { t } = useTranslation('finance')
    const access = useAccess()
    const upload = useUploadVehicleContract(payable.id)
    const fileInput = useRef<HTMLInputElement>(null)
    const [paying, setPaying] = useState(false)
    const [cancelTarget, setCancelTarget] = useState<string | null>(null)
    const actions = useMemo(() => createVehiclePayableActions(t), [t])
    const active = payable.payments.filter((payment) => !payment.cancelled)
    const latestPaymentId = active[active.length - 1]?.id ?? null
    const record = useMemo(
        () => ({ id: payable.id, status: payable.status, hasContract: payable.has_contract, activePaymentCount: active.length }),
        [payable.id, payable.status, payable.has_contract, active.length],
    )
    const runContext = useMemo(
        () => ({
            openPayment: () => setPaying(true),
            openCancel: () => setCancelTarget(latestPaymentId),
            pickContract: () => fileInput.current?.click(),
            openContract: () => {
                openContractFile(payable.id).catch((error: unknown) => toast.error(getErrorMessage(error)))
            },
        }),
        [payable.id, latestPaymentId],
    )
    const definitions = useMemo(() => Object.values(actions), [actions])
    usePublishCurrentRecordActions('vehicle_purchase', record, definitions, runContext, access, payable.purchase_number)

    return (
        <div className="space-y-4">
            <VehiclePayableFacts payable={payable} />
            {payable.open_loan && (
                <Alert role="note">
                    <AlertDescription>
                        {t('vehiclePayables.openLoan', {
                            bank: payable.open_loan.bank,
                            amount: formatCurrency(Number(payable.open_loan.amount)),
                        })}
                    </AlertDescription>
                </Alert>
            )}
            <div className="flex flex-wrap gap-2">
                {!paying && (
                    <RegistryActionButton action={actions.record} record={record} runContext={runContext} access={access} variant="default" className="min-h-11" />
                )}
                <RegistryActionButton action={actions.openContract} record={record} runContext={runContext} access={access} className="min-h-11" />
                <RegistryActionButton action={actions.uploadContract} record={record} runContext={runContext} access={access} className="min-h-11" loading={upload.isPending} />
                <input
                    ref={fileInput}
                    type="file"
                    accept="application/pdf,image/jpeg,image/png"
                    className="sr-only"
                    tabIndex={-1}
                    aria-label={t('vehiclePayables.contractFile')}
                    onChange={(event) => {
                        const file = event.target.files?.[0]
                        event.target.value = ''
                        if (file) upload.mutate(file, { onSuccess: () => toast.success(t('vehiclePayables.contractSaved')) })
                    }}
                />
            </div>
            {upload.isError && <p role="alert" className="text-sm text-destructive">{getErrorMessage(upload.error)}</p>}
            {paying && payable.status === 'OPEN' && (
                <>
                    <VehiclePayablePaymentForm payable={payable} onDone={() => setPaying(false)} />
                    <Button type="button" variant="ghost" className="min-h-11" data-action-exempt="ui-state" onClick={() => setPaying(false)}>
                        {t('vehiclePayables.form.discard')}
                    </Button>
                </>
            )}
            <VehiclePayablePayments payable={payable} canCancel={can(access, 'purchase.invoice.pay')} cancelTarget={cancelTarget} onCancelTarget={setCancelTarget} />
        </div>
    )
}

export function VehiclePayableDialog({ id, onClose }: { id: string | null; onClose: () => void }) {
    const { t } = useTranslation('finance')
    const query = useVehiclePayable(id)
    return (
        <Dialog open={Boolean(id)} onOpenChange={(open) => !open && onClose()}>
            <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-lg" aria-describedby={undefined}>
                <DialogHeader>
                    <DialogTitle>{query.data?.purchase_number ?? t('vehiclePayables.type')}</DialogTitle>
                    {query.data && <p className="break-words text-sm font-medium">{query.data.seller_name}</p>}
                </DialogHeader>
                {query.isError && <p role="alert" className="text-sm text-destructive">{getErrorMessage(query.error)}</p>}
                {query.data && <VehiclePayableContent key={query.data.id} payable={query.data} />}
            </DialogContent>
        </Dialog>
    )
}
