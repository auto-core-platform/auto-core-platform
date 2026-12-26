import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useVendors } from '@/api/vendors'
import { useRecordClaimRefund, useUpdateTransportClaim, type TransportClaim } from '@/api/vehicle-arrival'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { guardDateSave } from '@/components/ui/date-guard'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { todayInputValue } from '@/lib/date-utils'
import { getErrorMessage } from '@/lib/error-utils'
import { buildClaimUpdate, claimFieldErrors, claimFormOf, parseAmount, type ClaimForm } from './claim-form'
import { cn } from '@/lib/utils'
import { mobileNativeSelectClass } from '@/lib/mobile-field-text'

function TextRow({ id, label, value, onChange, decimal, error }: { id: string; label: string; value: string; onChange: (value: string) => void; decimal?: boolean; error?: string }) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        className="min-h-11"
        inputMode={decimal ? 'decimal' : undefined}
        value={value}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : undefined}
        onChange={(event) => onChange(event.target.value)}
      />
      {error && (
        <p id={`${id}-error`} role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}

function DateRow({ id, label, value, onChange }: { id: string; label: string; value: string; onChange: (value: string) => void }) {
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <DateField id={id} className="min-h-11" value={value} onChange={onChange} />
    </div>
  )
}

export function ClaimEditDialog({ claim, onClose }: { claim: TransportClaim; onClose: () => void }) {
  const { t } = useTranslation('vehicleStock')
  const { t: tCommon } = useTranslation('common')
  const update = useUpdateTransportClaim()
  const { data: vendors } = useVendors()
  const [form, setForm] = useState<ClaimForm>(() => claimFormOf(claim))
  const set = <K extends keyof ClaimForm>(key: K, value: ClaimForm[K]) => setForm((current) => ({ ...current, [key]: value }))

  const invalid = claimFieldErrors(form)
  const reason = invalid.expected || invalid.days ? t('arrival.claims.checkInputs') : undefined

  function chooseCarrier(vendorId: string) {
    const known = vendorId === claim.vendor_id ? claim.vendor : vendors?.data?.find((vendor) => vendor.id === vendorId)
    const days = known?.claim_follow_up_days?.toString() ?? ''
    setForm((current) => ({ ...current, vendorId, days, carrierDays: days }))
  }

  async function save() {
    if (reason) return
    try {
      await update.mutateAsync({ claimId: claim.id, input: buildClaimUpdate(claim, form) })
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error, t('arrival.saveFailed')))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('arrival.claims.edit')}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-3">
          {claim.against === 'CARRIER' && (
            <div className="grid gap-2">
              <Label htmlFor="claim-carrier">{t('arrival.carrier')}</Label>
              <select
                id="claim-carrier"
                className={cn(mobileNativeSelectClass, 'min-h-11')}
                value={form.vendorId}
                onChange={(event) => chooseCarrier(event.target.value)}
              >
                <option value="">{t('arrival.noCarrier')}</option>
                {claim.vendor && !vendors?.data?.some((vendor) => vendor.id === claim.vendor_id) && (
                  <option value={claim.vendor.id}>{claim.vendor.name}</option>
                )}
                {vendors?.data?.map((vendor) => (
                  <option key={vendor.id} value={vendor.id}>
                    {vendor.name}
                  </option>
                ))}
              </select>
              <TextRow id="claim-days" label={t('arrival.claims.days')} value={form.days} onChange={(value) => set('days', value)} decimal error={invalid.days ? t('arrival.claims.daysInvalid') : undefined} />
            </div>
          )}
          <DateRow id="claim-reported" label={t('arrival.claims.reportedOn')} value={form.reportedOn} onChange={(value) => set('reportedOn', value)} />
          <TextRow id="claim-number" label={t('arrival.claims.number')} value={form.number} onChange={(value) => set('number', value)} />
          <TextRow id="claim-expected" label={t('arrival.claims.expected')} value={form.expected} onChange={(value) => set('expected', value)} decimal error={invalid.expected ? t('arrival.claims.amountInvalid') : undefined} />
          <DateRow id="claim-follow-up" label={t('arrival.claims.followUp')} value={form.followUp} onChange={(value) => set('followUp', value)} />
          <div className="flex min-h-11 items-center gap-3">
            <input
              type="checkbox"
              className="size-5 shrink-0 accent-primary"
              id="claim-closed"
              checked={form.closed}
              onChange={(event) => set('closed', event.target.checked)}
            />
            <Label htmlFor="claim-closed" className="flex-1 py-2">
              {t('arrival.claims.closed')}
            </Label>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" className="max-sm:min-h-11" data-action-exempt="ui-state" onClick={onClose}>
            {tCommon('actions.cancel')}
          </Button>
          <Button
            className="max-sm:min-h-11"
            disabled={update.isPending || Boolean(reason)}
            aria-describedby={disabledReasonDescribedBy('claim-reason', reason)}
            onClick={guardDateSave(save)}
          >
            {tCommon('actions.save')}
          </Button>
        </DialogFooter>
        <DisabledReason id="claim-reason" reason={reason} className="sm:text-right" />
      </DialogContent>
    </Dialog>
  )
}

export function ClaimRefundDialog({ claim, onClose }: { claim: TransportClaim; onClose: () => void }) {
  const { t } = useTranslation('vehicleStock')
  const { t: tCommon } = useTranslation('common')
  const record = useRecordClaimRefund()
  const [amount, setAmount] = useState('')
  const [receivedOn, setReceivedOn] = useState(() => todayInputValue())
  const parsed = parseAmount(amount)
  const valid = parsed !== null && parsed > 0 && receivedOn !== ''

  const reason = valid ? undefined : t('arrival.claims.refundBlocked')

  async function save() {
    if (!valid) return
    try {
      await record.mutateAsync({ claimId: claim.id, amount: parsed, receivedOn })
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error, t('arrival.saveFailed')))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('arrival.claims.refund')}</DialogTitle>
        </DialogHeader>
        <div className="grid gap-3">
          <TextRow id="refund-amount" label={t('arrival.claims.amount')} value={amount} onChange={setAmount} decimal />
          <DateRow id="refund-date" label={t('arrival.claims.receivedOn')} value={receivedOn} onChange={setReceivedOn} />
        </div>
        <DialogFooter>
          <Button variant="outline" className="max-sm:min-h-11" data-action-exempt="ui-state" onClick={onClose}>
            {tCommon('actions.cancel')}
          </Button>
          <Button className="max-sm:min-h-11" disabled={!valid || record.isPending} aria-describedby={disabledReasonDescribedBy('refund-reason', reason)} onClick={guardDateSave(save)}>
            {tCommon('actions.save')}
          </Button>
        </DialogFooter>
        <DisabledReason id="refund-reason" reason={reason} className="sm:text-right" />
      </DialogContent>
    </Dialog>
  )
}
