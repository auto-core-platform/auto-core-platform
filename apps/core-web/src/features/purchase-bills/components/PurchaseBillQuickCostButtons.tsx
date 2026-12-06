import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createPurchaseBillQuickCostActions } from '@/features/actions/purchase-bill-actions'
import { useActionParamDispatch } from '@/features/actions/use-action-dialog-param'
import { useQuickCostRunner } from '../hooks/useQuickCostRunner'
import type { PurchaseBillFormModel } from '../form-model'

/** Freight / packaging / deposit as registry actions (buttons here, Cmd+K via `?action=`). */
export function PurchaseBillQuickCostButtons({ form }: { form: PurchaseBillFormModel }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const actions = useMemo(() => createPurchaseBillQuickCostActions(t), [t])
  const { addQuickCost, dispatchActionParam } = useQuickCostRunner(form)
  useActionParamDispatch(dispatchActionParam)

  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {actions.map((action) => (
        <RegistryActionButton
          key={action.id}
          action={action}
          record={{ hasVendor: Boolean(form.vendorId) }}
          runContext={{ addQuickCost }}
          access={access}
          showIcon={false}
          className="h-8 text-xs max-sm:min-h-11"
        />
      ))}
    </div>
  )
}
