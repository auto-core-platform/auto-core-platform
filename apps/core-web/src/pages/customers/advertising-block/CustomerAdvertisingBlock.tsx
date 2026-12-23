import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import {
  useAdvertisingBlock,
  useRemoveAdvertisingBlock,
  useSetAdvertisingBlock,
  type AdvertisingBlockResponse,
  type BlockFlag,
  type BlockRemoval,
} from '@/api/customer-advertising-block'
import { ConsentErrorState } from '@/components/customers/ConsentErrorState'
import {
  canLiftCustomerPrivacyObjection,
  canManageCustomerConsent,
  canReadCustomerConsent,
} from '@/features/actions/action-role-predicates'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { useActionParamOpen } from '@/features/actions/use-action-dialog-param'
import { getErrorMessage } from '@/lib/error-utils'
import { AdvertisingBlockCard } from './AdvertisingBlockCard'
import { RemoveBlockDialog, SetBlockDialog } from './AdvertisingBlockDialogs'
import { useActionParamValue } from './use-action-param-value'

type OpenDialog = 'set' | BlockFlag | null

const ACTION_IDS = [
  ENTITY_ACTION_IDS.customerSetAdvertisingBlock,
  ENTITY_ACTION_IDS.customerRemoveAdvertisingBlock,
  ENTITY_ACTION_IDS.customerLiftPrivacyObjection,
]

/** Which dialog a `?action=` id asks for, or why it cannot open. */
function useBlockDialog(state: AdvertisingBlockResponse | undefined) {
  const { t } = useTranslation('customers')
  const access = useAccess()
  const [dialog, setDialog] = useState<OpenDialog>(null)
  const actionId = useActionParamValue()
  useActionParamOpen(state ? ACTION_IDS : [], () => {
    if (!state || !canManageCustomerConsent(access)) return
    if (actionId === ENTITY_ACTION_IDS.customerSetAdvertisingBlock) {
      if (!state.mail_stop.active) setDialog('set')
      return
    }
    const flag: BlockFlag = actionId === ENTITY_ACTION_IDS.customerLiftPrivacyObjection ? 'privacy_objection' : 'mail_stop'
    if (flag === 'privacy_objection' && !canLiftCustomerPrivacyObjection(access)) return
    if (!state[flag].active) {
      toast.info(t(`advertisingBlock.${flag}.notActive`))
      return
    }
    setDialog(flag)
  })
  return { dialog, close: () => setDialog(null) }
}

function BlockDialogs({
  customerId,
  state,
  dialog,
  close,
}: {
  customerId: string
  state: AdvertisingBlockResponse
  dialog: OpenDialog
  close: () => void
}) {
  const { t } = useTranslation('customers')
  const setBlock = useSetAdvertisingBlock(customerId)
  const removeBlock = useRemoveAdvertisingBlock(customerId, dialog === 'privacy_objection' ? dialog : 'mail_stop')

  const save = async (request: Promise<unknown>, success: string) => {
    try {
      await request
      toast.success(success)
      close()
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('advertisingBlock.failed')))
    }
  }

  if (dialog === null) return null
  if (dialog === 'set') {
    return (
      <SetBlockDialog
        pending={setBlock.isPending}
        onClose={close}
        onConfirm={() => void save(setBlock.mutateAsync(), t('advertisingBlock.saved'))}
      />
    )
  }
  return (
    <RemoveBlockDialog
      flag={dialog}
      consentEventId={state[dialog].consent_event_id}
      pending={removeBlock.isPending}
      onClose={close}
      onConfirm={(removal: BlockRemoval) =>
        void save(removeBlock.mutateAsync(removal), t(`advertisingBlock.${dialog}.removedToast`))
      }
    />
  )
}

/** Advertising block and privacy objection of a customer, with their dialogs (AUT-4333). */
export function CustomerAdvertisingBlock({ customerId }: { customerId: string }) {
  const access = useAccess()
  const allowed = canReadCustomerConsent(access)
  const { data, isError, error, refetch } = useAdvertisingBlock(customerId, allowed)
  const { dialog, close } = useBlockDialog(data)

  if (!allowed) return null
  if (isError) return <ConsentErrorState error={error} onRetry={() => void refetch()} />
  // A response without both flags (an older API during a rollout) shows nothing instead of crashing the page.
  if (!data?.mail_stop || !data.privacy_objection) return null
  return (
    <>
      <AdvertisingBlockCard state={data} access={access} />
      <BlockDialogs customerId={customerId} state={data} dialog={dialog} close={close} />
    </>
  )
}
