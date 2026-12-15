import * as React from 'react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { InventoryItemDetail } from '@/api/inventory'
import { useUpdateInventoryItem } from '@/api/inventory'
import { RetailSuggestion } from '@/components/inventory/RetailSuggestion'
import { PriceMarginHint } from '@/components/inventory/PriceMarginHint'
import { parseDecimalInput } from '@/lib/decimal-input'
import { BrandCombobox } from '@/components/BrandCombobox'
import { InventoryUnitSelect } from '@/components/inventory/InventoryUnitSelect'
import { RevenueGroupSelect, useRevenueGroupChoice } from '@/components/inventory/RevenueGroupSelect'
import { SubmitButtonPending } from '@/components/data-table/data-table-states'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { trimInventoryTextFields } from './blank-field-errors'
import { getErrorMessage } from '@/lib/error-utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'

type EditInventoryItemDialogProps = {
  item: InventoryItemDetail
  open: boolean
  onOpenChange: (open: boolean) => void
}

export function EditInventoryItemDialog({ item, open, onOpenChange }: EditInventoryItemDialogProps) {
  const { t } = useTranslation('inventory')
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])

  const updateMutation = useUpdateInventoryItem(item.id)
  const [errors, setErrors] = React.useState<{ sku?: boolean; name?: boolean }>({})
  const [brandId, setBrandId] = React.useState<number | undefined>(item.brand_id ?? undefined)

  const [unit, setUnit] = React.useState<string>(item.unit)
  const [costText, setCostText] = React.useState(String(item.cost_price))
  const [retailText, setRetailText] = React.useState(String(item.price))
  const storedGroupId = item.revenue_group_id ?? null
  const revenueGroup = useRevenueGroupChoice(open, storedGroupId)
  const { reset: resetRevenueGroup } = revenueGroup

  React.useEffect(() => {
    if (open) {
      setBrandId(item.brand_id ?? undefined)
      setUnit(item.unit)
      setCostText(String(item.cost_price))
      setRetailText(String(item.price))
      resetRevenueGroup(storedGroupId)
      setErrors({})
    }
  }, [item.brand_id, item.unit, item.cost_price, item.price, storedGroupId, open, resetRevenueGroup])

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    const formData = new FormData(event.currentTarget)
    const { sku, name, errors: nextErrors } = trimInventoryTextFields({
      sku: String(formData.get('sku')),
      name: String(formData.get('name')),
    })
    setErrors(nextErrors)
    if (nextErrors.sku || nextErrors.name) return

    try {
      await updateMutation.mutateAsync({
        sku,
        name,
        cost_price: Number(formData.get('cost_price')),
        retail_price: Number(formData.get('retail_price')),
        brandId,
        // Only a changed unit is sent: a stored unit outside the list must not be rewritten by an unrelated edit.
        ...(unit === item.unit ? {} : { unit }),
        ...(revenueGroup.value === storedGroupId ? {} : { revenue_group_id: revenueGroup.value }),
      })
      toast.success(t('dialogs.editItem.success'))
      onOpenChange(false)
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('dialogs.editItem.failed')))
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[480px]">
        <form onSubmit={handleSubmit}>
          <DialogHeader>
            <DialogTitle>{t('dialogs.editItem.title')}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="edit-sku">{t('dialogs.editItem.sku')}</Label>
                <Input
                  id="edit-sku"
                  name="sku"
                  defaultValue={item.sku}
                  required
                  maxLength={64}
                  aria-invalid={errors.sku || undefined}
                  aria-describedby={errors.sku ? 'edit-sku-error' : undefined}
                />
                {errors.sku && (
                  <p id="edit-sku-error" role="alert" className="text-sm text-destructive">
                    {t('addItemDialog.errors.required')}
                  </p>
                )}
              </div>
              <div className="grid gap-2">
                <Label>{t('dialogs.editItem.brand')}</Label>
                <BrandCombobox value={brandId} onChange={setBrandId} />
              </div>
            </div>
            <div className="grid gap-2">
              <Label htmlFor="edit-name">{t('dialogs.editItem.name')}</Label>
              <Input
                id="edit-name"
                name="name"
                defaultValue={item.name}
                required
                maxLength={200}
                aria-invalid={errors.name || undefined}
                aria-describedby={errors.name ? 'edit-name-error' : undefined}
              />
              {errors.name && (
                <p id="edit-name-error" role="alert" className="text-sm text-destructive">
                  {t('addItemDialog.errors.required')}
                </p>
              )}
            </div>
            <InventoryUnitSelect id="edit-unit" value={unit} onChange={setUnit} />
            <RevenueGroupSelect id="edit-revenue-group" value={revenueGroup.value} onChange={revenueGroup.setChosen} groups={revenueGroup.groups} />
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="edit-cost">{t('dialogs.editItem.costPrice')}</Label>
                <Input
                  id="edit-cost"
                  name="cost_price"
                  type="number"
                  step="0.01"
                  min="0"
                  value={costText}
                  onChange={(event) => setCostText(event.target.value)}
                  required
                />
              </div>
              <div className="grid gap-2">
                <Label htmlFor="edit-retail">{t('dialogs.editItem.retailPrice')}</Label>
                <Input
                  id="edit-retail"
                  name="retail_price"
                  type="number"
                  step="0.01"
                  min="0"
                  value={retailText}
                  onChange={(event) => setRetailText(event.target.value)}
                  required
                />
              </div>
            </div>
            <PriceMarginHint costText={costText} retailText={retailText} />
            <RetailSuggestion
              costText={costText === String(item.cost_price) ? '' : costText}
              brandId={brandId}
              revenueGroupId={revenueGroup.value}
              currentRetail={parseDecimalInput(retailText)}
              onApply={(price) => setRetailText(String(price))}
            />
          </div>
          <DialogFooter>
            <SubmitButtonPending
              type="submit"
              pending={updateMutation.isPending}
              label={t('actions.saveChanges')}
              className="max-sm:min-h-11"
            />
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
