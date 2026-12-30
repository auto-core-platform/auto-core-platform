import { useTranslation } from 'react-i18next'
import { Paperclip } from 'lucide-react'
import type { PurchaseInvoice } from '@/api/types'
import type { PurchaseInvoiceDocumentFilter } from '@/api/purchase-invoice-filters'
import { Button } from '@/components/ui/button'

/** AUT-3266: paperclip of a list row whose bill has its original document; an e-invoice is one (AUT-4302). */
export function PurchaseBillDocumentMark({
    bill,
}: {
    bill: Pick<PurchaseInvoice, 'document_uploaded_at' | 'supplier_e_invoice_receipt_id'>
}) {
    const { t } = useTranslation('finance')
    if (!bill.document_uploaded_at && !bill.supplier_e_invoice_receipt_id) return null
    return (
        <span role="img" aria-label={t('purchaseBills.list.hasDocument')} title={t('purchaseBills.list.hasDocument')}>
            <Paperclip className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
        </span>
    )
}

/** AUT-3266 filter chip "Ohne Beleg"; the applied value lives in the URL (`filter_document`). */
export function WithoutDocumentChip({
    active,
    onChange,
}: {
    active: PurchaseInvoiceDocumentFilter | undefined
    onChange: (value: PurchaseInvoiceDocumentFilter | undefined) => void
}) {
    const { t } = useTranslation('finance')
    const pressed = active === 'missing'
    return (
        <Button
            type="button"
            size="sm"
            variant={pressed ? 'secondary' : 'outline'}
            aria-pressed={pressed}
            data-action-exempt="ui-state"
            data-testid="purchase-bill-without-document"
            className="h-11 px-3 md:h-8"
            onClick={() => onChange(pressed ? undefined : 'missing')}
        >
            {t('purchaseBills.list.withoutDocument')}
        </Button>
    )
}
