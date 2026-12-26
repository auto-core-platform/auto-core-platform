import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useLocation, useNavigate, useParams } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { can } from '@/access/access'
import {
  useCancelVehicleOrder,
  useCopyVehicleOrder,
  useMarkVehicleOrderOrdered,
  useVehicleOrder,
  type VehicleOrder,
} from '@/api/vehicle-orders'
import { useAutoSaveLeaveGuard } from '@/components/settings/useAutoSaveLeaveGuard'
import { PageHeader } from '@/components/layout/PageHeader'
import { Button } from '@/components/ui/button'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { PageLoader } from '@/components/ui/PageLoader'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { createVehicleOrderActions } from '@/features/actions/vehicle-order-actions'
import { useGuardedNavigate } from '@/hooks/useGuardedNavigate'
import { getErrorMessage } from '@/lib/error-utils'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { PurchaseLeaveDialog } from '@/pages/vehicle-stock/use-purchase-leave-guard'
import { isSigned, VehicleOrderCustomer } from './VehicleOrderCustomer'
import { VehicleOrderDates } from './VehicleOrderDates'
import { VehicleOrderCarFields, VehicleOrderSupplierFields } from './VehicleOrderFields'
import { VehicleOrderOptions } from './VehicleOrderOptions'
import { VehicleOrderBadges } from './vehicle-order-badges'
import {
  emptyVehicleOrderForm,
  vehicleOrderPayload,
  vehicleOrderToForm,
  type VehicleOrderForm,
} from './vehicle-order-form'
import { useVehicleOrderAutosave } from './useVehicleOrderAutosave'

const detailPath = (id: string) => APP_ROUTE_PATHS.vehicleOrderDetail.replace(':id', id)

/** Saves before the page is left and asks when it cannot; also what the header says about saving. */
function useOrderLeave(
  autosave: ReturnType<typeof useVehicleOrderAutosave>,
  form: VehicleOrderForm,
  unsaveable: boolean,
) {
  // The untouched form of a new order holds nothing to lose.
  const incomplete = unsaveable && JSON.stringify(form) !== JSON.stringify(emptyVehicleOrderForm)
  const leaveGuard = useAutoSaveLeaveGuard({
    flush: autosave.flush,
    hasPendingSave: autosave.hasPendingSave,
    saveFailed: autosave.saveFailed(),
    isInputInvalid: () => incomplete,
  })
  return { leaveGuard, saveStatus: unsaveable ? 'incomplete' : autosave.status }
}

/** The form of one order: it follows the stored order once, then the user's input is what counts. */
function useOrderForm(orderId: string, editorKey: string) {
  const access = useActionAccess()
  const replaceAddress = useNavigate()
  const seesExpectedPrice = can(access, 'vehicle_purchase.create') || can(access, 'vehicle_stock.cost.read')
  const { data: order, isError, refetch } = useVehicleOrder(orderId)
  const [form, setForm] = useState<VehicleOrderForm>(emptyVehicleOrderForm)
  const [loaded, setLoaded] = useState(orderId === 'new')
  const isNew = orderId === 'new'
  const editable = isNew
    ? can(access, 'vehicle_order.create')
    : Boolean(order && loaded && order.status !== 'CANCELLED' && can(access, 'vehicle_order.update'))
  const payload = vehicleOrderPayload(form, seesExpectedPrice)
  const autosave = useVehicleOrderAutosave({
    orderId: isNew ? '' : orderId,
    payload,
    enabled: editable,
    // The first save only changes the address, so the editor (and what was typed meanwhile) stays.
    onCreated: (id) => replaceAddress(detailPath(id), { replace: true, state: { editorKey } }),
  })
  const { markStored } = autosave
  useEffect(() => {
    if (loaded || !order) return
    const next = vehicleOrderToForm(order)
    markStored(vehicleOrderPayload(next, seesExpectedPrice))
    setForm(next)
    setLoaded(true)
  }, [loaded, order, seesExpectedPrice, markStored])
  const change = useCallback((patch: Partial<VehicleOrderForm>) => setForm((current) => ({ ...current, ...patch })), [])
  const leave = useOrderLeave(autosave, form, editable && !payload)
  return { order, isError, refetch, form, change, loaded, editable, seesExpectedPrice, autosave, ...leave }
}

