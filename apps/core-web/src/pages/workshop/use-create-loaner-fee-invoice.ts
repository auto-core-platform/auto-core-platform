import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'

import { useCreateLoanerFeeInvoice } from '@/api/loaner-fees'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'

/** Creates the invoice draft of one loaner cost and offers to open it. */
export function useCreateLoanerFeeInvoiceDraft() {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const create = useCreateLoanerFeeInvoice()

  async function createDraft(bookingId: string) {
    try {
      const { invoiceId } = await create.mutateAsync(bookingId)
      toast.success(t('loaner.fees.invoiced'), {
        action: {
          label: t('loaner.fees.openDraft'),
          onClick: () => navigate(APP_ROUTE_PATHS.salesInvoiceEdit.replace(':id', invoiceId)),
        },
      })
    } catch (error) {
      toast.error(getErrorMessage(error, t('loaner.fees.invoiceFailed')))
    }
  }

  return { createDraft, isPending: create.isPending }
}
