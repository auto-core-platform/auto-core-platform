import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import { useAccess } from '@/access/use-access'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { InfoHint } from '@/components/ui/info-hint'
import { createCustomerGdprActions, type CustomerGdprContext } from '@/features/actions/customer-gdpr-actions'
import { ENTITY_ACTION_IDS as ids, executeEntityAction, findEntityActionById } from '@/features/actions/entity-action'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionParamDispatch } from '@/features/actions/use-action-dialog-param'
import type { CustomerDetailResponse } from '../customer-detail-model'
import { CustomerEraseDialog } from './CustomerEraseDialog'
import { useCustomerDataDownload } from './use-customer-data-download'

/** Steps inside the erase dialog; they are not buttons of this card. */
const DIALOG_STEP_IDS: readonly string[] = [ids.customerGdprRequestErasure, ids.customerGdprCompleteResponse]

/** "Datenschutz" of a customer record: access report, data export and erasure (AUT-2820). Admins only. */
export function CustomerGdprCard({ customer }: { customer: CustomerDetailResponse }) {
  const { t } = useTranslation('customers')
  const access = useAccess()
  const navigate = useNavigate()
  const [eraseDialog, setEraseDialog] = useState<'erase' | 'request' | null>(null)
  const { download, pending } = useCustomerDataDownload(customer.id)
  const actions = useMemo(() => createCustomerGdprActions(t), [t])
  const context = useMemo<CustomerGdprContext>(
    () => ({
      gdpr: {
        downloadAccess: () => void download('art15-export'),
        exportData: () => void download('art20-export'),
        openErase: () => setEraseDialog('erase'),
        openEraseRequest: () => setEraseDialog('request'),
      },
      navigate: (href) => void navigate(href),
    }),
    [download, navigate],
  )

  // Strg+K opens `?action=<id>`; it runs like the button.
  const runLinkedAction = useCallback(
    (actionId: string) => {
      const action = findEntityActionById(actions, actionId, customer, context)
      if (!action || !access.ready) return false
      if (action.isAllowed(access)) executeEntityAction(action, customer, context)
      return true
    },
    [access, actions, context, customer],
  )
  useActionParamDispatch(runLinkedAction)

  const allowed = actions.filter((action) => action.isAllowed(access))
  if (allowed.length === 0) return null

  return (
    <Card data-testid='customer-gdpr-card'>
      <CardHeader>
        <div className='flex items-center gap-2'>
          <CardTitle className='text-base font-semibold'>{t('gdpr.title')}</CardTitle>
          <InfoHint label={t('gdpr.infoLabel')}>{t('gdpr.infoText')}</InfoHint>
        </div>
      </CardHeader>
      <CardContent className='flex flex-col gap-2'>
        {allowed.filter((action) => !DIALOG_STEP_IDS.includes(action.id)).map((action) => (
          <RegistryActionButton
            key={action.id}
            action={action}
            record={customer}
            runContext={context}
            access={access}
            variant={action.id === ids.customerGdprErase ? 'destructive' : 'outline'}
            disabled={pending !== null}
            className='min-h-11 w-full justify-start'
          />
        ))}
      </CardContent>
      {eraseDialog ? (
        <CustomerEraseDialog customer={customer} startWithRequest={eraseDialog === 'request'} onClose={() => setEraseDialog(null)} />
      ) : null}
    </Card>
  )
}
