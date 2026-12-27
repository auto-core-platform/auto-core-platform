import { useTranslation } from 'react-i18next'
import { Paperclip } from 'lucide-react'
import type { PurchaseInvoice } from '@/api/types'

/** AUT-3266: the post dialog names a missing original document; posting stays possible. */
export function MissingDocumentNotice({ invoice }: { invoice: Pick<PurchaseInvoice, 'document'> | undefined }) {
    const { t } = useTranslation('finance')
    if (invoice?.document) return null
    return (
        <p role="status" data-testid="post-missing-document" className="flex items-center gap-1.5 text-sm font-medium">
            <Paperclip className="h-4 w-4 shrink-0" aria-hidden="true" />
            {t('purchaseBills.document.postWithout')}
        </p>
    )
}
