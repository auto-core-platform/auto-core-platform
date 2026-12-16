import * as React from 'react'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import type { InventoryItemDetail } from '@/api/inventory'
import { useUpdateInventoryItem } from '@/api/inventory'
import { RetailSuggestion } from '@/components/inventory/RetailSuggestion'
import { PriceMarginHint } from '@/components/inventory/PriceMarginHint'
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
import { FieldError, fieldInvalidProps } from '@/components/ui/field-error'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { parseDecimalInput } from '@/lib/decimal-input'
import { trimInventoryTextFields } from './blank-field-errors'
import { getErrorMessage } from '@/lib/error-utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'

type EditInventoryItemDialogProps = {
  item: InventoryItemDetail
  open: boolean
  onOpenChange: (open: boolean) => void
}

/** Cost and retail price as typed; a price is valid at 0 or more, comma or dot. Null marks the invalid one. */
function checkPrices(costText: string, retailText: string): { cost: number | null; retail: number | null } {
  const valid = (text: string) => {
    const value = parseDecimalInput(text)
    return value !== null && value >= 0 ? value : null
  }
  return { cost: valid(costText), retail: valid(retailText) }
}

function PriceField({ id, name, label, value, invalid, onChange }: { id: string; name: string; label: string; value: string; invalid: boolean; onChange: (next: string) => void }) {
  const { t } = useTranslation('inventory')
  const message = invalid ? t('dialogs.editItem.priceInvalid') : null
  return (
    <>
      <Label htmlFor={id} className={REQUIRED_LABEL_CLASS}>
        {label}
      </Label>
      <Input
        id={id}
        name={name}
        inputMode="decimal"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        aria-required="true"
        {...fieldInvalidProps(`${id}-error`, message)}
      />
      <FieldError id={`${id}-error`} message={message} />
    </>
  )
}

export function EditInventoryItemDialog({ item, open, onOpenChange }: EditInventoryItemDialogProps) {
  const { t } = useTranslation('inventory')
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])

  const updateMutation = useUpdateInventoryItem(item.id)
  const [errors, setErrors] = React.useState<{ sku?: boolean; name?: boolean; cost?: boolean; retail?: boolean }>({})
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
    const prices = checkPrices(costText, retailText)
    setErrors({ ...nextErrors, cost: prices.cost === null, retail: prices.retail === null })
    if (nextErrors.sku || nextErrors.name || prices.cost === null || prices.retail === null) return

    try {
      await updateMutation.mutateAsync({
        sku,
        name,
        cost_price: prices.cost,
        retail_price: prices.retail,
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
        <form onSubmit={handleSubmit} noValidate>
          <DialogHeader>
            <DialogTitle>{t('dialogs.editItem.title')}</DialogTitle>
          </DialogHeader>
          <div className="grid gap-4 py-4">
            <div className="grid grid-cols-2 gap-4">
              <div className="grid gap-2">
                <Label htmlFor="edit-sku" className={REQUIRED_LABEL_CLASS}>{t('dialogs.editItem.sku')}</Label>
                <Input
                  id="edit-sku"
                  name="sku"
                  defaultValue={item.sku}
                  aria-required="true"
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
              <Label htmlFor="edit-name" className={REQUIRED_LABEL_CLASS}>{t('dialogs.editItem.name')}</Label>
              <Input
                id="edit-name"
                name="name"
                defaultValue={item.name}
                aria-required="true"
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
                <PriceField
                  id="edit-cost"
                  name="cost_price"
                  label={t('dialogs.editItem.costPrice')}
                  value={costText}
                  invalid={errors.cost === true}
                  onChange={(next) => {
                    setCostText(next)
                    setErrors((current) => ({ ...current, cost: false }))
                  }}
                />
              </div>
              <div className="grid gap-2">
                <PriceField
                  id="edit-retail"
                  name="retail_price"
                  label={t('dialogs.editItem.retailPrice')}
                  value={retailText}
                  invalid={errors.retail === true}
                  onChange={(next) => {
                    setRetailText(next)
                    setErrors((current) => ({ ...current, retail: false }))
                  }}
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
