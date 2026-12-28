import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router-dom'
import { toast } from 'sonner'

import { useCopyEstimate, type CopyWorkshopEstimateResult } from '@/api/workshop-estimate-draft'
import { useWorkshopEstimateQuoteTarget } from '@/api/workshop-estimates'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { EstimateCustomerPicker } from '@/components/workshop/EstimateCustomerPicker'
import type { EstimateDialogTarget } from '@/components/workshop/DiscardEstimateDialog'
import { NewEstimateVehicleSelect } from '@/components/workshop/NewEstimateVehicleSelect'
import { useNewEstimateForm } from '@/components/workshop/use-new-estimate-form'
import { newEstimateOrderPath } from '@/features/workshop/new-estimate-prefill'
import { formatEstimateMoney } from '@/features/workshop/workshop-estimate-decision'
import { getErrorMessage } from '@/lib/error-utils'

const NO_PREFILL = {}

/** Why this customer and vehicle cannot take a copy, or an empty string. */
function useBlockedReason(customerId: string, vehicleId: string, submitting: boolean): string {
  const { t } = useTranslation('workshop')
  const { data } = useWorkshopEstimateQuoteTarget(customerId, vehicleId, !submitting)
  if (data?.target === 'EXISTING_ESTIMATE') return t('estimateCopy.hasEstimate', { number: data.estimateNumber })
  if (data?.target === 'ORDER_CONFLICT') return t('estimateQuote.orderConflict', { order: data.orderNumber })
  return ''
}

/** AUT-3893: "Für anderes Fahrzeug kopieren". Changed prices are listed before the new order opens. */
export function CopyEstimateDialog({ target, onClose }: { target: EstimateDialogTarget; onClose: () => void }) {
  const { t } = useTranslation('workshop')
  const [copied, setCopied] = useState<CopyWorkshopEstimateResult | null>(null)
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="sm:max-w-md" fullScreenOnPhone aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{t('estimateCopy.title', { number: target.estimate_number })}</DialogTitle>
        </DialogHeader>
        {copied ? (
          <ChangedPrices copied={copied} onClose={onClose} />
        ) : (
          <CopyForm versionId={target.version_id} onCopied={setCopied} onClose={onClose} />
        )}
      </DialogContent>
    </Dialog>
  )
}

function useOpenCopy(onClose: () => void) {
  const navigate = useNavigate()
  return (copied: CopyWorkshopEstimateResult) => {
    onClose()
    navigate(newEstimateOrderPath(copied.orderId, undefined, copied.version))
  }
}

function CopyForm({
  versionId,
  onCopied,
  onClose,
}: {
  versionId: string
  onCopied: (result: CopyWorkshopEstimateResult) => void
  onClose: () => void
}) {
  const { t } = useTranslation('workshop')
  const form = useNewEstimateForm(NO_PREFILL)
  const copy = useCopyEstimate()
  const open = useOpenCopy(onClose)
  const targetBlocked = useBlockedReason(form.customerId, form.vehicleId, copy.isPending)
  const blocked = form.customerId && form.vehicleId ? targetBlocked : t('estimateCopy.pickTarget')

  const submit = () =>
    copy.mutate(
      { versionId, customerId: form.customerId, vehicleId: form.vehicleId },
      {
        onSuccess: (result) => {
          toast.success(t('estimateQuote.created', { number: result.estimateNumber }))
          if (result.priceChanges.length > 0) onCopied(result)
          else open(result)
        },
      },
    )

  return (
    <>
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
        {copy.error ? (
          <p role="alert" className="text-sm text-destructive">
            {getErrorMessage(copy.error, t('estimateCopy.failed'))}
          </p>
        ) : null}
      </div>
      <DialogFooter className="gap-2 max-sm:flex-col-reverse">
        <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={onClose}>
          {t('estimateQuote.cancel')}
        </Button>
        <div className="flex flex-col gap-1">
          <Button
            type="button"
            className="max-sm:min-h-11"
            disabled={copy.isPending || Boolean(blocked)}
            aria-describedby={disabledReasonDescribedBy('copy-estimate-blocked', blocked)}
            onClick={submit}
          >
            {copy.isPending ? t('estimateQuote.submitting') : t('estimateCopy.submit')}
          </Button>
          <DisabledReason id="copy-estimate-blocked" reason={blocked} />
        </div>
      </DialogFooter>
    </>
  )
}

function ChangedPrices({ copied, onClose }: { copied: CopyWorkshopEstimateResult; onClose: () => void }) {
  const { t } = useTranslation('workshop')
  const open = useOpenCopy(onClose)
  return (
    <>
      <div className="space-y-2" data-testid="estimate-copy-price-changes">
        <p className="text-sm text-warning">{t('estimateCopy.pricesChanged', { count: copied.priceChanges.length })}</p>
        <ul className="divide-y rounded-md border text-sm">
          {copied.priceChanges.map((change, index) => (
            <li key={index} className="flex flex-wrap justify-between gap-2 p-2">
              <span className="min-w-0 break-words">{change.description}</span>
              <span className="tabular-nums">
                {t('estimateCopy.priceFromTo', {
                  from: formatEstimateMoney(change.previousUnitPrice),
                  to: formatEstimateMoney(change.unitPrice),
                })}
              </span>
            </li>
          ))}
        </ul>
      </div>
      <DialogFooter>
        <Button type="button" className="max-sm:min-h-11" onClick={() => open(copied)}>
          {t('estimateCopy.open', { number: copied.estimateNumber })}
        </Button>
      </DialogFooter>
    </>
  )
}
