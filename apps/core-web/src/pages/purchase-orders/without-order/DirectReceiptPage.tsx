import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { useVendors } from '@/api/vendors'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { DateField } from '@/components/ui/date-field'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Skeleton } from '@/components/ui/skeleton'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { OtherBrandDialog } from '@/features/vendor-brand/OtherBrandDialog'
import { todayInputValue } from '@/lib/date-utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { PHONE_TOUCH_CONTROLS } from '@/lib/touch-targets'
import { cn } from '@/lib/utils'
import { PurchaseOrderVendorPicker } from '../PurchaseOrderVendorPicker'
import { ReceiveWarehouseSelect } from '../ReceiveWarehouseSelect'
import { DirectReceiptLines } from './DirectReceiptLines'
import { DirectReceiptMatchDialog } from './DirectReceiptMatchDialog'
import { JobPicker } from './JobPicker'
import { useDirectReceiptForm, type DirectReceiptForm } from './useDirectReceiptForm'

function SupplierSection({ form }: { form: DirectReceiptForm }) {
  const { t } = useTranslation('finance')
  const { data, isLoading } = useVendors()
  const vendors = data?.data ?? []
  const selected = vendors.find((vendor) => vendor.id === form.vendorId)

  return (
    <div className="space-y-2">
      <p className={`text-sm font-medium ${REQUIRED_LABEL_CLASS}`}>{t('purchaseOrders.withoutOrder.vendor')}</p>
      {isLoading ? (
        <Skeleton className="h-11 w-full" />
      ) : (
        <PurchaseOrderVendorPicker
          vendors={vendors}
          selectedVendorId={form.vendorId}
          onPick={form.pickVendor}
          disabled={form.isBusy}
        />
      )}
      {selected ? (
        <p className="break-words text-sm font-medium" data-testid="direct-vendor">
          {t('purchaseOrders.create.selectedVendor', { name: selected.name })}
        </p>
      ) : null}
    </div>
  )
}

/** AUT-4595 "Ware ohne Bestellung": goods picked up with only a delivery note, booked in one page. */
export default function DirectReceiptPage() {
  const { t } = useTranslation('finance')
  useEffect(() => {
    void ensureNamespaceLoaded('finance')
  }, [])
  const [searchParams] = useSearchParams()
  const form = useDirectReceiptForm()
  const reason = form.reason ? t(`purchaseOrders.withoutOrder.reason.${form.reason}`) : null

  return (
    <div className={cn('mx-auto w-full max-w-2xl space-y-6', PHONE_TOUCH_CONTROLS)}>
      <PageHeader title={t('purchaseOrders.withoutOrder.title')} />
      <SupplierSection form={form} />
      <div className="grid gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="direct-delivery-note" className={REQUIRED_LABEL_CLASS}>
            {t('purchaseOrders.withoutOrder.deliveryNote')}
          </Label>
          <Input
            id="direct-delivery-note"
            className="max-sm:min-h-11"
            aria-required="true"
            maxLength={100}
            value={form.deliveryNoteNumber}
            onChange={(event) => form.setDeliveryNoteNumber(event.target.value)}
          />
        </div>
        <div className="space-y-2">
          <Label htmlFor="direct-received-on">{t('purchaseOrders.withoutOrder.date')}</Label>
          <DateField id="direct-received-on" value={form.receivedOn} maxDate={todayInputValue()} onChange={form.setReceivedOn} />
        </div>
      </div>
      <JobPicker job={form.job} onChange={form.setJob} presetId={searchParams.get('workshopOrderId') ?? ''} />
      <DirectReceiptLines form={form} />
      <ReceiveWarehouseSelect
        warehouses={form.warehouse.warehouses}
        value={form.warehouse.warehouseId}
        onChange={form.warehouse.setWarehouseId}
      />
      <div className="space-y-1">
        <Button
          type="button"
          data-action-id={ENTITY_ACTION_IDS.purchaseOrderReceiveWithoutOrder}
          className="w-full max-sm:min-h-11 sm:w-auto"
          disabled={Boolean(form.reason) || form.isBusy}
          aria-describedby={disabledReasonDescribedBy('direct-submit-reason', reason)}
          onClick={form.submit}
        >
          {t('purchaseOrders.withoutOrder.submit')}
        </Button>
        <DisabledReason id="direct-submit-reason" reason={reason} />
      </div>
      <OtherBrandDialog brand={form.otherBrand} actionId={ENTITY_ACTION_IDS.purchaseOrderReceiveWithoutOrder} />
      {form.match ? (
        <DirectReceiptMatchDialog
          match={form.match}
          lines={form.lines}
          job={form.job}
          isBusy={form.isBusy}
          onClose={form.closeMatch}
          onBook={form.book}
        />
      ) : null}
    </div>
  )
}
