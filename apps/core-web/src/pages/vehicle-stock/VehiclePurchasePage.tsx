import { PageHeader } from '@/components/layout/PageHeader'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { ArrowLeft } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { StatusBadge } from '@/components/status/StatusBadge'
import { CustomerSearch } from '@/components/sales/CustomerSearch'
import { useVendors } from '@/api/vendors'
import {
  useCreateVehiclePurchase,
  useReceiveVehiclePurchase,
  useUpdateVehiclePurchase,
  useVehiclePurchase,
  type CreateVehiclePurchaseInput,
} from '@/api/vehicle-stock'
import type { Customer } from '@/api/types'
import { executeEntityAction } from '@/features/actions/entity-action'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { createVehiclePurchaseActions } from '@/features/actions/vehicle-stock-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { StockDataDiffDialog, readStockDataDiffs, type StockDataDiff } from './StockDataDiffDialog'

const AUTO_SAVE_DEBOUNCE_MS = 750

type PurchaseForm = {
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
}

function toPayload(form: PurchaseForm): CreateVehiclePurchaseInput | null {
  const year = Number(form.year)
  const purchase_price = Number(form.purchase_price)
  if (!form.vin || !form.make || !form.model || !year || !purchase_price) {
    return null
  }
  if (form.seller_type === 'VENDOR' && !form.vendor_id) return null
  if (form.seller_type === 'CUSTOMER' && !form.customer_id) return null
  return {
    seller_type: form.seller_type,
    vendor_id: form.seller_type === 'VENDOR' ? form.vendor_id : undefined,
    customer_id: form.seller_type === 'CUSTOMER' ? form.customer_id : undefined,
    vin: form.vin,
    make: form.make,
    model: form.model,
    year,
    plate: form.plate || undefined,
    color: form.color || undefined,
    mileage: form.mileage ? Number(form.mileage) : undefined,
    purchase_price,
  }
}

