import { useTranslation } from 'react-i18next'
import type { useAccess } from '@/access/use-access'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { workshopPickBoxReturnedActionId } from '@/features/actions/workshop-pick-box-actions'
import type { usePickBoxReturn } from '../use-pick-box-return'

interface PickBoxReturnButtonProps {
  orderId: string
  boxReturn: ReturnType<typeof usePickBoxReturn>
  access: ReturnType<typeof useAccess>
}

/** "Zurückgelegt" on the pick queue row of a cancelled or stopped order. */
export function PickBoxReturnButton({ orderId, boxReturn, access }: PickBoxReturnButtonProps) {
  const { t } = useTranslation('workshop')
  return (
    <RegistryActionByIdButton
      definitions={[boxReturn.action]}
      actionId={workshopPickBoxReturnedActionId(orderId)}
      record={{}}
      runContext={{ boxReturned: (id: string) => void boxReturn.boxReturned(id) }}
      access={access}
      label={t('pick.queue.stage.confirmReturn')}
      loading={boxReturn.isPending}
      className='min-h-11'
    />
  )
}
