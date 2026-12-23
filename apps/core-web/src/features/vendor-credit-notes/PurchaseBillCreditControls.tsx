import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import type { PurchaseInvoice } from '@/api/types'
import { useVendorCreditNotes } from '@/api/vendor-credit-notes'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { createVendorCreditNoteActions } from '@/features/actions/vendor-credit-note-actions'
import { VendorCreditNoteDialog } from './VendorCreditNoteDialog'
import { VendorCreditOffsetDialog } from './VendorCreditOffsetDialog'

/** Open credit that can settle this bill; one page at the maximum size is enough to choose from. */
function useOffsettableCredits({ id, status }: PurchaseInvoice) {
    const { data } = useVendorCreditNotes({ forBillId: id, openOnly: true, pageSize: 100 }, status === 'POSTED')
    return data?.notes ?? []
}

/** Bill header buttons for supplier credit: record one for this bill, or set an open one against it. */
export function PurchaseBillCreditControls({ invoice }: { invoice: PurchaseInvoice }) {
    const { t } = useTranslation('finance')
    const access = useAccess()
    const [dialog, setDialog] = useState<'record' | 'offset' | null>(null)
    const notes = useOffsettableCredits(invoice)
    const actions = useMemo(() => createVendorCreditNoteActions(t), [t])
    const record = useMemo(
        () => ({ id: invoice.id, status: invoice.status, openCredits: notes.length }),
        [invoice.id, invoice.status, notes.length],
    )
    const recordContext = useMemo(() => ({ open: () => setDialog('record') }), [])
    const offsetContext = useMemo(() => ({ open: () => setDialog('offset') }), [])
    const recordActions = useMemo(() => [actions.record], [actions])
    const offsetActions = useMemo(() => [actions.offset], [actions])
    usePublishCurrentRecordActions('purchase_bill', record, recordActions, recordContext, access, invoice.vendor_invoice_number)
    usePublishCurrentRecordActions('purchase_bill', record, offsetActions, offsetContext, access, invoice.vendor_invoice_number)
    const close = () => setDialog(null)

    return (
        <>
            <RegistryActionButton action={actions.offset} record={record} runContext={offsetContext} access={access} showIcon={false} className="max-md:min-h-11" />
            <RegistryActionButton action={actions.record} record={record} runContext={recordContext} access={access} showIcon={false} className="max-md:min-h-11" />
            {dialog === 'record' && (
                <VendorCreditNoteDialog
                    vendorId={invoice.vendor_id}
                    bill={{ id: invoice.id, number: invoice.invoice_number ?? invoice.vendor_invoice_number }}
                    onClose={close}
                />
            )}
            {dialog === 'offset' && notes.length > 0 && (
                <VendorCreditOffsetDialog bill={{ id: invoice.id, open: parseFloat(invoice.open_amount) }} notes={notes} onClose={close} />
            )}
        </>
    )
}
