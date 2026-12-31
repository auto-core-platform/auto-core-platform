import { useTranslation } from 'react-i18next'
import { Paperclip } from 'lucide-react'
import type { PurchaseInvoice } from '@/api/types'

type Documents = Pick<PurchaseInvoice, 'document'> & Partial<Pick<PurchaseInvoice, 'supplier_e_invoice_receipt_id'>>

/** AUT-3266: the post dialog names a missing original document; posting stays possible. An e-invoice is the original. */
export function MissingDocumentNotice({ invoice }: { invoice: Documents | undefined }) {
    const { t } = useTranslation('finance')
    if (invoice?.document || invoice?.supplier_e_invoice_receipt_id) return null
    return (
        <p role="status" data-testid="post-missing-document" className="flex items-center gap-1.5 text-sm font-medium">
            <Paperclip className="h-4 w-4 shrink-0" aria-hidden="true" />
            {t('purchaseBills.document.postWithout')}
        </p>
    )
}
