import { PageHeader } from '@/components/layout/PageHeader'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useGuardedNavigate } from '@/hooks/useGuardedNavigate'
import { useTranslation } from 'react-i18next'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { ArrowLeft } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { NumberField } from '@/components/vehicle-stock/NumberField'
import { StatusBadge } from '@/components/status/StatusBadge'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import { PurchaseVendorPicker } from './PurchaseVendorPicker'
import {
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
import { PurchasePriceField } from './PurchasePriceField'
import { ContainedNovaField } from './ContainedNovaField'
import { containedNovaFromExisting, containedNovaToPayload } from './contained-nova'
import {
  PurchaseRegistrationFields,
  emptyRegistration,
  registrationFromExisting,
  registrationToPayload,
  type PurchaseRegistrationForm,
} from './PurchaseRegistrationFields'
import { PurchaseFieldError } from './PurchaseFieldError'
import {
  hasInvalidPurchaseNumber,
  purchaseFieldA11y,
  toPurchaseIdentity,
  validatePurchaseIdentity,
} from './purchase-validation'
import { PurchaseLeaveDialog } from './use-purchase-leave-guard'
import { usePurchaseRequiredState } from './use-purchase-required-state'
import { PurchaseMissingHint, PurchaseReceiveAction } from './PurchaseReceiveAction'
import { HandOverSection } from '@/pages/vehicles/HandOverSection'
import { PurchaseReversalPanel } from './PurchaseReversalPanel'
import { PurchaseOpeningSection } from './PurchaseOpeningSection'
import { PurchaseTaxSection } from './PurchaseTaxSection'
import { PurchaseContractSection } from './PurchaseContractSection'
import { PurchaseLoanSection } from '@/components/vehicle-stock/loan/VehicleLoanSection'
import { SignedCopyWarning } from './PurchaseContractSignedCopy'
import { usePurchaseTaxState } from './use-purchase-tax-state'
import {
  clearedSellerTaxAnswer,
  awaitsTradeInIntake,
  emptyPurchaseTax,
  purchaseTaxToPayload,
  type PurchaseTaxForm,
} from './purchase-tax'
import { PurchaseVinField, usePurchaseVinInStock } from './PurchaseVinField'
import { useReceiveWithStockDiff } from './useReceiveWithStockDiff'
import { guardDateSave } from '@/components/ui/date-guard'
import { usePurchaseAutosave } from './usePurchaseAutosave'
import { usePurchaseHydration } from './usePurchaseHydration'
import { usePurchaseLeaveAndReceive } from './usePurchaseLeaveAndReceive'

type PurchaseForm = PurchaseRegistrationForm &
  PurchaseTaxForm & {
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
  contained_nova_amount: string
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
  contained_nova_amount: '',
  ...emptyRegistration,
  ...emptyPurchaseTax,
}

function toPayload(form: PurchaseForm): CreateVehiclePurchaseInput | null {
  const year = Number(form.year)
  const purchase_price = Number(form.purchase_price)
  const identity = toPurchaseIdentity(form)
  if (!identity || !year || !purchase_price || hasInvalidPurchaseNumber(form)) {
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
    ...containedNovaToPayload(form),
    ...registrationToPayload(form),
    ...purchaseTaxToPayload(form),
  }
}

type ExistingVehiclePurchase = NonNullable<ReturnType<typeof useVehiclePurchase>['data']>

/** The form payload plus what the form does not edit, so a correction starts from the same data. */
function correctionDraft(
  payload: CreateVehiclePurchaseInput | null,
  existing: ExistingVehiclePurchase | undefined,
): CreateVehiclePurchaseInput | null {
  // A new draft cannot replace an opening-balance car.
  if (!payload || existing?.acquisition_kind === 'OPENING_BALANCE') return null
  return {
    ...payload,
    engine_code: existing?.engine_code ?? undefined,
    location_id: existing?.location_id ?? undefined,
  }
}

/** An imported car can lack a VIN, and year 0 means the model year is unknown (AUT-4384). */
function identityFromExisting(existing: ExistingVehiclePurchase) {
  return {
    vin: existing.vin ?? '',
    make: existing.make,
    model: existing.model,
    year: existing.year > 0 ? String(existing.year) : '',
  }
}

function buildPurchaseFormFromExisting(existing: ExistingVehiclePurchase): PurchaseForm {
  return {
    seller_type: existing.seller_type,
    vendor_id: existing.vendor_id ?? '',
    customer_id: existing.customer_id ?? '',
    ...identityFromExisting(existing),
    plate: existing.plate ?? '',
    color: existing.color ?? '',
    mileage: existing.mileage != null ? String(existing.mileage) : '',
    purchase_price: String(existing.purchase_price ?? ''),
    ...containedNovaFromExisting(existing),
    ...registrationFromExisting(existing),
    inventory_role: existing.inventory_role ?? 'USED',
    tax_basis: existing.tax_basis ?? '',
    seller_invoice_number: existing.seller_invoice_number ?? '',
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

/** Whether the stored draft can be booked into stock as the form shows it; a trade-in draft too (AUT-3586). */
function isReceivable(
  isDraft: boolean,
  purchase: ExistingVehiclePurchase | undefined,
  vinInStockId: unknown,
  invalidNumber: boolean,
  taxGap: unknown,
): boolean {
  return (isDraft || awaitsTradeInIntake(purchase)) && !vinInStockId && !invalidNumber && !taxGap
}

export default function VehiclePurchasePage() {
  const { t } = useTranslation('vehicleStock')
  useEffect(() => {
    void ensureNamespaceLoaded('vehicleStock')
  }, [])
  const { id = 'new' } = useParams()
  const navigate = useGuardedNavigate()
  // The first save only changes the page's address, so it must pass the leave guard.
  const replaceAddress = useNavigate()
  const isNew = id === 'new'
  const { data: existing } = useVehiclePurchase(id)
  const [purchaseId, setPurchaseId] = useState(isNew ? '' : id)
  const [form, setForm] = useState<PurchaseForm>(emptyForm)
  const { vehicleId: vinInStockId, checkVin, learnFromError, knownVehicleId, handOver } = usePurchaseVinInStock(form.vin, existing)
  const { receive, stockWarning, dismissStockWarning, signedCopyMissing } = useReceiveWithStockDiff(purchaseId, learnFromError, existing, handOver.keepIds)
  const [customer, setCustomer] = useState<Customer | null>(null)
  const [priceError, setPriceError] = useState<string | null>(null)
  const lastSavedSerialized = useRef<string | null>(null)

  const hydrate = useCallback((purchase: ExistingVehiclePurchase) => {
    const nextForm = buildPurchaseFormFromExisting(purchase)
    setPurchaseId(purchase.id)
    setForm(nextForm)
    lastSavedSerialized.current = JSON.stringify(toPayload(nextForm))
    const nextCustomer = buildCustomerFromExisting(purchase)
    if (nextCustomer) {
      setCustomer(nextCustomer)
    }
    return nextForm
  }, [])
  const keepTypedInput = usePurchaseHydration(existing, form, hydrate)

  const payload = useMemo(() => toPayload(form), [form])
  const identityErrors = useMemo(() => validatePurchaseIdentity(form), [form])
  // A trade-in purchase belongs to its sale; the server refuses edits here.
  const isTradeIn = existing?.acquisition_kind === 'TRADE_IN'
  const isDraft = !existing || (existing.status === 'DRAFT' && !isTradeIn)
  const { business, taxGap, receiveBlockedReason } = usePurchaseTaxState(form, customer, isDraft, purchaseId, existing)
  const invalidNumber = hasInvalidPurchaseNumber(form)
  const onCreated = useCallback(
    (createdId: string) => {
      // Only the number and address of the page change; the form keeps what was typed meanwhile.
      keepTypedInput(createdId)
      setPurchaseId(createdId)
      replaceAddress(`/vehicle-stock/purchases/${createdId}`, { replace: true })
    },
    [keepTypedInput, replaceAddress],
  )
  const onSaveError = useCallback(
    (error: unknown) => {
      const message = getErrorMessage(error, t('purchase.saveFailed'))
      const atPrice = normalizeApiError(error)?.violations.some((v) => v.field === 'purchase_price')
      if (atPrice) setPriceError(message)
      else toast.error(message)
    },
    [t],
  )
  const autosave = usePurchaseAutosave({
    purchaseId,
    payload,
    isDraft,
    vinInStockId,
    lastSavedSerialized,
    checkVin,
    learnFromError,
    onCreated,
    onError: onSaveError,
  })
  const { saveStatus } = autosave
  const { missingHint, hasUnsaved } = usePurchaseRequiredState(
    form,
    emptyForm,
    isDraft,
    !payload || Boolean(vinInStockId),
  )
  const { leaveGuard, receiveSaved, flush, failureReason, declarations } = usePurchaseLeaveAndReceive({
    autosave,
    purchase: existing,
    receive,
    complete: Boolean(payload),
    form,
    existing,
    toForm: buildPurchaseFormFromExisting,
    missingHint,
    hasUnsaved,
  })

  const access = useActionAccess()
  const purchaseActions = useMemo(() => createVehiclePurchaseActions(t), [t])

  const purchaseRecord = useMemo(
    // An unclear number is not saved, so receiving would book the older stored one.
    () => ({ id: purchaseId, isDraft: isReceivable(isDraft, existing, vinInStockId, invalidNumber, taxGap) }),
    [existing, invalidNumber, isDraft, purchaseId, taxGap, vinInStockId],
  )
  const purchaseRunContext = useMemo(() => ({ navigate, receive: guardDateSave(receiveSaved) }), [navigate, receiveSaved])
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
            onClick={() => executeEntityAction(purchaseActions.back, purchaseRecord, purchaseRunContext)}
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
            {saveStatus === 'saved' && !invalidNumber && <span className="text-sm text-success">{t('shared.saved')}</span>}
            {saveStatus === 'error' && <span className="text-sm text-destructive">{t('shared.saveFailed')}</span>}
            <PurchaseReceiveAction
              action={purchaseActions.receive}
              record={purchaseRecord}
              runContext={purchaseRunContext}
              access={access}
              missingHint={missingHint}
              blockedReason={receiveBlockedReason}
            />
          </>
        }
      />

      <PurchaseMissingHint hint={missingHint} />
      <SignedCopyWarning show={signedCopyMissing} />
      <HandOverSection vehicleId={knownVehicleId} handOver={handOver} />

      <PurchaseOpeningSection purchase={existing} />

      <PurchaseReversalPanel purchaseId={purchaseId} purchase={existing} draft={correctionDraft(payload, existing)} />

      <div className="grid gap-4 md:grid-cols-2">
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">{t('purchase.sellerType')}</span>
          <select
            className="flex h-11 w-full rounded-md border border-input bg-transparent px-3 py-1 text-base md:text-sm"
            disabled={!isDraft}
            value={form.seller_type}
            onChange={(event) =>
              setForm((current) => ({
                ...current,
                ...clearedSellerTaxAnswer,
                seller_type: event.target.value as PurchaseForm['seller_type'],
              }))
            }
          >
            <option value="VENDOR">{t('purchase.sellerVendor')}</option>
            <option value="CUSTOMER">{t('purchase.sellerCustomer')}</option>
          </select>
        </label>
        {form.seller_type === 'VENDOR' ? (
          <div className="space-y-1 text-sm">
            <span className="text-muted-foreground">{t('purchase.vendor')} *</span>
            <PurchaseVendorPicker
              disabled={!isDraft}
              required
              value={form.vendor_id}
              onChange={(vendorId) =>
                setForm((current) => ({ ...current, ...clearedSellerTaxAnswer, vendor_id: vendorId }))
              }
            />
          </div>
        ) : (
          <div className="space-y-1 text-sm">
            <span id="purchase-private-seller-label" className="text-muted-foreground">{t('purchase.privateSeller')} *</span>
            <fieldset className="min-w-0" disabled={!isDraft}>
              <CustomerSearch
                labelledBy="purchase-private-seller-label"
                value={customer}
                onChange={(next) => {
                  setCustomer(next)
                  setForm((current) => ({ ...current, ...clearedSellerTaxAnswer, customer_id: next?.id ?? '' }))
                }}
              />
            </fieldset>
          </div>
        )}
        <PurchaseTaxSection
          purchase={existing}
          form={form}
          business={business}
          isDraft={isDraft}
          onChange={(patch) => setForm((current) => ({ ...current, ...patch }))}
        />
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
          <NumberField
            kind="integer"
            disabled={!isDraft}
            value={form.mileage}
            onValueChange={(mileage) => setForm((current) => ({ ...current, mileage }))}
          />
        </label>
        <PurchasePriceField
          value={form.purchase_price}
          hidden={existing !== undefined && existing.purchase_price === undefined}
          disabled={!isDraft}
          error={priceError}
          onChange={(purchase_price) => {
            setPriceError(null)
            setForm((current) => ({ ...current, purchase_price }))
          }}
        />
        <ContainedNovaField
          value={form.contained_nova_amount}
          disabled={!isDraft}
          onChange={(contained_nova_amount) => setForm((current) => ({ ...current, contained_nova_amount }))}
        />
        <PurchaseRegistrationFields
          knownVehicleId={knownVehicleId}
          form={form}
          disabled={!isDraft}
          onChange={(patch) => setForm((current) => ({ ...current, ...patch }))}
        />
      </div>
      <PurchaseContractSection purchase={existing} settle={flush} declarations={declarations} />
      <PurchaseLoanSection purchase={existing} />
      <PurchaseLeaveDialog
        open={leaveGuard.dialogOpen}
        reason={failureReason}
        onCancel={leaveGuard.cancel}
        onDiscard={leaveGuard.discard}
      />
      <StockDataDiffDialog
        warning={stockWarning}
        onConfirm={() => void receive(purchaseId, true)}
        onCancel={dismissStockWarning}
      />
    </div>
  )
}
