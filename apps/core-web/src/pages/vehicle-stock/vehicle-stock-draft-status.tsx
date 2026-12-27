import { useTranslation } from 'react-i18next'
import type { Access } from '@/access/access'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Badge } from '@/components/ui/badge'
import type { VehicleStockRow } from '@/api/vehicle-stock'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import type { VehicleStockDraftDeleteContext, createVehicleStockDeleteDraftAction } from '@/features/actions/vehicle-stock-actions'

/** A purchase draft older than this many days gets a clean-up hint (AUT-1694). */
export const STALE_DRAFT_DAYS = 7
const DAY_MS = 24 * 60 * 60 * 1000

export function draftAgeInDays(createdAt: string | null | undefined, now: Date = new Date()): number | null {
  if (!createdAt) return null
  const created = new Date(createdAt).getTime()
  if (Number.isNaN(created)) return null
  return Math.max(0, Math.floor((now.getTime() - created) / DAY_MS))
}

type DeleteDraftAction = ReturnType<typeof createVehicleStockDeleteDraftAction>

/** Status cell of a purchase-draft row: only the compact badges, so the phone card keeps its title width. */
export function DraftStatusCell({ row }: { row: VehicleStockRow }) {
  const { t } = useTranslation('vehicleStock')
  const age = draftAgeInDays(row.created_at)
  return (
    <span className="flex flex-col items-end gap-1 md:flex-row md:items-center" data-testid="stock-draft-status">
      {row.trade_in_pending ? (
        <Badge variant="outline" className="border-warning text-warning" data-testid="stock-trade-in-pending">
          {t('stockList.tradeInPending')}
        </Badge>
      ) : (
        <StatusBadge status="PURCHASE_DRAFT" />
      )}
      {!row.trade_in_pending && age !== null && age > STALE_DRAFT_DAYS ? (
        <Badge variant="outline" data-testid="stock-draft-stale-badge">
          {t('stockList.draftStale')}
        </Badge>
      ) : null}
    </span>
  )
}

/** Under the vehicle title of a draft row: VP number, age and the visible delete action (not exported to CSV). */
export function DraftTitleDetails({
  row,
  access,
  deleteAction,
  deleteContext,
}: {
  row: VehicleStockRow
  access: Access
  deleteAction: DeleteDraftAction
  deleteContext: VehicleStockDraftDeleteContext
}) {
  const { t } = useTranslation('vehicleStock')
  const age = draftAgeInDays(row.created_at)
  const ageLabel = age === null ? null : age === 0 ? t('stockList.draftAgeToday') : t('stockList.draftAge', { count: age })
  const meta = [row.purchase_number, ageLabel].filter(Boolean).join(' · ')
  return (
    <span className="mt-1 flex flex-col items-start gap-1" data-testid="stock-draft-details">
      {meta ? <span className="text-xs font-normal text-muted-foreground">{meta}</span> : null}
      {row.trade_in_pending ? null : (
        <span data-csv-skip>
          <RegistryActionButton
            action={deleteAction}
            record={row}
            runContext={deleteContext}
            access={access}
            label={t('stockList.draftDelete')}
            variant="outline"
            size="sm"
            className="min-h-11 md:min-h-8"
          />
        </span>
      )}
    </span>
  )
}