/** The page actions: "Bestellt", "Kopieren" and "Stornieren", also offered in Strg+K. */
function useOrderActions(order: VehicleOrder | undefined, form: VehicleOrderForm, flush: () => Promise<boolean>) {
  const { t } = useTranslation('vehicleStock')
  const navigate = useGuardedNavigate()
  const access = useActionAccess()
  const { mutateAsync: markOrdered, isPending: isOrdering } = useMarkVehicleOrderOrdered()
  const { mutateAsync: copyOrder, isPending: isCopying } = useCopyVehicleOrder()
  const { mutateAsync: cancelOrder, isPending: isCancelling } = useCancelVehicleOrder()
  const flushRef = useRef(flush)
  useEffect(() => {
    flushRef.current = flush
  })
  const actions = useMemo(() => createVehicleOrderActions(t), [t])
  const id = order?.id ?? ''
  const record = useMemo(
    () => ({ id, status: order?.status ?? '', hasVendor: Boolean(form.vendorId), depositNote: order?.deposit_note }),
    [id, order?.status, order?.deposit_note, form.vendorId],
  )
  const context = useMemo(
    () => ({
      navigate,
      // What the form shows is stored first, so the action works on it.
      markOrdered: async () => {
        if (!(await flushRef.current())) return
        try {
          await markOrdered(id)
        } catch (error) {
          toast.error(getErrorMessage(error, t('orders.saveFailed')))
        }
      },
      copy: async () => {
        if (!(await flushRef.current())) return
        try {
          const copy = await copyOrder(id)
          toast.success(t('orders.copied', { number: copy.order_number }))
          navigate(detailPath(copy.id))
        } catch (error) {
          toast.error(getErrorMessage(error, t('orders.saveFailed')))
        }
      },
      cancel: async (reason: string) => {
        if (!(await flushRef.current())) return
        try {
          // Confirmed only if the dialog named a noted deposit; otherwise the server refuses a note added meanwhile.
          await cancelOrder({ id, reason, depositChecked: Boolean(order?.deposit_note) })
        } catch (error) {
          toast.error(getErrorMessage(error, t('orders.saveFailed')))
        }
      },
    }),
    [navigate, id, order?.deposit_note, markOrdered, copyOrder, cancelOrder, t],
  )
  const published = useMemo(
    () => (id ? [actions.back, actions.markOrdered, actions.copy, actions.cancel] : []),
    [actions, id],
  )
  usePublishCurrentRecordActions('vehicle_order', record, published, context, access, t('orders.title'))
  return { actions, record, context, access, isOrdering, isCopying, isCancelling }
}

function OrderHeader({
  order,
  state,
  saveStatus,
}: {
  order: VehicleOrder | undefined
  state: ReturnType<typeof useOrderActions>
  saveStatus: string
}) {
  const { t } = useTranslation('vehicleStock')
  const { actions, record, context, access } = state
  const reason = record.status === 'DRAFT' && !record.hasVendor ? t('orders.vendorMissing') : null
  const button = { record, runContext: context, access, className: 'max-sm:min-h-11' }
  return (
    <PageHeader
      title={order ? order.order_number : t('orders.createTitle')}
      badge={order ? <VehicleOrderBadges order={order} /> : undefined}
      description={
        <span role="status" aria-live="polite">
          {saveStatus === 'idle' ? null : t(`orders.save.${saveStatus as 'saving' | 'saved' | 'error' | 'incomplete'}`)}
        </span>
      }
      leading={
        <RegistryActionButton
          {...button}
          action={actions.back}
          variant="ghost"
          size="icon"
          className="max-sm:h-11 max-sm:w-11"
          iconClassName="h-4 w-4"
          labelClassName="sr-only"
        />
      }
      actions={
        order ? (
          <>
            <RegistryActionButton {...button} action={actions.cancel} variant="outline" loading={state.isCancelling} />
            <RegistryActionButton {...button} action={actions.copy} loading={state.isCopying} />
            <div className="flex flex-col gap-1 sm:items-end">
              <RegistryActionButton
                {...button}
                action={actions.markOrdered}
                variant="default"
                loading={state.isOrdering}
                aria-describedby={disabledReasonDescribedBy('order-ordered-reason', reason)}
              />
              <DisabledReason id="order-ordered-reason" reason={reason} />
            </div>
          </>
        ) : undefined
      }
    />
  )
}

