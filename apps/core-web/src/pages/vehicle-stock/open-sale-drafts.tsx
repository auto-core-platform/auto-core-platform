import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useNavigate } from 'react-router-dom'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import type { VehicleStockDetail, VehicleStockSale } from '@/api/vehicle-stock'
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { isVehicleStockSellable } from '@/features/actions/vehicle-stock-actions'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'

const LINK_CLASS =
  'inline-flex min-h-11 items-center break-words font-medium underline underline-offset-4 sm:min-h-0'

function openDraftsOf(vehicle: VehicleStockDetail | undefined) {
  return vehicle?.sales?.filter((sale) => sale.status === 'DRAFT') ?? []
}

function buyerName({ customer }: VehicleStockSale) {
  return customer?.company_name || [customer?.first_name, customer?.last_name].filter(Boolean).join(' ')
}

const salePath = (saleId: string) => APP_ROUTE_PATHS.vehicleStockSaleDetail.replace(':id', saleId)

/** AUT-3581: the car's open sale drafts, shown on the stock vehicle. */
export function OpenSaleDrafts({ vehicle }: { vehicle: VehicleStockDetail }) {
  const { t } = useTranslation('vehicleStock')
  const access = useAccess()
  const drafts = openDraftsOf(vehicle)
  if (drafts.length === 0) return null
  const canRead = can(access, 'vehicle_sale.read')
  const canAddAnother = can(access, 'vehicle_sale.create') && isVehicleStockSellable(vehicle)
  return (
    <div className="space-y-1 rounded-md border p-3 text-sm" data-testid="stock-open-sale-drafts">
      <ul className="space-y-1">
        {drafts.map((draft) => {
          const label = t('stockDetail.saleDraft.link', { saleNumber: draft.sale_number, customer: buyerName(draft) })
          return (
            <li key={draft.id}>
              {canRead ? (
                <Link className={LINK_CLASS} to={salePath(draft.id)}>
                  {label}
                </Link>
              ) : (
                label
              )}
            </li>
          )
        })}
      </ul>
      {canAddAnother ? (
        <Link
          className={`${LINK_CLASS} text-muted-foreground`}
          to={`${APP_ROUTE_PATHS.vehicleStockSaleNew}?vehicleId=${vehicle.id}`}
        >
          {t('stockDetail.saleDraft.another')}
        </Link>
      ) : null}
    </div>
  )
}

/** A new sale of a car with an open draft saves nothing until the user asks for a second draft. */
export function useSecondDraftGate(saleId: string, vehicle: VehicleStockDetail | undefined) {
  const [confirmed, setConfirmed] = useState(false)
  // Once this page created its sale the route changes; its own draft must not raise the question.
  const draft = saleId === 'new' ? openDraftsOf(vehicle)[0] : undefined
  return {
    draft,
    confirmed,
    pending: Boolean(draft) && !confirmed,
    /** Autosave waits for the answer to the question. */
    autosave: (...ready: boolean[]) => ready.every(Boolean) && (!draft || confirmed),
    confirm: () => setConfirmed(true),
  }
}

export function SecondDraftDialog({
  gate,
  vehicleId,
}: {
  gate: ReturnType<typeof useSecondDraftGate>
  vehicleId: string
}) {
  const { t } = useTranslation('vehicleStock')
  const navigate = useNavigate()
  const { draft } = gate
  if (!draft) return null
  return (
    <AlertDialog
      open={gate.pending}
      // Escape leaves the new sale: nothing was asked for, so nothing is created.
      onOpenChange={(open) => {
        if (!open) navigate(APP_ROUTE_PATHS.vehicleStockDetail.replace(':vehicleId', vehicleId))
      }}
    >
      <AlertDialogContent data-testid="vehicle-sale-second-draft">
        <AlertDialogHeader>
          <AlertDialogTitle>{t('sale.otherDraft.title')}</AlertDialogTitle>
          <AlertDialogDescription className="break-words">
            {t('sale.otherDraft.description', { saleNumber: draft.sale_number, customer: buyerName(draft) })}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2">
          <Button type="button" variant="outline" className="max-sm:min-h-11" data-action-exempt="ui-state" onClick={gate.confirm}>
            {t('sale.otherDraft.create')}
          </Button>
          <Button asChild className="max-sm:min-h-11">
            <Link to={salePath(draft.id)}>{t('sale.otherDraft.open')}</Link>
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
