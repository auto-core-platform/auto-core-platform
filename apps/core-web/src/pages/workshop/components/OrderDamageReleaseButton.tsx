import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { createLoanerDamageActions } from '@/features/actions/loaner-damage-actions'
import { RegistryActionByIdButton } from '@/features/actions/RegistryActionButton'
import { useWorkOrderActionRunContext } from '@/features/actions/use-work-order-action-run-context'
import type { OrderDamageRepair } from './use-order-damage-repair'

/** Answers "damage repaired?": confirming marks the damages repaired and releases the car. */
export function OrderDamageReleaseButton({ repair }: { repair: OrderDamageRepair }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const runContext = useWorkOrderActionRunContext()
  return (
    <RegistryActionByIdButton
      definitions={createLoanerDamageActions(t)}
      actionId={ENTITY_ACTION_IDS.loanerDamageRelease}
      record={repair}
      runContext={runContext}
      access={access}
      showIcon={false}
      className='min-h-11'
    />
  )
}
