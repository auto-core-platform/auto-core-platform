import { useMemo, useRef, useState, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { fetchVehicleBill } from '@/api/vehicle-purchase-bills'
import { fetchVehicleContract, useUploadVehicleContract, useVehiclePayable, type VehiclePayableDetail } from '@/api/vehicle-payables'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { createVehiclePayableActions, type VehiclePayableRecord, type VehiclePayableRunContext } from '@/features/actions/vehicle-payable-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { VehiclePayableBillFacts } from './VehiclePayableBillFacts'
import { VehiclePayableBillForm } from './VehiclePayableBillForm'
import { VehiclePayableFacts, VehiclePayableLoanNote } from './VehiclePayableFacts'
import { VehiclePayablePaymentForm } from './VehiclePayablePaymentForm'
import { VehiclePayablePayments } from './VehiclePayablePayments'

async function openFile(load: Promise<Blob>) {
    const url = URL.createObjectURL(await load)
    const link = document.createElement('a')
    link.href = url
    link.target = '_blank'
    link.rel = 'noopener'
    link.click()
    // The new tab needs a moment to read the file before the address is released.
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

type ButtonsProps = {
    payable: VehiclePayableDetail
    openForm: 'payment' | 'bill' | null
    actions: ReturnType<typeof createVehiclePayableActions>
    record: VehiclePayableRecord
    runContext: VehiclePayableRunContext
    access: ReturnType<typeof useAccess>
    uploading: boolean
}

function VehiclePayableButtons({ payable, openForm, actions, record, runContext, access, uploading }: ButtonsProps) {
    return (
        <div className="flex flex-wrap gap-2">
            {openForm !== 'bill' && payable.can_enter_bill && (
                <RegistryActionButton action={actions.enterBill} record={record} runContext={runContext} access={access} className="min-h-11" />
            )}
            {payable.bill && (
                <RegistryActionButton action={actions.openBill} record={record} runContext={runContext} access={access} className="min-h-11" />
            )}
            {openForm !== 'payment' && (
                <RegistryActionButton action={actions.record} record={record} runContext={runContext} access={access} variant="default" className="min-h-11" />
            )}
            <RegistryActionButton action={actions.openContract} record={record} runContext={runContext} access={access} className="min-h-11" />
            <RegistryActionButton action={actions.uploadContract} record={record} runContext={runContext} access={access} className="min-h-11" loading={uploading} />
        </div>
    )
}

function toActionRecord(payable: VehiclePayableDetail): VehiclePayableRecord {
    return {
        id: payable.id,
        status: payable.status,
        hasContract: payable.has_contract,
        activePaymentCount: payable.payments.filter((payment) => !payment.cancelled).length,
        canEnterBill: payable.can_enter_bill,
        hasBill: Boolean(payable.bill),
    }
}

function ContractUpload({ upload, inputRef }: { upload: ReturnType<typeof useUploadVehicleContract>; inputRef: RefObject<HTMLInputElement | null> }) {
    const { t } = useTranslation('finance')
    return (
        <>
            <input
                ref={inputRef}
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
            {upload.isError && <p role="alert" className="text-sm text-destructive">{getErrorMessage(upload.error)}</p>}
        </>
    )
}

/** The open payment or bill form with its way back; nothing once the payable no longer takes it. */
function VehiclePayableForms({ payable, openForm, onClose }: { payable: VehiclePayableDetail; openForm: 'payment' | 'bill' | null; onClose: () => void }) {
    const { t } = useTranslation('finance')
    const paying = openForm === 'payment' && payable.status === 'OPEN'
    const entering = openForm === 'bill' && payable.can_enter_bill
    if (!paying && !entering) return null
    return (
        <>
            {paying
                ? <VehiclePayablePaymentForm payable={payable} onDone={onClose} />
                : <VehiclePayableBillForm payable={payable} onDone={onClose} />}
            <Button type="button" variant="ghost" className="min-h-11" data-action-exempt="ui-state" onClick={onClose}>
                {t('vehiclePayables.form.discard')}
            </Button>
        </>
    )
}

function VehiclePayableContent({ payable }: { payable: VehiclePayableDetail }) {
    const { t } = useTranslation('finance')
    const access = useAccess()
    const upload = useUploadVehicleContract(payable.id)
    const fileInput = useRef<HTMLInputElement>(null)
    const [openForm, setOpenForm] = useState<'payment' | 'bill' | null>(null)
    const [cancelTarget, setCancelTarget] = useState<string | null>(null)
    const actions = useMemo(() => createVehiclePayableActions(t), [t])
    const active = payable.payments.filter((payment) => !payment.cancelled)
    const latestPaymentId = active[active.length - 1]?.id ?? null
    const record = useMemo(() => toActionRecord(payable), [payable])
    const runContext = useMemo(
        () => ({
            openPayment: () => setOpenForm('payment'),
            openBillForm: () => setOpenForm('bill'),
            openBill: () => {
                openFile(fetchVehicleBill(payable.id)).catch((error: unknown) => toast.error(getErrorMessage(error)))
            },
            openCancel: () => setCancelTarget(latestPaymentId),
            pickContract: () => fileInput.current?.click(),
            openContract: () => {
                openFile(fetchVehicleContract(payable.id)).catch((error: unknown) => toast.error(getErrorMessage(error)))
            },
        }),
        [payable.id, latestPaymentId],
    )
    const definitions = useMemo(() => Object.values(actions), [actions])
    usePublishCurrentRecordActions('vehicle_purchase', record, definitions, runContext, access, payable.purchase_number)

    return (
        <div className="space-y-4">
            <VehiclePayableFacts payable={payable} />
            <VehiclePayableLoanNote loan={payable.open_loan} />
            <VehiclePayableBillFacts bill={payable.bill} />
            <VehiclePayableButtons payable={payable} openForm={openForm} actions={actions} record={record} runContext={runContext} access={access} uploading={upload.isPending} />
            <ContractUpload upload={upload} inputRef={fileInput} />
            <VehiclePayableForms payable={payable} openForm={openForm} onClose={() => setOpenForm(null)} />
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
