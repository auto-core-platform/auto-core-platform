import { Plus } from 'lucide-react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import type { WorkshopOrder } from '@/api/types'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import {
  createWorkOrderCreateWarrantyClaimAction,
  type WorkOrderDetailActionContext,
} from '@/features/actions/work-order-detail-actions'

type CreateWarrantyClaimButtonProps = {
  order: WorkshopOrder
  activeRole: string | undefined
  pending: boolean
  onCreate: () => void
}

/** The create button of the Garantie/Kulanz tab; Cmd+K (`?action=workOrder.createWarrantyClaim`) runs the same action. */
export function CreateWarrantyClaimButton({ order, activeRole, pending, onCreate }: CreateWarrantyClaimButtonProps) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const action = useMemo(() => createWorkOrderCreateWarrantyClaimAction(t), [t])
  const runContext: WorkOrderDetailActionContext = { navigate, page: { createWarrantyClaim: onCreate } }
  useRegistryActionParam([action], order, runContext, activeRole)

  return (
    <RegistryActionButton
      action={action}
      record={order}
      runContext={runContext}
      role={activeRole}
      variant='default'
      icon={Plus}
      iconClassName='mr-0'
      label={t('warrantyClaimsPage.create')}
      disabled={pending}
      className='max-md:min-h-11'
    />
  )
}
