import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useClearArrivalCheck, useLinkArrivalRepairOrder, useVehicleArrivalState } from '@/api/vehicle-arrival'
import { useCreateWorkshopOrder } from '@/api/workshop'
import { Button } from '@/components/ui/button'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { createArrivalStatusActions } from '@/features/actions/vehicle-arrival-actions'
import { can } from '@/access/access'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'
import { buildStockPrepPayload, EMPTY_STOCK_PREP_FORM } from '../stock-prep'
import { NotDeliverableBadge } from './ArrivalBlockedBadge'

type PanelVehicle = { id: string; vin?: string | null; mileage?: number | null; not_deliverable?: boolean }

/** Arrival check of one stock car: open findings, the repair order and the link to check it. */
export function ArrivalStatusPanel({ vehicle }: { vehicle: PanelVehicle }) {
  const { t } = useTranslation('vehicleStock')
  const access = useActionAccess()
  const navigate = useNavigate()
  // The checks are only loaded for a car the detail already flags.
  const { data } = useVehicleArrivalState(vehicle.not_deliverable ? vehicle.id : '')
  const { mutate: clearCheck } = useClearArrivalCheck()
  const { mutateAsync: linkOrder } = useLinkArrivalRepairOrder()
  const { mutateAsync: createOrder } = useCreateWorkshopOrder()
  const actions = useMemo(() => createArrivalStatusActions(t), [t])
  const open = data?.checks.find((check) => check.has_findings && !check.cleared_at)

  const openId = open?.id
  const repair = useCallback(async () => {
    if (!openId) return
    try {
      const payload = buildStockPrepPayload(vehicle, { ...EMPTY_STOCK_PREP_FORM, note: t('arrival.repairNote') }, String)
      const order = await createOrder(payload)
      await linkOrder({ checkId: openId, workshopOrderId: order.id })
      navigate(`/workshop/orders/${order.id}`)
    } catch (error) {
      toast.error(getErrorMessage(error, t('arrival.repairFailed')))
    }
  }, [openId, vehicle, t, createOrder, linkOrder, navigate])
  const clear = useCallback(() => {
    if (!openId) return
    clearCheck(openId, {
      onError: (error) => toast.error(getErrorMessage(error, t('arrival.saveFailed'))),
    })
  }, [openId, clearCheck, t])

  const repairOrderId = open?.repair_workshop_order_id ?? null
  const record = useMemo(
    () => ({ id: vehicle.id, blocked: Boolean(openId), repairOrderId }),
    [vehicle.id, openId, repairOrderId],
  )
  const context = useMemo(() => ({ clear, repair: () => void repair() }), [clear, repair])
  const definitions = useMemo(() => [actions.repair, actions.clear], [actions])
  usePublishCurrentRecordActions('vehicle_stock', record, definitions, context, access, t('arrival.title'))

  return (
    <section className="space-y-3 rounded-lg border border-muted p-4" aria-label={t('arrival.title')}>
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="font-medium">{t('arrival.title')}</h2>
        {open && <NotDeliverableBadge />}
      </div>
      {open && (
        <ul className="list-disc pl-5 text-sm">
          {open.damages.map((damage) => (
            <li key={damage.id}>{damage.note ? `${damage.place}: ${damage.note}` : damage.place}</li>
          ))}
          {open.missing_items.map((item) => (
            <li key={item}>{t('arrival.missingItem', { item })}</li>
          ))}
        </ul>
      )}
      <div className="flex flex-wrap gap-2">
        <RegistryActionButton action={actions.repair} record={record} runContext={context} access={access} className="min-h-11" />
        <RegistryActionButton action={actions.clear} record={record} runContext={context} access={access} className="min-h-11" />
        {open?.repair_workshop_order_id && (
          <Button asChild variant="outline" className="min-h-11">
            <Link to={`/workshop/orders/${open.repair_workshop_order_id}`}>{t('arrival.openRepairOrder')}</Link>
          </Button>
        )}
        {vehicle.vin && can(access, 'vehicle_stock.update') && (
          <Button asChild variant="outline" className="min-h-11">
            <Link to={`${APP_ROUTE_PATHS.vehicleStockArrival}?vin=${encodeURIComponent(vehicle.vin)}`}>
              {t('arrival.start')}
            </Link>
          </Button>
        )}
      </div>
    </section>
  )
}
