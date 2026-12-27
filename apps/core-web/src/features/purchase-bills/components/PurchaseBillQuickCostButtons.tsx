import { useCallback, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useAccess } from '@/access/use-access'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { createPurchaseBillQuickCostActions } from '@/features/actions/purchase-bill-actions'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { useQuickCostRunner } from '../hooks/useQuickCostRunner'
import type { PurchaseBillFormModel } from '../form-model'
import { PurchaseBillDiscountDialog } from './PurchaseBillDiscountDialog'

const NO_ACTIONS: never[] = []

/** Freight / packaging / deposit / deposit return / discount as registry actions (buttons here, Cmd+K via `?action=`). */
export function PurchaseBillQuickCostButtons({ form }: { form: PurchaseBillFormModel }) {
  const { t } = useTranslation('finance')
  const access = useAccess()
  const actions = useMemo(() => createPurchaseBillQuickCostActions(t), [t])
  const { t: tNav } = useTranslation('nav')
  const [discountOpen, setDiscountOpen] = useState(false)
  const openDiscount = useCallback(() => setDiscountOpen(true), [])
  const addQuickCost = useQuickCostRunner(form, openDiscount)
  const hasVendor = Boolean(form.vendorId)
  const recordId = form.initialData?.id ?? 'new'
  const record = useMemo(() => ({ id: recordId, hasVendor }), [recordId, hasVendor])
  const runContext = useMemo(() => ({ addQuickCost }), [addQuickCost])
  // Cmd+K offers these only while the editable form is mounted (a booked bill has none).
  usePublishCurrentRecordActions(
    'purchase_bill',
    record,
    // None while the form is locked by a save conflict (AUT-3259).
    form.conflict ? NO_ACTIONS : actions,
    runContext,
    access,
    tNav('globalSearch.contextActions.purchaseBill'),
  )

  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {actions.map((action) => (
        <RegistryActionButton
          key={action.id}
          action={action}
          record={record}
          runContext={runContext}
          access={access}
          showIcon={false}
          className="h-8 text-xs max-sm:min-h-11"
        />
      ))}
      {discountOpen && !form.conflict && <PurchaseBillDiscountDialog form={form} onClose={() => setDiscountOpen(false)} />}
    </div>
  )
}
