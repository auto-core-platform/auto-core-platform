import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useUpdateVendor } from '@/api/vendors'
import type { Vendor } from '@/api/types'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { PURCHASE_COST_TYPES, useCostTypeLabels, type PurchaseCostType } from '@/features/purchase-bills/cost-type'
import { getPermissionAwareErrorMessage } from '@/lib/error-utils'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'
import { useVendorSaveEntry } from './vendor-save-bar-context'

/** Preset cost type of this supplier's bill lines (AUT-3274). */
export function VendorCostTypeCard({ vendor, canEdit }: { vendor: Vendor; canEdit: boolean }) {
  const { t } = useTranslation('finance')
  const labels = useCostTypeLabels()
  const updateVendor = useUpdateVendor()
  const [costType, setCostType] = useState<PurchaseCostType | ''>(vendor.default_cost_type ?? '')

  const save = async () => {
    try {
      await updateVendor.mutateAsync({ id: vendor.id, data: { defaultCostType: costType || null } })
      toast.success(t('vendors.detail.costType.saved'))
    } catch (error: unknown) {
      toast.error(getPermissionAwareErrorMessage(error, t('vendors.detail.costType.saveFailed')))
    }
  }

  const submit = useVendorSaveEntry('costType', {
    label: t('vendors.detail.costType.title'),
    dirty: canEdit && costType !== (vendor.default_cost_type ?? ''),
    save,
  })

  return (
    <Card>
      <CardHeader>
        <CardTitle className='text-base font-semibold'>{t('vendors.detail.costType.title')}</CardTitle>
      </CardHeader>
      <CardContent>
        <form onSubmit={submit} className='grid gap-4'>
          <select
            className={`${mobileNativeSelectClass} min-h-11 w-full`}
            aria-label={t('vendors.detail.costType.title')}
            disabled={!canEdit}
            value={costType}
            onChange={(event) => setCostType(event.target.value as PurchaseCostType | '')}
          >
            <option value=''>{t('purchaseBills.costType.none')}</option>
            {PURCHASE_COST_TYPES.map((type) => (
              <option key={type} value={type}>
                {labels[type]}
              </option>
            ))}
          </select>
          {canEdit && <input type='submit' hidden />}
        </form>
      </CardContent>
    </Card>
  )
}
