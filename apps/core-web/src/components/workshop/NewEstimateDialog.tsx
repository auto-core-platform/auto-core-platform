import { useState } from 'react'
import { useTranslation } from 'react-i18next'

import { EstimateCustomerPicker } from '@/components/workshop/EstimateCustomerPicker'
import { NewEstimateVehicleSelect } from '@/components/workshop/NewEstimateVehicleSelect'
import { useNewEstimateForm } from '@/components/workshop/use-new-estimate-form'
import { useNewEstimateTarget } from '@/components/workshop/use-new-estimate-target'
import { useSubmitNewEstimate } from '@/components/workshop/use-submit-new-estimate'
import { VehicleHolderHint } from '@/components/workshop/VehicleHolderHint'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import type { NewEstimatePrefill } from '@/features/workshop/new-estimate-prefill'

type NewEstimateDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  prefill: NewEstimatePrefill
}

export function NewEstimateDialog({ open, onOpenChange, prefill }: NewEstimateDialogProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      {open ? <NewEstimateDialogBody onOpenChange={onOpenChange} prefill={prefill} /> : null}
    </Dialog>
  )
}

function NewEstimateDialogBody({ onOpenChange, prefill }: Omit<NewEstimateDialogProps, 'open'>) {
  const { t } = useTranslation('workshop')
  const form = useNewEstimateForm(prefill)
  const { submit, error, isPending } = useSubmitNewEstimate(() => onOpenChange(false))
  const [requested, setRequested] = useState(true)
  const target = useNewEstimateTarget(form.customerId, form.vehicleId, isPending)

  return (
    <DialogContent className="sm:max-w-md" fullScreenOnPhone aria-describedby={undefined}>
      <DialogHeader>
        <DialogTitle>{t('estimateQuote.title')}</DialogTitle>
      </DialogHeader>
      <div className="space-y-4">
        <div className="space-y-1.5">
          <Label>{t('estimateQuote.customer')}</Label>
          <EstimateCustomerPicker
            customerId={form.customerId}
            customerName={form.customerName}
            emptyLabel={t('estimateQuote.customerPick')}
            onChange={form.pickCustomer}
          />
        </div>
        <NewEstimateVehicleSelect
          customerId={form.customerId}
          vehicles={form.vehicles}
          value={form.vehicleId}
          onChange={form.pickVehicle}
        />
        <VehicleHolderHint customerId={form.customerId} vehicleId={form.vehicleId} />
        <div className="flex items-center gap-2">
          <Checkbox
            id="estimate-requested-by-customer"
            checked={requested}
            onCheckedChange={(checked) => setRequested(checked === true)}
          />
          <Label htmlFor="estimate-requested-by-customer" className="flex min-h-11 flex-1 items-center">{t('estimateQuote.requestedByCustomer')}</Label>
        </div>
        <p className="text-sm text-muted-foreground" aria-live="polite">
          {target.hint}
        </p>
        {error ? (
          <p role="alert" className="text-sm text-destructive">
            {error}
          </p>
        ) : null}
      </div>
      <DialogFooter className="gap-2 max-sm:flex-col-reverse">
        <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={() => onOpenChange(false)}>
          {t('estimateQuote.cancel')}
        </Button>
        <div className="flex flex-col gap-1">
          <Button
            className="max-sm:min-h-11"
            disabled={!form.customerId || !form.vehicleId || isPending || target.checking || Boolean(target.blockedReason)}
            aria-describedby={disabledReasonDescribedBy('new-estimate-blocked', target.blockedReason)}
            onClick={() => void submit({ customerId: form.customerId, vehicleId: form.vehicleId, requested_by_customer: requested })}
          >
            {isPending ? t('estimateQuote.submitting') : target.submitLabel}
          </Button>
          <DisabledReason id="new-estimate-blocked" reason={target.blockedReason} />
        </div>
      </DialogFooter>
    </DialogContent>
  )
}