function OrderLoadError({ onRetry }: { onRetry: () => void }) {
  const { t } = useTranslation('vehicleStock')
  return (
    <div className="space-y-3" role="alert">
      <p>{t('orders.loadFailed')}</p>
      <Button type="button" variant="outline" data-action-exempt="ui-state" onClick={onRetry}>
        {t('orders.retry')}
      </Button>
    </div>
  )
}

function CancelReason({ order }: { order: VehicleOrder | undefined }) {
  const { t } = useTranslation('vehicleStock')
  if (order?.status !== 'CANCELLED') return null
  return (
    <p className="rounded-md border p-3 text-sm" data-testid="vehicle-order-cancel-reason">
      {t('orders.cancelledBecause', { reason: order.cancel_reason ?? '' })}
    </p>
  )
}

function OrderEditor({ orderId, editorKey }: { orderId: string; editorKey: string }) {
  const { t } = useTranslation('vehicleStock')
  const editor = useOrderForm(orderId, editorKey)
  const { order, isError, refetch, form, change, loaded, editable, seesExpectedPrice, autosave, leaveGuard } = editor
  const state = useOrderActions(order, form, autosave.flush)

  if (orderId !== 'new' && isError && !order) return <OrderLoadError onRetry={() => void refetch()} />
  if (!loaded) return <PageLoader />

  const disabled = !editable
  const locked = isSigned(order)
  return (
    <div className="space-y-4">
      <OrderHeader order={order} state={state} saveStatus={editor.saveStatus} />
      <PurchaseLeaveDialog
        open={leaveGuard.dialogOpen}
        reason={autosave.failureReason}
        onCancel={leaveGuard.cancel}
        onDiscard={leaveGuard.discard}
      />
      <CancelReason order={order} />
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <div className="space-y-4">
          <VehicleOrderCarFields form={form} onChange={change} disabled={disabled} locked={locked} />
          <VehicleOrderOptions
            options={form.options}
            onChange={(options) => change({ options })}
            disabled={disabled || locked}
          />
        </div>
        <div className="space-y-4">
          <VehicleOrderCustomer order={order} flush={autosave.flush} />
          <VehicleOrderSupplierFields
            form={form}
            onChange={change}
            disabled={disabled}
            seesExpectedPrice={seesExpectedPrice}
            vendorRequired={order?.status === 'ORDERED'}
          />
          {order ? (
            <VehicleOrderDates order={order} />
          ) : (
            <p className="text-sm text-muted-foreground">{t('orders.dates.afterSave')}</p>
          )}
        </div>
      </div>
    </div>
  )
}

export default function VehicleOrderPage() {
  useEffect(() => {
    void ensureNamespaceLoaded('vehicleStock')
  }, [])
  const { id = 'new' } = useParams()
  const location = useLocation()
  // Each visit is its own editor; the address change after the first save keeps the one it came from.
  const kept = (location.state as { editorKey?: string } | null)?.editorKey
  const editorKey = kept ?? (id === 'new' ? `new-${location.key}` : id)
  return <OrderEditor key={editorKey} orderId={id} editorKey={editorKey} />
}
