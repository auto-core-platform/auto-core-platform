import { useState } from 'react'
import { toast } from 'sonner'

import { useInspectionTranslation } from '@/lib/i18n/inspection-wording'
import { useCreateVehicleCost, type VehicleCostCategory } from '@/api/vehicle-stock'
import { getErrorMessage } from '@/lib/error-utils'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { guardDateTextSubmit } from '@/components/ui/date-guard'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { InfoHint } from '@/components/ui/info-hint'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select'
import { VEHICLE_COST_CATEGORIES, toCostInput, type VehicleCostFormValues } from './vehicle-cost-form'

/** Literal keys (no dynamic key prefix), so the i18n check sees every label as used. */
export function useCostCategoryLabel(): (category: VehicleCostCategory | 'DEPRECIATION' | 'BONUS') => string {
  const { t } = useInspectionTranslation('vehicleStock')
  const labels: Record<VehicleCostCategory | 'DEPRECIATION' | 'BONUS', string> = {
    PAINT: t('stockDetail.cost.categories.PAINT'),
    TRANSPORT: t('stockDetail.cost.categories.TRANSPORT'),
    INSPECTION: t('stockDetail.cost.categories.INSPECTION'),
    REPAIR: t('stockDetail.cost.categories.REPAIR'),
    OTHER: t('stockDetail.cost.categories.OTHER'),
    DEPRECIATION: t('stockDetail.cost.categories.DEPRECIATION'),
    BONUS: t('stockDetail.cost.categories.BONUS'),
  }
  return (category) => labels[category]
}

const EMPTY: VehicleCostFormValues = {
  kind: 'COST',
  amount: '',
  category: 'REPAIR',
  supplier: '',
  documentReference: '',
  postingDate: '',
  notes: '',
}

/** Books external cost (paint shop, transport, external inspection) on a stock vehicle (AUT-1706). */
export function VehicleCostDialog({
  vehicleId,
  open,
  onOpenChange,
  sold = false,
}: {
  vehicleId: string
  /** The entry is booked after the sale and counts against it (AUT-3589). */
  sold?: boolean
  open: boolean
  onOpenChange: (open: boolean) => void
}) {
  const { t } = useInspectionTranslation('vehicleStock')
  const categoryLabel = useCostCategoryLabel()
  const create = useCreateVehicleCost(vehicleId)
  const [values, setValues] = useState<VehicleCostFormValues>(EMPTY)
  const [amountInvalid, setAmountInvalid] = useState(false)
  const set = <K extends keyof VehicleCostFormValues>(key: K, value: VehicleCostFormValues[K]) =>
    setValues((current) => ({ ...current, [key]: value }))

  const close = (next: boolean) => {
    if (!next) {
      setValues(EMPTY)
      setAmountInvalid(false)
    }
    onOpenChange(next)
  }

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    const input = toCostInput(values)
    if (!input) {
      setAmountInvalid(true)
      return
    }
    try {
      await create.mutateAsync(input)
      toast.success(t(input.kind === 'CREDIT' ? 'stockDetail.cost.creditBooked' : 'stockDetail.cost.booked'))
      close(false)
    } catch (error) {
      toast.error(getErrorMessage(error, t('stockDetail.cost.bookFailed')))
    }
  }

  return (
    <Dialog open={open} onOpenChange={close}>
      <DialogContent className="sm:max-w-[425px]">
        <DialogHeader>
          <div className="flex items-center justify-center gap-2 sm:justify-start">
            <DialogTitle>{t('stockDetail.cost.title')}</DialogTitle>
            {sold ? <InfoHint label={t('stockDetail.cost.lateHintLabel')}>{t('stockDetail.cost.lateHint')}</InfoHint> : null}
          </div>
        </DialogHeader>
        <form onSubmit={guardDateTextSubmit(submit)} className="grid gap-4" noValidate>
          <div className="grid gap-2">
            <Label htmlFor="cost-kind">{t('stockDetail.cost.kind')}</Label>
            <Select value={values.kind} onValueChange={(value) => set('kind', value as VehicleCostFormValues['kind'])}>
              <SelectTrigger id="cost-kind" className="max-sm:min-h-11">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="COST">{t('stockDetail.cost.kinds.COST')}</SelectItem>
                <SelectItem value="CREDIT">{t('stockDetail.cost.kinds.CREDIT')}</SelectItem>
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="cost-amount">{t('stockDetail.cost.amount')}</Label>
            <Input
              id="cost-amount"
              inputMode="decimal"
              value={values.amount}
              aria-invalid={amountInvalid}
              aria-describedby={amountInvalid ? 'cost-amount-error' : undefined}
              onChange={(event) => {
                set('amount', event.target.value)
                setAmountInvalid(false)
              }}
            />
            {amountInvalid ? (
              <p id="cost-amount-error" role="alert" className="text-sm text-destructive">
                {t('stockDetail.cost.amountInvalid')}
              </p>
            ) : null}
          </div>
          <div className="grid gap-2">
            <Label htmlFor="cost-category">{t('stockDetail.cost.category')}</Label>
            <Select value={values.category} onValueChange={(value) => set('category', value as VehicleCostCategory)}>
              <SelectTrigger id="cost-category">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {VEHICLE_COST_CATEGORIES.map((category) => (
                  <SelectItem key={category} value={category}>
                    {categoryLabel(category)}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="cost-supplier">{t('stockDetail.cost.supplier')}</Label>
            <Input id="cost-supplier" value={values.supplier} onChange={(event) => set('supplier', event.target.value)} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="cost-document">{t('stockDetail.cost.document')}</Label>
            <Input
              id="cost-document"
              value={values.documentReference}
              onChange={(event) => set('documentReference', event.target.value)}
            />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="cost-date">{t('stockDetail.cost.date')}</Label>
            <DateField id="cost-date" value={values.postingDate} onChange={(value) => set('postingDate', value)} />
          </div>
          <div className="grid gap-2">
            <Label htmlFor="cost-notes">{t('stockDetail.cost.notes')}</Label>
            <Input id="cost-notes" value={values.notes} onChange={(event) => set('notes', event.target.value)} />
          </div>
          <DialogFooter>
            <Button type="submit" className="max-sm:min-h-11" disabled={create.isPending}>
              {t('stockDetail.cost.save')}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}
