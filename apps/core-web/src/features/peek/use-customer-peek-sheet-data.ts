import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import { useCustomer } from '@/api/customers'
import { useActionAccess } from '@/features/actions/use-action-access'
import {
  createCustomerRowActions,
  getCustomerListRowLabel,
} from '@/features/actions/customer-row-actions'
import { useCustomerDeleteHandler } from '@/pages/customers/use-customer-delete-handler'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

export function useCustomerPeekSheetData(peekId: string | null, closePeek: () => void) {
  const { t } = useTranslation('customers')
  const navigate = useNavigate()
  const { data: customer, isLoading } = useCustomer(peekId ?? '')
  const access = useActionAccess()
  const handleDelete = useCustomerDeleteHandler({ onDeleted: closePeek })
  const definitions = useMemo(() => createCustomerRowActions(t), [t])
  const runContext = useMemo(
    () => ({ navigate, onDelete: handleDelete, t }),
    [handleDelete, navigate, t],
  )

  const openInFullHref = peekId
    ? APP_ROUTE_PATHS.customerDetail.replace(':id', peekId)
    : APP_ROUTE_PATHS.customers

  const title = customer ? getCustomerListRowLabel(customer) : t('peek.titleFallback')

  return {
    t,
    customer,
    isLoading,
    access,
    definitions,
    runContext,
    openInFullHref,
    title,
  }
}
