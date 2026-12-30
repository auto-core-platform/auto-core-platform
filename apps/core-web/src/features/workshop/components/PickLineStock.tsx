import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { generatePath, Link } from 'react-router-dom'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button, buttonVariants } from '@/components/ui/button'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { formatDayMonth, formatQuantity } from '@/lib/format/display'
import { cn } from '@/lib/utils'
import type { WorkshopPickAvailabilityLine } from '@/api/workshop'
import { PickLineBins, type PickBinChoice } from '@/features/workshop/components/PickLineBins'
import {
  canTakeFromStock,
  formatPickLocation,
  getPickLineReason,
  sortLinesByLocation,
  splitOrderedQuantity,
} from '@/features/workshop/pick-availability'

/** "Bestellt 1 · PO-… · kommt 22.12." with a link to the purchase order, never prefilled (AUT-2762). */
function PickLineOrdered({ entry }: { entry: WorkshopPickAvailabilityLine }) {
  const { t, i18n } = useTranslation('workshop')
  const { requested, onOrder } = splitOrderedQuantity(entry)
  const purchaseOrder = entry.purchaseOrder
  return (
    <>
      {requested > 0 ? (
        <div className='text-muted-foreground tabular-nums' data-testid='pick-line-requested'>
          {t('pick.drawer.requested', { qty: formatQuantity(requested) })}
        </div>
      ) : null}
      {onOrder > 0 ? (
        <div className='text-muted-foreground tabular-nums' data-testid='pick-line-ordered'>
          {t('pick.drawer.ordered', { qty: formatQuantity(onOrder) })}
          {purchaseOrder ? (
            <>
              {' · '}
              <Link
                to={generatePath(APP_ROUTE_PATHS.purchaseOrderDetail, { id: purchaseOrder.id })}
                className='underline underline-offset-2'
              >
                {purchaseOrder.number}
              </Link>
              {purchaseOrder.expectedDeliveryDate
                ? ` · ${t('pick.drawer.expected', { date: formatDayMonth(purchaseOrder.expectedDeliveryDate, i18n.language) })}`
                : null}
            </>
          ) : null}
        </div>
      ) : null}
    </>
  )
}

type PickLineStockProps = {
  entry: WorkshopPickAvailabilityLine | undefined
  lineId: string
  takeFromStock: { takeFromStock: (lineId: string) => Promise<void>; pendingLineId: string | null }
  binChoice: PickBinChoice
  /** "Nicht gefunden" (AUT-4108); absent when the line has no bin to report. */
  onNotFound: (() => void) | undefined
}

/** Bins with their quantity, or the one source bin when the line has nothing to take. */
function PickLineSource({ entry, binChoice }: { entry: WorkshopPickAvailabilityLine; binChoice: PickBinChoice }) {
  const { t } = useTranslation('workshop')
  if (entry.bins?.length) return <PickLineBins bins={entry.bins} choice={binChoice} />
  return (
    <div className='text-muted-foreground' data-testid='pick-line-location'>
      {formatPickLocation(entry.location) ?? t('pick.drawer.locationNone')}
    </div>
  )
}

function PickLineNotFoundButton({ onNotFound }: { onNotFound: (() => void) | undefined }) {
  const { t } = useTranslation('workshop')
  if (!onNotFound) return null
  return (
    <Button
      type='button'
      variant='ghost'
      size='sm'
      className='max-md:min-h-11'
      data-action-id={ENTITY_ACTION_IDS.workshopPartLineNotFound}
      onClick={onNotFound}
    >
      {t('pick.notFound.action')}
    </Button>
  )
}

/** Source bin, reserved/available/ordered quantity and the reason a line cannot be picked in full. */
export function PickLineStock({ entry, lineId, takeFromStock, binChoice, onNotFound }: PickLineStockProps) {
  const { t } = useTranslation('workshop')
  if (!entry) return null
  const reason = getPickLineReason(entry)
  return (
    <div className='mt-1 space-y-1 text-xs' data-testid='pick-line-stock'>
      <PickLineSource entry={entry} binChoice={binChoice} />
      <div className='text-muted-foreground tabular-nums'>
        {t('pick.drawer.reserved')}: {formatQuantity(entry.reserved)} · {t('pick.drawer.available')}: {formatQuantity(entry.available)}
      </div>
      <PickLineOrdered entry={entry} />
      <PickLineNotFoundButton onNotFound={onNotFound} />
      {canTakeFromStock(entry) ? (
        <Button
          type='button'
          variant='outline'
          size='sm'
          className='max-md:min-h-11'
          data-action-id={ENTITY_ACTION_IDS.workshopPartLineTakeFromStock}
          onClick={() => void takeFromStock.takeFromStock(lineId)}
          disabled={takeFromStock.pendingLineId === lineId}
        >
          {t('pick.drawer.takeFromStock')}
        </Button>
      ) : null}
      {reason ? (
        <div data-testid='pick-line-blocked'>
          <StatusBadge
            status='OUT_OF_STOCK'
            label={`${t('pick.drawer.shortage', { qty: formatQuantity(entry.shortage) })} · ${t(`pick.drawer.reason.${reason}`)}`}
            className='whitespace-normal text-left'
          />
        </div>
      ) : null}
    </div>
  )
}

/** Walking-order toggle: lines sorted by source bin while active. */
export function usePickLineOrder<T extends { workshopTaskLineItemId: string }>(
  lines: readonly T[],
  availability: ReadonlyMap<string, WorkshopPickAvailabilityLine>,
) {
  const [sortByLocation, setSortByLocation] = useState(false)
  const displayedLines = useMemo(
    () => (sortByLocation ? sortLinesByLocation(lines, availability) : [...lines]),
    [sortByLocation, lines, availability],
  )
  return { displayedLines, sortByLocation, toggleSort: () => setSortByLocation((current) => !current) }
}

export function PickSortToggle({ active, onToggle }: { active: boolean; onToggle: () => void }) {
  const { t } = useTranslation('workshop')
  return (
    <button
      type='button'
      className={cn(
        buttonVariants({ variant: active ? 'secondary' : 'ghost', size: 'sm' }),
        'max-md:min-h-11',
      )}
      aria-pressed={active}
      onClick={onToggle}
    >
      {t('pick.drawer.sortByLocation')}
    </button>
  )
}
