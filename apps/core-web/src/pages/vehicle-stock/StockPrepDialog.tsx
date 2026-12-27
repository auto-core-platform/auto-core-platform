import { useState } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { useNavigate, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { selectEffectiveCapabilities, useAuthSession } from '@/api/auth-session'
import { useCreateWorkshopOrder, useCreateWorkshopTask } from '@/api/workshop'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { DateField } from '@/components/ui/date-field'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { todayInputValue } from '@/lib/date-utils'
import {
  isVehicleStockSellable,
  STOCK_PREP_PARAM,
  type VehicleStockDetailRecord,
} from '@/features/actions/vehicle-stock-actions'
import { getErrorMessage } from '@/lib/error-utils'
import {
  buildStockPrepPayload,
  EMPTY_STOCK_PREP_FORM,
  isStockPrepFormValid,
  STOCK_PREP_SCOPES,
  type StockPrepForm,
  type StockPrepScope,
} from './stock-prep'
import { guardDateSave } from '@/components/ui/date-guard'

type StockPrepDialogProps = {
  vehicle: { id: string; mileage?: number | null }
  open: boolean
  onOpenChange: (open: boolean) => void
}

function scopeLabel(t: TFunction<'vehicleStock'>, scope: StockPrepScope): string {
  switch (scope) {
    case 'prep':
      return t('stockPrepDialog.scopes.prep')
    case 'service':
      return t('stockPrepDialog.scopes.service')
    case 'pickerl':
      return t('stockPrepDialog.scopes.pickerl')
    case 'repairs':
      return t('stockPrepDialog.scopes.repairs')
  }
}

export function StockPrepDialog({ vehicle, open, onOpenChange }: StockPrepDialogProps) {
  const { t } = useTranslation('vehicleStock')
  const { t: tCommon } = useTranslation('common')
  const tScope = (scope: StockPrepScope) => scopeLabel(t, scope)
  const navigate = useNavigate()
  const createOrder = useCreateWorkshopOrder()
  const createTask = useCreateWorkshopTask()
  const session = useAuthSession()
  const pickerlAvailable = selectEffectiveCapabilities(session.data)?.pickerl57a === true
  const [form, setForm] = useState<StockPrepForm>(EMPTY_STOCK_PREP_FORM)
  const [now] = useState(() => new Date())
  const pending = createOrder.isPending || createTask.isPending
  const valid = isStockPrepFormValid(form, now)

  function toggleScope(scope: StockPrepScope, checked: boolean) {
    setForm((prev) => ({
      ...prev,
      scopes: checked ? [...prev.scopes, scope] : prev.scopes.filter((s) => s !== scope),
    }))
  }

  function handleOpenChange(next: boolean) {
    if (pending) return
    if (!next) setForm(EMPTY_STOCK_PREP_FORM)
    onOpenChange(next)
  }

  async function handleSubmit() {
    const payload = buildStockPrepPayload(vehicle, form, (budget) =>
      t('stockPrepDialog.budgetNote', { budget }),
    )
    let orderId: string
    try {
      orderId = (await createOrder.mutateAsync(payload)).id
    } catch (err) {
      toast.error(getErrorMessage(err, t('stockDetail.prepFailed')))
      return
    }
    const ordered = STOCK_PREP_SCOPES.filter((scope) => form.scopes.includes(scope))
    try {
      for (const scope of ordered) {
        await createTask.mutateAsync({
          orderId,
          title: tScope(scope),
          // AUT-3604: the §57a task records the new sticker when it is completed.
          isPickerl: scope === 'pickerl' && pickerlAvailable,
        })
      }
    } catch {
      toast.error(t('stockPrepDialog.tasksFailed'))
    }
    setForm(EMPTY_STOCK_PREP_FORM)
    onOpenChange(false)
    navigate(`/workshop/orders/${orderId}`)
  }

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('stockPrepDialog.title')}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-4 py-2">
          <fieldset className="grid gap-1">
            <legend className="mb-1 text-sm font-medium">{t('stockPrepDialog.scope')}</legend>
            {STOCK_PREP_SCOPES.map((scope) => (
              <div key={scope} className="flex min-h-11 items-center gap-3">
                <Checkbox
                  id={`stock-prep-${scope}`}
                  checked={form.scopes.includes(scope)}
                  onCheckedChange={(checked) => toggleScope(scope, checked === true)}
                />
                <Label htmlFor={`stock-prep-${scope}`} className="flex-1 py-2">
                  {tScope(scope)}
                </Label>
              </div>
            ))}
          </fieldset>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="grid gap-2">
              <Label htmlFor="stock-prep-budget">{t('stockPrepDialog.budget')}</Label>
              <Input
                id="stock-prep-budget"
                type="number"
                inputMode="decimal"
                min={0}
                className="min-h-11"
                value={form.budget}
                onChange={(e) => setForm((prev) => ({ ...prev, budget: e.target.value }))}
              />
            </div>
            <div className="grid gap-2">
              <Label htmlFor="stock-prep-due">{t('stockPrepDialog.dueDate')}</Label>
              <DateField
                id="stock-prep-due"
                minDate={todayInputValue(now)}
                className="min-h-11"
                value={form.dueDate}
                onChange={(dueDate) => setForm((prev) => ({ ...prev, dueDate }))}
              />
            </div>
          </div>
          <div className="grid gap-2">
            <Label htmlFor="stock-prep-note">{t('stockPrepDialog.note')}</Label>
            <Input
              id="stock-prep-note"
              className="min-h-11"
              value={form.note}
              onChange={(e) => setForm((prev) => ({ ...prev, note: e.target.value }))}
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" className="max-sm:min-h-11" onClick={() => handleOpenChange(false)}>
            {tCommon('actions.cancel')}
          </Button>
          <Button className="max-sm:min-h-11" disabled={!valid || pending} onClick={guardDateSave(handleSubmit)}>
            {t('stockPrepDialog.submit')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

/** Opens the dialog from `?prep=1` (page button and Cmd+K) for vehicles that can be prepared. */
export function StockPrepHost({ vehicle }: { vehicle: Pick<VehicleStockDetailRecord, 'id' | 'mileage' | 'stock_status'> }) {
  const [searchParams, setSearchParams] = useSearchParams()
  if (!isVehicleStockSellable(vehicle)) return null
  return (
    <StockPrepDialog
      vehicle={vehicle}
      open={searchParams.has(STOCK_PREP_PARAM)}
      onOpenChange={(open) => {
        if (open) return
        const next = new URLSearchParams(searchParams)
        next.delete(STOCK_PREP_PARAM)
        setSearchParams(next, { replace: true })
      }}
    />
  )
}
