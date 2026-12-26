import { useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { fetchVehicleContract, useUploadVehicleContract, useVehiclePayable, type VehiclePayableDetail } from '@/api/vehicle-payables'
import { Button } from '@/components/ui/button'
import { HiddenFileInput } from '@/components/ui/hidden-file-input'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { createVehiclePayableActions, type VehiclePayableRecord, type VehiclePayableRunContext } from '@/features/actions/vehicle-payable-actions'
import { openBlobInNewTab } from '@/lib/download'
import { getErrorMessage } from '@/lib/error-utils'
import { VehiclePayableFacts } from './VehiclePayableFacts'
import { VehicleBankPaymentForm, VehiclePayableLoan } from './VehiclePayableLoan'
import { VehiclePayablePaymentForm } from './VehiclePayablePaymentForm'
import { VehiclePayablePayments } from './VehiclePayablePayments'

/** Who can still be paid: the seller their own part, the bank the recorded loan. */
function paymentTargets(payable: VehiclePayableDetail) {
    const loan = payable.open_loan
    return {
        sellerOpen: Number(payable.seller_open_amount) > 0,
        bankPayable: payable.status === 'OPEN' && Boolean(loan?.recorded && loan.amount && !loan.bank_paid_on),
    }
}

/** What opens below the buttons: an upload error, the bank payment or the seller payment. */
function PayableForms({
    payable,
    uploadError,
    bank,
    seller,
    onBankDone,
    onSellerDone,
}: {
    payable: VehiclePayableDetail
    uploadError: unknown
    bank: boolean
    seller: boolean
    onBankDone: () => void
    onSellerDone: () => void
}) {
    const { t } = useTranslation('finance')
    return (
        <>
            {uploadError ? <p role="alert" className="text-sm text-destructive">{getErrorMessage(uploadError)}</p> : null}
            {bank && payable.open_loan && <VehicleBankPaymentForm payableId={payable.id} loan={payable.open_loan} onDone={onBankDone} />}
            {seller && (
                <>
                    <VehiclePayablePaymentForm payable={payable} onDone={onSellerDone} />
                    <Button type="button" variant="ghost" className="min-h-11" data-action-exempt="ui-state" onClick={onSellerDone}>
                        {t('vehiclePayables.form.discard')}
                    </Button>
                </>
            )}
        </>
    )
}

function PayableButtons({
    actions,
    record,
    runContext,
    paying,
    payingBank,
    uploading,
    children,
}: {
    actions: ReturnType<typeof createVehiclePayableActions>
    record: VehiclePayableRecord
    runContext: VehiclePayableRunContext
    paying: boolean
    payingBank: boolean
    uploading: boolean
    children: ReactNode
}) {
    const access = useAccess()
    const button = { record, runContext, access, className: 'min-h-11' }
    return (
        <div className="flex flex-wrap gap-2">
            {!paying && <RegistryActionButton action={actions.record} {...button} variant="default" />}
            {!payingBank && <RegistryActionButton action={actions.payBank} {...button} />}
            <RegistryActionButton action={actions.openContract} {...button} />
            <RegistryActionButton action={actions.uploadContract} {...button} loading={uploading} />
            {children}
        </div>
    )
}

function VehiclePayableContent({ payable }: { payable: VehiclePayableDetail }) {
    const { t } = useTranslation('finance')
    const access = useAccess()
    const upload = useUploadVehicleContract(payable.id)
    const fileInput = useRef<HTMLInputElement>(null)
    const [paying, setPaying] = useState(false)
    const [payingBank, setPayingBank] = useState(false)
    const [cancelTarget, setCancelTarget] = useState<string | null>(null)
    const actions = useMemo(() => createVehiclePayableActions(t), [t])
    const active = payable.payments.filter((payment) => !payment.cancelled)
    const latestPaymentId = active[active.length - 1]?.id ?? null
    const { sellerOpen, bankPayable } = paymentTargets(payable)
    const record = useMemo(
        () => ({ id: payable.id, status: payable.status, hasContract: payable.has_contract, activePaymentCount: active.length, sellerOpen, bankPayable }),
        [payable.id, payable.status, payable.has_contract, active.length, sellerOpen, bankPayable],
    )
    const runContext = useMemo(
        () => ({
            openPayment: () => setPaying(true),
            openBankPayment: () => setPayingBank(true),
            openCancel: () => setCancelTarget(latestPaymentId),
            pickContract: () => fileInput.current?.click(),
            openContract: () => {
                fetchVehicleContract(payable.id).then(openBlobInNewTab).catch((error: unknown) => toast.error(getErrorMessage(error)))
            },
        }),
        [payable.id, latestPaymentId],
    )
    const definitions = useMemo(() => Object.values(actions), [actions])
    usePublishCurrentRecordActions('vehicle_purchase', record, definitions, runContext, access, payable.purchase_number)

    return (
        <div className="space-y-4">
            <VehiclePayableFacts payable={payable} />
            <VehiclePayableLoan loan={payable.open_loan} />
            <PayableButtons actions={actions} record={record} runContext={runContext} paying={paying} payingBank={payingBank} uploading={upload.isPending}>
                <HiddenFileInput
                    ref={fileInput}
                    label={t('vehiclePayables.contractFile')}
                    onFile={(file) => upload.mutate(file, { onSuccess: () => toast.success(t('vehiclePayables.contractSaved')) })}
                />
            </PayableButtons>
            <PayableForms
                payable={payable}
                uploadError={upload.error}
                bank={payingBank && bankPayable}
                seller={paying && sellerOpen}
                onBankDone={() => setPayingBank(false)}
                onSellerDone={() => setPaying(false)}
            />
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
