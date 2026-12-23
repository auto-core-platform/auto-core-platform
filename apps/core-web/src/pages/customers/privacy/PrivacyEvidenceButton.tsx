import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import { useAccess } from '@/access/use-access'
import type { PrivacyControllerState } from '@/api/customer-privacy-declarations'
import {
  createCustomerPrivacyActions,
  type CustomerPrivacyContext,
  type CustomerPrivacyRecord,
} from '@/features/actions/customer-privacy-actions'
import { ENTITY_ACTION_IDS as ids } from '@/features/actions/entity-action'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { openPrivacyDocument, openSignedPrivacyPdf } from './use-customer-privacy-handlers'

/** The proof of one signature (autosign request or paper receipt): a registered action, so it is also in Strg+K. */
export function PrivacyEvidenceButton({
  customerId,
  state,
  requestId,
  paperReceiptId,
}: {
  customerId: string
  state: PrivacyControllerState
  requestId?: string
  paperReceiptId?: string
}) {
  const { t } = useTranslation('customers')
  const access = useAccess()
  const navigate = useNavigate()
  const actions = useMemo(() => createCustomerPrivacyActions(t), [t])
  const record = useMemo<CustomerPrivacyRecord>(
    () => ({ customerId, state, options: null, pdfRequestId: requestId, paperReceiptId }),
    [customerId, paperReceiptId, requestId, state],
  )
  const context = useMemo<CustomerPrivacyContext>(
    () => ({
      page: {
        openSignedPdf: (id) => openSignedPrivacyPdf(id, t),
        openPaperProof: (id) => openPrivacyDocument(customerId, { kind: 'paper', receiptId: id }, t),
      },
      navigate: (href) => void navigate(href),
    }),
    [customerId, navigate, t],
  )
  return (
    <RegistryActionByIdButton
      definitions={actions}
      actionId={paperReceiptId ? ids.customerPrivacyPaperProof : ids.customerPrivacySignedPdf}
      record={record}
      runContext={context}
      access={access}
      variant='link'
      size='sm'
      showIcon={false}
      className='h-auto min-h-11 px-0 max-sm:whitespace-normal'
    />
  )
}
