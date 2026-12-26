import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import {
  useAnswerWarrantyApproval,
  useApplyWarrantyApproval,
  useCreateClaimFromApproval,
  useCreateWarrantyApproval,
} from '@/api/warranty-approvals'
import { getErrorMessage } from '@/lib/error-utils'

/** The writes of the approval section, each with its toast on failure or success. */
export function useApprovalCommands(orderId: string, onClaimCreated: (claimId: string) => void) {
  const { t } = useTranslation('workshop')
  const create = useCreateWarrantyApproval(orderId)
  const answer = useAnswerWarrantyApproval(orderId)
  const apply = useApplyWarrantyApproval(orderId)
  const claim = useCreateClaimFromApproval(orderId)

  const report = (error: unknown) => toast.error(getErrorMessage(error, t('warranty.approval.failed')))
  const bill = (requestId: string, restPayer: 'CUSTOMER' | 'DEALER') =>
    apply.mutate(
      { requestId, restPayer },
      { onSuccess: () => toast.success(t('warranty.approval.applied')), onError: report },
    )
  const createClaim = (requestId: string) =>
    claim.mutate(requestId, {
      onSuccess: (created) => {
        toast.success(t('warrantyClaimsPage.created'))
        onClaimCreated(created.id)
      },
      onError: report,
    })

  return { create, answer, report, bill, createClaim, busy: apply.isPending || claim.isPending }
}