/** The year has no default: flag it once the user left the field or filled the other required fields. */
function isYearMissing(form: PurchaseForm, touched: boolean): boolean {
  if (form.year.trim()) return false
  return touched || Boolean(form.vin && form.make && form.model && form.purchase_price)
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
  const receivePurchase = useReceiveVehiclePurchase()
  const { data: vendorsResponse } = useVendors({ page: 1, pageSize: 50, filters: [] })
  const [form, setForm] = useState<PurchaseForm>(emptyForm)
  const [customer, setCustomer] = useState<Customer | null>(null)
  const [saveStatus, setSaveStatus] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle')
  const lastSavedSerialized = useRef<string | null>(null)
  const [yearTouched, setYearTouched] = useState(false)
  const [stockDiffs, setStockDiffs] = useState<StockDataDiff[] | null>(null)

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
  const isDraft = !existing || existing.status === 'DRAFT'

  useEffect(() => {
    if (!isDraft || !payload) return
    const serialized = JSON.stringify(payload)
    if (serialized === lastSavedSerialized.current) return
    const handle = window.setTimeout(() => {
      void (async () => {
        setSaveStatus('saving')
        try {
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
          setSaveStatus('error')
          toast.error(getErrorMessage(error, t('purchase.saveFailed')))
        }
      })()
    }, AUTO_SAVE_DEBOUNCE_MS)
    return () => window.clearTimeout(handle)
  }, [payload, isDraft, purchaseId, navigate, createPurchase, updatePurchase])

  const access = useActionAccess()
  const purchaseActions = useMemo(() => createVehiclePurchaseActions(t), [t])

  const receive = useCallback(async (targetId = purchaseId, confirmStockDataOverwrite = false) => {
    if (!targetId) return
    try {
      const received = await receivePurchase.mutateAsync({ id: targetId, confirmStockDataOverwrite })
      setStockDiffs(null)
      toast.success(t('purchase.receivedSuccess'))
      if (received.vehicle_id) {
        navigate(`/vehicle-stock/${received.vehicle_id}`)
      }
    } catch (error) {
      const diffs = readStockDataDiffs(error)
      if (diffs) {
        setStockDiffs(diffs)
        return
      }
      toast.error(getErrorMessage(error, t('purchase.receiveFailed')))
    }
  }, [navigate, purchaseId, receivePurchase, t])

  const purchaseRecord = useMemo(() => ({ id: purchaseId, isDraft }), [isDraft, purchaseId])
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

  const vendors = vendorsResponse?.data ?? []
  const yearMissing = isYearMissing(form, yearTouched)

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
            {saveStatus === 'saved' && <span className="text-sm text-success">{t('shared.saved')}</span>}
            {saveStatus === 'error' && <span className="text-sm text-destructive">{t('shared.saveFailed')}</span>}
            <RegistryActionButton
              action={purchaseActions.receive}
              record={purchaseRecord}
              runContext={purchaseRunContext}
              access={access}
              variant="default"
              showIcon={false}
              whenUnavailable="disable"
              className="max-sm:min-h-11"
            />
          </>
        }
      />

      <div className="grid gap-4 md:grid-cols-2">
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">{t('purchase.sellerType')}</span>
          <select
            className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-base md:text-sm"
            disabled={!isDraft}
            value={form.seller_type}
            onChange={(event) =>
              setForm((current) => ({
                ...current,
                seller_type: event.target.value as PurchaseForm['seller_type'],
              }))
            }
          >
            <option value="VENDOR">{t('purchase.sellerVendor')}</option>
            <option value="CUSTOMER">{t('purchase.sellerCustomer')}</option>
          </select>
        </label>
        {form.seller_type === 'VENDOR' ? (
          <label className="space-y-1 text-sm">
            <span className="text-muted-foreground">{t('purchase.vendor')}</span>
            <select
              className="flex h-9 w-full rounded-md border border-input bg-transparent px-3 py-1 text-base md:text-sm"
              disabled={!isDraft}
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
            <span className="text-muted-foreground">{t('purchase.privateSeller')}</span>
            <CustomerSearch
              value={customer}
              onChange={(next) => {
                setCustomer(next)
                setForm((current) => ({ ...current, customer_id: next?.id ?? '' }))
              }}
            />
          </div>
        )}
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">{t('purchase.vin')}</span>
          <Input
            disabled={!isDraft}
            value={form.vin}
            onChange={(event) => setForm((current) => ({ ...current, vin: event.target.value }))}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">{t('purchase.make')}</span>
          <Input
            disabled={!isDraft}
            value={form.make}
            onChange={(event) => setForm((current) => ({ ...current, make: event.target.value }))}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">{t('purchase.model')}</span>
          <Input
            disabled={!isDraft}
            value={form.model}
            onChange={(event) => setForm((current) => ({ ...current, model: event.target.value }))}
          />
        </label>
        <label className="space-y-1 text-sm">
          <span className="text-muted-foreground">{t('purchase.year')} *</span>
          <Input
            disabled={!isDraft}
            type="number"
            required
            aria-invalid={yearMissing}
            aria-describedby={yearMissing ? 'purchase-year-error' : undefined}
            value={form.year}
            onBlur={() => setYearTouched(true)}
            onChange={(event) => setForm((current) => ({ ...current, year: event.target.value }))}
          />
          {yearMissing ? (
            <span id="purchase-year-error" role="alert" className="block text-sm text-destructive">
              {t('purchase.yearRequired')}
            </span>
          ) : null}
        </label>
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
          <span className="text-muted-foreground">{t('purchase.purchasePrice')}</span>
          <Input
            disabled={!isDraft}
            type="number"
            value={form.purchase_price}
            onChange={(event) =>
              setForm((current) => ({ ...current, purchase_price: event.target.value }))
            }
          />
        </label>
      </div>
      <StockDataDiffDialog
        diffs={stockDiffs}
        onConfirm={() => void receive(purchaseId, true)}
        onCancel={() => setStockDiffs(null)}
      />
    </div>
  )
}
