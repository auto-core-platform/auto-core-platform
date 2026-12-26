import { useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { Customer } from '@/api/types'
import {
  useSetVehicleOrderCustomer,
  useUploadVehicleOrderDocument,
  useWithdrawVehicleOrder,
  type VehicleOrder,
} from '@/api/vehicle-orders'
import { SubmitButtonPending } from '@/components/data-table/data-table-states'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import { Button } from '@/components/ui/button'
import { Checkbox } from '@/components/ui/checkbox'
import { DateField } from '@/components/ui/date-field'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Textarea } from '@/components/ui/textarea'
import { NumberField } from '@/components/vehicle-stock/NumberField'
import { INVALID_NUMBER } from '@/lib/number-field'
import { SellerSelect } from '@/pages/vehicle-stock/SellerSelect'
import { useSellerEmployees } from '@/pages/vehicle-stock/useVehicleSaleSeller'
import { saveAndClose } from './saveAndClose'

type DialogProps = { order: VehicleOrder; onClose: () => void }

/** The frame of the three dialogs: the reason why the button is disabled stands under it. */
function OrderDialog({
  title,
  testId,
  missing,
  pending,
  submitLabel,
  onSubmit,
  onClose,
  children,
}: {
  title: string
  testId: string
  missing: string | null
  pending: boolean
  submitLabel: string
  onSubmit: () => Promise<unknown>
  onClose: () => void
  children: ReactNode
}) {
  const { t } = useTranslation('vehicleStock')
  const hintId = useId()
  const submit = () => saveAndClose(onSubmit, onClose, t('orders.saveFailed'))
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent data-testid={testId}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
        </DialogHeader>
        <div className="space-y-3">{children}</div>
        <DialogFooter className="gap-2 max-sm:flex-col">
          <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={onClose}>
            {t('orders.keep')}
          </Button>
          <div className="flex flex-col gap-1 sm:items-end">
            <SubmitButtonPending
              pending={pending}
              label={submitLabel}
              className="max-sm:min-h-11"
              disabled={missing !== null}
              describedBy={disabledReasonDescribedBy(hintId, missing)}
              onClick={submit}
            />
            <DisabledReason id={hintId} reason={missing} />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function missingCustomerInput(customerId: string | null, price: string) {
  if (!customerId) return 'orders.customer.customerMissing' as const
  if (price === INVALID_NUMBER || !(Number(price) > 0)) return 'orders.customer.priceMissing' as const
  return null
}

/** A customer order keeps its customer; only a stock order offers the search. */
function CustomerField({
  order,
  value,
  onChange,
}: {
  order: VehicleOrder
  value: Customer | null
  onChange: (customer: Customer | null) => void
}) {
  const { t } = useTranslation('vehicleStock')
  const labelId = useId()
  return (
    <div className="space-y-1">
      <Label id={labelId} className={REQUIRED_LABEL_CLASS}>
        {t('orders.columns.customer')}
      </Label>
      {order.customer_id ? (
        <p>{order.customer_name}</p>
      ) : (
        <CustomerSearch value={value} onChange={onChange} labelledBy={labelId} />
      )}
    </div>
  )
}

/** Gives the order to a customer, or changes what was agreed. */
export function CustomerDialog({ order, onClose }: DialogProps) {
  const { t } = useTranslation('vehicleStock')
  const save = useSetVehicleOrderCustomer()
  const employees = useSellerEmployees()
  const [customer, setCustomer] = useState<Customer | null>(null)
  const [price, setPrice] = useState(order.agreed_price_gross ? String(Number(order.agreed_price_gross)) : '')
  const [sellerId, setSellerId] = useState(order.seller_employee_id)
  const [depositNote, setDepositNote] = useState(order.deposit_note ?? '')
  const priceId = useId()
  const noteId = useId()
  // Another customer only after the withdrawal of this one.
  const customerId = order.customer_id ?? customer?.id ?? null
  const missingKey = missingCustomerInput(customerId, price)
  return (
    <OrderDialog
      title={order.customer_id ? t('orders.customer.edit') : t('orders.customer.assign')}
      testId="vehicle-order-customer-dialog"
      missing={missingKey ? t(missingKey) : null}
      pending={save.isPending}
      submitLabel={t('orders.customer.save')}
      onClose={onClose}
      onSubmit={() =>
        save.mutateAsync({
          id: order.id,
          data: {
            customer_id: customerId ?? '',
            agreed_price_gross: Number(price),
            seller_employee_id: sellerId,
            deposit_note: depositNote.trim() || null,
          },
        })
      }
    >
      <CustomerField order={order} value={customer} onChange={setCustomer} />
      <div className="space-y-1">
        <Label htmlFor={priceId} className={REQUIRED_LABEL_CLASS}>
          {t('orders.customer.price')}
        </Label>
        <NumberField
          id={priceId}
          kind="amount"
          aria-required
          // The customer signed the price; "Bestellung ändern" opens it.
          readOnly={order.signature_state === 'SIGNED'}
          className="read-only:bg-muted max-sm:min-h-11"
          value={price}
          onValueChange={setPrice}
        />
      </div>
      <div className="space-y-1">
        <div className="text-sm font-medium">{t('orders.customer.seller')}</div>
        <SellerSelect
          employees={employees}
          value={sellerId}
          onChange={setSellerId}
          label={t('orders.customer.seller')}
          emptyLabel={t('orders.customer.noSeller')}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={noteId}>{t('orders.customer.depositNote')}</Label>
        <Textarea
          id={noteId}
          rows={2}
          maxLength={500}
          value={depositNote}
          onChange={(event) => setDepositNote(event.target.value)}
        />
      </div>
    </OrderDialog>
  )
}

export function UploadDialog({ order, onClose }: DialogProps) {
  const { t } = useTranslation('vehicleStock')
  const upload = useUploadVehicleOrderDocument()
  const [file, setFile] = useState<File | null>(null)
  const [signedOn, setSignedOn] = useState('')
  const fileId = useId()
  const dateId = useId()
  const missing = !file
    ? t('orders.customer.fileMissing')
    : !signedOn
      ? t('orders.customer.signedOnMissing')
      : null
  return (
    <OrderDialog
      title={t('orders.customer.upload')}
      testId="vehicle-order-upload-dialog"
      missing={missing}
      pending={upload.isPending}
      submitLabel={t('orders.customer.save')}
      onClose={onClose}
      onSubmit={async () => {
        if (file) await upload.mutateAsync({ id: order.id, file, signedOn })
      }}
    >
      <div className="space-y-1">
        <Label htmlFor={fileId} className={REQUIRED_LABEL_CLASS}>
          {t('orders.customer.file')}
        </Label>
        <Input
          id={fileId}
          type="file"
          accept="application/pdf"
          aria-required
          className="max-sm:min-h-11"
          onChange={(event) => setFile(event.target.files?.[0] ?? null)}
        />
      </div>
      <div className="space-y-1">
        <Label htmlFor={dateId} className={REQUIRED_LABEL_CLASS}>
          {t('orders.customer.signedOn')}
        </Label>
        <DateField id={dateId} required value={signedOn} onChange={setSignedOn} />
      </div>
    </OrderDialog>
  )
}

export function WithdrawDialog({ order, onClose }: DialogProps) {
  const { t } = useTranslation('vehicleStock')
  const withdraw = useWithdrawVehicleOrder()
  const [reason, setReason] = useState('')
  const [checked, setChecked] = useState(false)
  const reasonId = useId()
  const checkId = useId()
  const missing = !reason.trim()
    ? t('orders.customer.reasonMissing')
    : order.deposit_note && !checked
      ? t('orders.customer.depositUnchecked')
      : null
  return (
    <OrderDialog
      title={t('orders.customer.withdraw')}
      testId="vehicle-order-withdraw-dialog"
      missing={missing}
      pending={withdraw.isPending}
      submitLabel={t('orders.customer.withdrawSubmit')}
      onClose={onClose}
      onSubmit={() =>
        withdraw.mutateAsync({
          id: order.id,
          reason: reason.trim(),
          depositChecked: order.deposit_note ? checked : undefined,
        })
      }
    >
      <p className="text-sm text-muted-foreground">{t('orders.customer.withdrawDescription')}</p>
      <div className="space-y-1">
        <Label htmlFor={reasonId} className={REQUIRED_LABEL_CLASS}>
          {t('orders.customer.reason')}
        </Label>
        <Textarea
          id={reasonId}
          rows={2}
          maxLength={500}
          aria-required
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </div>
      {order.deposit_note ? (
        <div className="space-y-1">
          <p className="break-words text-sm">{t('orders.customer.notedDeposit', { note: order.deposit_note })}</p>
          <label htmlFor={checkId} className="flex min-h-11 items-center gap-2 text-sm">
            <Checkbox id={checkId} checked={checked} onCheckedChange={(value) => setChecked(value === true)} />
            {t('orders.customer.depositChecked')}
          </label>
        </div>
      ) : null}
    </OrderDialog>
  )
}
