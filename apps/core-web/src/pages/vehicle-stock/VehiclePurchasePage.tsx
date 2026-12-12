import { PageHeader } from '@/components/layout/PageHeader'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { ArrowLeft } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { StatusBadge } from '@/components/status/StatusBadge'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import { usePurchaseVendors } from './use-purchase-vendors'
import {
  useCreateVehiclePurchase,
  useUpdateVehiclePurchase,
  useVehiclePurchase,
  type CreateVehiclePurchaseInput,
} from '@/api/vehicle-stock'
import type { Customer } from '@/api/types'
import { executeEntityAction } from '@/features/actions/entity-action'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { createVehiclePurchaseActions } from '@/features/actions/vehicle-stock-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { normalizeApiError } from '@/api/api-error'
import { StockDataDiffDialog } from './StockDataDiffDialog'
import { PurchaseVehicleLookup } from './PurchaseVehicleLookup'
import { PurchaseYearField } from './PurchaseYearField'
import {
  PurchaseRegistrationFields,
  emptyRegistration,
  registrationFromExisting,
  registrationToPayload,
  type PurchaseRegistrationForm,
} from './PurchaseRegistrationFields'
import { PurchaseFieldError } from './PurchaseFieldError'
import {
  purchaseFieldA11y,
  toPurchaseIdentity,
  validatePurchaseIdentity,
} from './purchase-validation'
import { PurchaseLeaveDialog, usePurchaseLeaveGuard } from './use-purchase-leave-guard'
import { usePurchaseRequiredState } from './use-purchase-required-state'
import { PurchaseMissingHint, PurchaseReceiveAction } from './PurchaseReceiveAction'
import { PurchaseVinField, usePurchaseVinInStock } from './PurchaseVinField'
import { useReceiveWithStockDiff } from './useReceiveWithStockDiff'

const AUTO_SAVE_DEBOUNCE_MS = 750

type PurchaseForm = PurchaseRegistrationForm & {
  seller_type: 'VENDOR' | 'CUSTOMER'
  vendor_id: string
  customer_id: string
  vin: string
  make: string
  model: string
  year: string
  plate: string
  color: string
  mileage: string
  purchase_price: string
}

const emptyForm: PurchaseForm = {
  seller_type: 'VENDOR',
  vendor_id: '',
  customer_id: '',
  vin: '',
  make: '',
  model: '',
  year: '',
  plate: '',
  color: '',
  mileage: '',
  purchase_price: '',
  ...emptyRegistration,
}

function toPayload(form: PurchaseForm): CreateVehiclePurchaseInput | null {
  const year = Number(form.year)
  const purchase_price = Number(form.purchase_price)
  const identity = toPurchaseIdentity(form)
  if (!identity || !year || !purchase_price) {
    return null
  }
  if (form.seller_type === 'VENDOR' && !form.vendor_id) return null
  if (form.seller_type === 'CUSTOMER' && !form.customer_id) return null
  return {
    seller_type: form.seller_type,
    vendor_id: form.seller_type === 'VENDOR' ? form.vendor_id : undefined,
    customer_id: form.seller_type === 'CUSTOMER' ? form.customer_id : undefined,
    ...identity,
    year,
    plate: form.plate || undefined,
    color: form.color || undefined,
    mileage: form.mileage ? Number(form.mileage) : undefined,
    purchase_price,
    ...registrationToPayload(form),
  }
}

type ExistingVehiclePurchase = NonNullable<ReturnType<typeof useVehiclePurchase>['data']>

function buildPurchaseFormFromExisting(existing: ExistingVehiclePurchase): PurchaseForm {
  return {
    seller_type: existing.seller_type,
    vendor_id: existing.vendor_id ?? '',
    customer_id: existing.customer_id ?? '',
    vin: existing.vin,
    make: existing.make,
    model: existing.model,
    year: String(existing.year),
    plate: existing.plate ?? '',
    color: existing.color ?? '',
    mileage: existing.mileage != null ? String(existing.mileage) : '',
    purchase_price: String(existing.purchase_price),
    ...registrationFromExisting(existing),
  }
}

function buildCustomerFromExisting(existing: ExistingVehiclePurchase): Customer | null {
  if (!existing.customer) return null
  return {
    id: existing.customer.id,
    type: existing.customer.type,
    first_name: existing.customer.first_name,
    last_name: existing.customer.last_name,
    company_name: existing.customer.company_name ?? undefined,
    email: existing.customer.email ?? '',
  }
}

