import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { flattenLaborCategories, useLaborCategories, useSaveLaborOperation, type LaborOperation } from '@/api/labor'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { getErrorMessage, getErrorStatus } from '@/lib/error-utils'
import { useAccess } from '@/access/use-access'
import { canSeeCostRates } from './cost-rate'
import { buildOperationPayload, EMPTY_OPERATION_FORM, operationToForm, type OperationFormState } from './operation-form'

type Invalid = 'code' | 'description' | 'aw' | 'rate' | 'fixedPrice' | 'internalCost' | 'duplicate'

/** AUT-4352: optional net fixed price; the price-group switch only exists with a price. */
function FixedPriceFields({ form, onChange, error }: { form: OperationFormState; onChange: (form: OperationFormState) => void; error: React.ReactNode }) {
  const { t } = useTranslation('settings')
  return (
    <div className="space-y-1">
      <Label htmlFor="labor-operation-fixed-price">{t('labor.workValues.fixedPrice')}</Label>
      <Input
        id="labor-operation-fixed-price"
        inputMode="decimal"
        className="max-sm:h-11"
        value={form.fixedPrice ?? ''}
        onChange={(event) => onChange({ ...form, fixedPrice: event.target.value })}
      />
      {error}
      {form.fixedPrice?.trim() ? (
        <div className="flex min-h-11 items-center gap-2">
          <Checkbox
            id="labor-operation-fixed-follows-group"
            checked={form.fixedFollowsGroup === true}
            onCheckedChange={(checked) => onChange({ ...form, fixedFollowsGroup: checked === true })}
          />
          <Label htmlFor="labor-operation-fixed-follows-group">{t('labor.workValues.fixedFollowsGroup')}</Label>
        </div>
      ) : null}
    </div>
  )
}

/** Create (operation null) or edit dialog for one labor operation. */
export function LaborOperationDialog({ operation, open, onClose }: { operation: LaborOperation | null; open: boolean; onClose: () => void }) {
  const { t } = useTranslation('settings')
  const save = useSaveLaborOperation()
  const showCost = canSeeCostRates(useAccess())
  const { data: categories } = useLaborCategories()
  const [form, setForm] = React.useState<OperationFormState>(EMPTY_OPERATION_FORM)
  const [invalid, setInvalid] = React.useState<Invalid | null>(null)

  React.useEffect(() => {
    if (open) {
      setForm(operation ? operationToForm(operation) : EMPTY_OPERATION_FORM)
      setInvalid(null)
    }
  }, [open, operation])

  const submit = async (event: React.FormEvent) => {
    event.preventDefault()
    const result = buildOperationPayload(
      form,
      typeof operation?.internalCost === 'number',
      typeof operation?.fixedPriceNet === 'number',
    )
    if (!result.ok) {
      setInvalid(result.field)
      return
    }
    try {
      await save.mutateAsync({ id: operation?.id, data: result.payload })
      toast.success(t('labor.workValues.toast.saved'))
      onClose()
    } catch (error: unknown) {
      if (getErrorStatus(error) === 409) {
        setInvalid('duplicate')
        return
      }
      toast.error(getErrorMessage(error, t('labor.workValues.toast.saveFailed')))
    }
  }

  const fieldError = (key: Exclude<Invalid, 'duplicate'>) =>
    invalid === key || (key === 'code' && invalid === 'duplicate') ? (
      <p role="alert" className="text-sm text-destructive">
        {t(`labor.workValues.errors.${invalid}`)}
      </p>
    ) : null

  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent fullScreenOnPhone className="sm:max-w-[460px]">
        <DialogHeader>
          <DialogTitle>{operation ? t('labor.workValues.editTitle') : t('labor.workValues.addTitle')}</DialogTitle>
        </DialogHeader>
        <form id="labor-operation-form" onSubmit={(event) => void submit(event)} className="space-y-4" noValidate>
          <div className="space-y-1">
            <Label htmlFor="labor-operation-code">{t('labor.workValues.code')}</Label>
            <Input id="labor-operation-code" value={form.code} maxLength={50} onChange={(event) => setForm({ ...form, code: event.target.value })} />
            {fieldError('code')}
          </div>
          <div className="space-y-1">
            <Label htmlFor="labor-operation-description">{t('labor.workValues.text')}</Label>
            <Input id="labor-operation-description" value={form.description} maxLength={500} onChange={(event) => setForm({ ...form, description: event.target.value })} />
            {fieldError('description')}
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="labor-operation-aw">{t('labor.workValues.aw')}</Label>
              <Input id="labor-operation-aw" inputMode="decimal" value={form.aw} onChange={(event) => setForm({ ...form, aw: event.target.value })} />
              {fieldError('aw')}
            </div>
            <div className="space-y-1">
              <Label htmlFor="labor-operation-rate">{t('labor.workValues.rate')}</Label>
              <Input id="labor-operation-rate" inputMode="decimal" value={form.rate} onChange={(event) => setForm({ ...form, rate: event.target.value })} />
              {fieldError('rate')}
            </div>
          </div>
          <FixedPriceFields form={form} onChange={setForm} error={fieldError('fixedPrice')} />
          {showCost ? (
            <div className="space-y-1">
              <Label htmlFor="labor-operation-internal-cost">{t('labor.workValues.internalCost')}</Label>
              <Input id="labor-operation-internal-cost" inputMode="decimal" className="max-sm:h-11" value={form.internalCost ?? ''} onChange={(event) => setForm({ ...form, internalCost: event.target.value })} />
              {fieldError('internalCost')}
            </div>
          ) : null}
          <div className="space-y-1">
            <Label htmlFor="labor-operation-category">{t('labor.workValues.category')}</Label>
            <select
              id="labor-operation-category"
              value={form.categoryId}
              onChange={(event) => setForm({ ...form, categoryId: event.target.value })}
              className="min-h-11 w-full rounded-md border bg-background px-3 text-base md:text-sm"
            >
              <option value="">{t('labor.workValues.noCategory')}</option>
              {flattenLaborCategories(categories).map((category) => (
                <option key={category.id} value={category.id}>
                  {category.name}
                </option>
              ))}
            </select>
          </div>
          <div className="flex min-h-11 items-center gap-2">
            <Checkbox id="labor-operation-active" checked={form.isActive} onCheckedChange={(checked) => setForm({ ...form, isActive: checked === true })} />
            <Label htmlFor="labor-operation-active">{t('labor.workValues.active')}</Label>
          </div>
        </form>
        <DialogFooter className="max-sm:gap-2">
          <Button type="button" variant="outline" onClick={onClose}>
            {t('labor.workValues.cancel')}
          </Button>
          <Button type="submit" form="labor-operation-form" disabled={save.isPending}>
            {t('labor.workValues.save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
