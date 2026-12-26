import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { format } from 'date-fns'
import { toast } from 'sonner'

import { fetchLoanLetter, useReceiveLoanPapers, useRemoveVehicleLoan, type VehicleLoanView } from '@/api/vehicle-loans'
import { createVehicleLoanActions, type VehicleLoanRecord, type VehicleLoanRunContext } from '@/features/actions/vehicle-loan-actions'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { getErrorMessage } from '@/lib/error-utils'

async function openLetterFile(purchaseId: string) {
    const url = URL.createObjectURL(await fetchLoanLetter(purchaseId))
    const link = document.createElement('a')
    link.href = url
    link.target = '_blank'
    link.rel = 'noopener'
    link.click()
    // The new tab needs a moment to read the file before the address is released.
    setTimeout(() => URL.revokeObjectURL(url), 60_000)
}

function toRecord(purchaseId: string, view: VehicleLoanView | undefined): VehicleLoanRecord {
    return {
        id: purchaseId,
        recorded: Boolean(view?.record),
        hasLetter: Boolean(view?.record?.letter_filename),
        bankPaid: Boolean(view?.bank_paid_on),
        papersReceived: Boolean(view?.record?.papers_received_on),
    }
}

/** Registry actions of the open financing and the state they open. */
export function useVehicleLoanActions(purchaseId: string, view: VehicleLoanView | undefined) {
    const { t } = useTranslation('vehicleStock')
    const access = useActionAccess()
    const papers = useReceiveLoanPapers(purchaseId)
    const remove = useRemoveVehicleLoan(purchaseId)
    const [editing, setEditing] = useState(false)
    const [removing, setRemoving] = useState(false)
    const letterInput = useRef<HTMLInputElement>(null)
    const actions = useMemo(() => createVehicleLoanActions(t), [t])
    const definitions = useMemo(() => (view && !view.cancelled ? Object.values(actions) : []), [actions, view])
    const record = useMemo(() => toRecord(purchaseId, view), [purchaseId, view])
    const { mutate: receivePapers } = papers
    const runContext = useMemo<VehicleLoanRunContext>(
        () => ({
            openForm: () => setEditing(true),
            openRemove: () => setRemoving(true),
            receivePapers: () =>
                receivePapers(format(new Date(), 'yyyy-MM-dd'), {
                    onSuccess: () => toast.success(t('loan.papersSaved')),
                    onError: (error) => toast.error(getErrorMessage(error)),
                }),
            pickLetter: () => letterInput.current?.click(),
            openLetter: () => {
                openLetterFile(purchaseId).catch((error: unknown) => toast.error(getErrorMessage(error)))
            },
        }),
        [purchaseId, receivePapers, t],
    )
    usePublishCurrentRecordActions('vehicle_purchase', record, definitions, runContext, access, t('loan.title'))
    return { actions, record, runContext, access, editing, setEditing, removing, setRemoving, letterInput, papers, remove }
}