export default function VehiclePurchasePage() {
  const { t } = useTranslation('vehicleStock')
  useEffect(() => {
    void ensureNamespaceLoaded('vehicleStock')
  }, [])
  const { id = 'new' } = useParams()
  const navigate = useNavigate()
  const isNew = id === 'new'
  const { data: existing } = useVehiclePurchase(id)
  const { mutateAsync: createPurchase } = useCreateVehiclePurchase()
  const [purchaseId, setPurchaseId] = useState(isNew ? '' : id)
  const { mutateAsync: updatePurchase } = useUpdateVehiclePurchase(purchaseId)
  const [form, setForm] = useState<PurchaseForm>(emptyForm)
  const { vehicleId: vinInStockId, checkVin, learnFromError } = usePurchaseVinInStock(form.vin)
  const { receive, stockDiffs, dismissStockDiffs } = useReceiveWithStockDiff(purchaseId, learnFromError)
  const vendors = usePurchaseVendors(form.vendor_id)
  const [customer, setCustomer] = useState<Customer | null>(null)
  const [priceError, setPriceError] = useState<string | null>(null)
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const lastSavedSerialized = useRef<string | null>(null)

  useEffect(() => {
    if (!existing) return
    const nextForm = buildPurchaseFormFromExisting(existing)
    setPurchaseId(existing.id)
    setForm(nextForm)
    lastSavedSerialized.current = JSON.stringify(toPayload(nextForm))
    const nextCustomer = buildCustomerFromExisting(existing)
    if (nextCustomer) {
      setCustomer(nextCustomer)
    }
  }, [existing])

  const payload = useMemo(() => toPayload(form), [form])
  const identityErrors = useMemo(() => validatePurchaseIdentity(form), [form])
  const isDraft = !existing || existing.status === 'DRAFT'
  const { missingHint, hasUnsaved } = usePurchaseRequiredState(
    form,
    emptyForm,
    isDraft,
    saveStatus,
    !payload || Boolean(vinInStockId),
  )
  const leaveGuard = usePurchaseLeaveGuard(hasUnsaved)

  useEffect(() => {
    if (!isDraft || !payload || vinInStockId) return
    const serialized = JSON.stringify(payload)
    if (serialized === lastSavedSerialized.current) return
    const handle = window.setTimeout(() => {
      void (async () => {
        setSaveStatus('saving')
        try {
          if (await checkVin()) {
            setSaveStatus('idle')
            return
          }
          if (!purchaseId) {
            const created = await createPurchase(payload)
            setPurchaseId(created.id)
            lastSavedSerialized.current = serialized
            navigate(`/vehicle-stock/purchases/${created.id}`, { replace: true })
          } else {
            await updatePurchase(payload)
            lastSavedSerialized.current = serialized
          }
          setSaveStatus('saved')
        } catch (error) {
          if (learnFromError(error)) {
            setSaveStatus('idle')
          } else {
            setSaveStatus('error')
            const message = getErrorMessage(error, t('purchase.saveFailed'))
            const atPrice = normalizeApiError(error)?.violations.some((v) => v.field === 'purchase_price')
            if (atPrice) setPriceError(message)
            else toast.error(message)
          }
        }
      })()
    }, AUTO_SAVE_DEBOUNCE_MS)
    return () => window.clearTimeout(handle)
  }, [payload, isDraft, purchaseId, navigate, createPurchase, updatePurchase, checkVin, learnFromError, vinInStockId, t])

  const access = useActionAccess()
  const purchaseActions = useMemo(() => createVehiclePurchaseActions(t), [t])

  const purchaseRecord = useMemo(
    () => ({ id: purchaseId, isDraft: isDraft && !vinInStockId }),
    [isDraft, purchaseId, vinInStockId],
  )
  const purchaseRunContext = useMemo(() => ({ navigate, receive }), [navigate, receive])
  const publishedActions = useMemo(
    () => (purchaseId ? [purchaseActions.back, purchaseActions.receive] : []),
    [purchaseActions.back, purchaseActions.receive, purchaseId],
  )
  usePublishCurrentRecordActions(
    'vehicle_purchase',
    purchaseRecord,
    publishedActions,
    purchaseRunContext,
    access,
    t('purchase.title'),
  )

  return (
    <div className="space-y-6">
      <PageHeader
        className="mb-0"
        leading={
          <Button
            variant="ghost"
            size="icon"
            className="max-sm:min-h-11 max-sm:min-w-11"
            aria-label={t('purchase.backAria')}
            data-action-id={purchaseActions.back.id}
            onClick={() =>
              leaveGuard.leave(() => executeEntityAction(purchaseActions.back, purchaseRecord, purchaseRunContext))
            }
          >
            <ArrowLeft className="h-4 w-4" />
          </Button>
        }
        title={t('purchase.title')}
        description={
          <span className="flex flex-wrap items-center gap-2">
            {/* text-base keeps the subtitle at its former size; PageHeader descriptions default to text-sm. */}
            <span className="text-base">{t('purchase.description')}</span>
            {existing ? <StatusBadge status={existing.status} /> : null}
          </span>
        }
        actions={
          <>
            {saveStatus === 'saving' && <span className="text-sm text-muted-foreground">{t('shared.saving')}</span>}
            {saveStatus === 'saved' && <span className="text-sm text-success">{t('shared.saved')}</span>}
            {saveStatus === 'error' && <span className="text-sm text-destructive">{t('shared.saveFailed')}</span>}
            <PurchaseReceiveAction
              action={purchaseActions.receive}
              record={purchaseRecord}
              runContext={purchaseRunContext}
              access={access}
              missingHint={missingHint}
            />
          </>
        }
      />

      <PurchaseMissingHint hint={missingHint} />

      <div className="grid gap-4 md:grid-cols-2">
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">{t('purchase.sellerType')}</span>
          <select
            className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-base md:text-sm"
            disabled={!isDraft}
            value={form.seller_type}
            onChange={(event) =>
              setForm((current) => ({ ...current, seller_type: event.target.value as PurchaseForm['seller_type'] }))
            }
          >
            <option value="VENDOR">{t('purchase.sellerVendor')}</option>
            <option value="CUSTOMER">{t('purchase.sellerCustomer')}</option>
          </select>
        </label>
        {form.seller_type === 'VENDOR' ? (
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">{t('purchase.vendor')} *</span>
            <select
              className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-base md:text-sm"
              disabled={!isDraft}
              aria-required="true"
              value={form.vendor_id}
              onChange={(event) =>
                setForm((current) => ({ ...current, vendor_id: event.target.value }))
              }
            >
              <option value="">{t('purchase.selectVendor')}</option>
              {vendors.map((vendor) => (
                <option key={vendor.id} value={vendor.id}>
                  {vendor.name}
                </option>
              ))}
            </select>
          </label>
        ) : (
          <div className="space-y-1 text-sm">
            <span className="text-muted-foreground">{t('purchase.privateSeller')} *</span>
            <CustomerSearch
              value={customer}
              onChange={(next) => {
                setCustomer(next)
                setForm((current) => ({ ...current, customer_id: next?.id ?? '' }))
              }}
            />
          </div>
        )}
        <PurchaseVehicleLookup form={form} setForm={setForm} customer={customer} disabled={!isDraft} autofill={isNew} />
        <PurchaseVinField
          value={form.vin}
          disabled={!isDraft}
          vehicleId={vinInStockId}
          onChange={(vin) => setForm((current) => ({ ...current, vin }))}
          onBlur={() => void checkVin()}
          errors={identityErrors}
        />
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">{t('purchase.make')} *</span>
          <Input
            disabled={!isDraft}
            aria-required="true"
            {...purchaseFieldA11y(identityErrors, 'make')}
            value={form.make}
            onChange={(event) => setForm((current) => ({ ...current, make: event.target.value }))}
          />
          <PurchaseFieldError field="make" errors={identityErrors} />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">{t('purchase.model')} *</span>
          <Input
            disabled={!isDraft}
            aria-required="true"
            {...purchaseFieldA11y(identityErrors, 'model')}
            value={form.model}
            onChange={(event) => setForm((current) => ({ ...current, model: event.target.value }))}
          />
          <PurchaseFieldError field="model" errors={identityErrors} />
        </label>
        <PurchaseYearField
          form={form}
          disabled={!isDraft}
          error={identityErrors}
          onChange={(year) => setForm((current) => ({ ...current, year }))}
        />
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">{t('purchase.plate')}</span>
          <Input
            disabled={!isDraft}
            value={form.plate}
            onChange={(event) => setForm((current) => ({ ...current, plate: event.target.value }))}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">{t('purchase.color')}</span>
          <Input
            disabled={!isDraft}
            value={form.color}
            onChange={(event) => setForm((current) => ({ ...current, color: event.target.value }))}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">{t('purchase.mileage')}</span>
          <Input
            disabled={!isDraft}
            type="number"
            value={form.mileage}
            onChange={(event) => setForm((current) => ({ ...current, mileage: event.target.value }))}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">{t('purchase.purchasePrice')} *</span>
          <Input
            disabled={!isDraft}
            type="number"
            aria-required="true"
            value={form.purchase_price}
            aria-invalid={priceError ? true : undefined}
            aria-describedby={priceError ? 'purchase-price-invalid' : undefined}
            onChange={(event) => {
              setPriceError(null)
              setForm((current) => ({ ...current, purchase_price: event.target.value }))
            }}
          />
          {priceError && (
            <span id="purchase-price-invalid" role="alert" className="block text-sm text-destructive">
              {priceError}
            </span>
          )}
        </label>
        <PurchaseRegistrationFields
          form={form}
          disabled={!isDraft}
          onChange={(patch) => setForm((current) => ({ ...current, ...patch }))}
        />
      </div>
      <PurchaseLeaveDialog open={leaveGuard.dialogOpen} onCancel={leaveGuard.cancel} onDiscard={leaveGuard.discard} />
      <StockDataDiffDialog
        diffs={stockDiffs}
        onConfirm={() => void receive(purchaseId, true)}
        onCancel={dismissStockDiffs}
      />
    </div>
  )
}
