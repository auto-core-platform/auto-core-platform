import { Plus } from 'lucide-react'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'

import type { Access } from '@/access/access'
import type { WorkshopOrder } from '@/api/types'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useRegistryActionParam } from '@/features/actions/use-action-dialog-param'
import {
  createWorkOrderCreateWarrantyClaimAction,
  type WorkOrderDetailActionContext,
} from '@/features/actions/work-order-detail-actions'

type CreateWarrantyClaimButtonProps = {
  order: WorkshopOrder
  access: Access
  pending: boolean
  onCreate: () => void
  /** Empty-state copy of the button: same action, but only the header button reacts to `?action=`. */
  secondary?: boolean
}

/** The create button of the Garantie/Kulanz tab; Cmd+K (`?action=workOrder.createWarrantyClaim`) runs the same action. */
export function CreateWarrantyClaimButton({ order, access, pending, onCreate, secondary = false }: CreateWarrantyClaimButtonProps) {
  const { t } = useTranslation('workshop')
  const navigate = useNavigate()
  const action = useMemo(() => createWorkOrderCreateWarrantyClaimAction(t), [t])
  const runContext: WorkOrderDetailActionContext = { navigate, page: { createWarrantyClaim: onCreate } }
  useRegistryActionParam(secondary ? [] : [action], order, runContext, access)

  return (
    <RegistryActionButton
      action={action}
      record={order}
      runContext={runContext}
      access={access}
      variant='default'
      icon={Plus}
      iconClassName='mr-0'
      label={secondary ? t('warrantyClaimsPage.emptyAction') : t('warrantyClaimsPage.create')}
      disabled={pending}
      className='max-md:min-h-11'
    />
  )
}
