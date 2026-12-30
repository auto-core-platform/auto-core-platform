import { useEffect, useState } from 'react'
import { Link } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { Plus } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import { canCreateTyreSet, canReadTyreSetsByCustomer, canReadTyreSetsByVehicle } from '@/features/actions/action-role-predicates'
import {
  useTyreSetsByCustomer,
  useTyreSetsByVehicle,
  type TyreSet,
} from '@/api/tyre-storage'
import { DocumentRow } from '@/components/document/DocumentRows'
import { StatusBadge } from '@/components/status/StatusBadge'
import { formatTyreSetStatusLabel } from '@/lib/i18n/enum-labels'
import { formatIsoDateOnly } from '@/lib/format'
import { Button } from '@/components/ui/button'
import { APP_ROUTE_PATHS } from '@/lib/app-route-paths'
import { ensureNamespaceLoaded } from '@/lib/i18n'
import { TyreSetEinlagernFlow } from './TyreSetEinlagernFlow'
import { TyreSetFormDialog } from './TyreSetFormDialog'
import { tyreOwnerNotice } from './tyre-owner'
import { TyreOwnerWarning } from './TyreOwnerWarning'
import { TyreOutboundAssignment } from './TyreOutboundAssignment'
import { TyreStoreAction } from './TyreStoreAction'
import { TyreSwapAction } from './TyreSwapAction'
import type { SwapOrder } from './use-tyre-swap'

type Props = {
  vehicleId?: string
  customerId?: string
  readOnly?: boolean
  /** One line of the order page; a locked order without a set has none. */
  asRow?: boolean
  /** Work order of the Räderwechsel; set only while the order is open. */
  swapOrder?: SwapOrder
  /** AUT-3638: vehicle record only; names the customer of a set that is not the holder's. */
  nameOtherOwner?: boolean
}

type ChipProps = { set: TyreSet; readOnly: boolean; setEditSet: (set: TyreSet) => void; nameOtherOwner: boolean }

function TyreSetChip({ set, readOnly, setEditSet, nameOtherOwner }: ChipProps) {
  const { t } = useTranslation('inventory')
  return (
    <div className="inline-flex max-w-full flex-wrap items-center gap-1">
      <Link
        to={APP_ROUTE_PATHS.tyreStorageDetail.replace(':id', set.id)}
        className="inline-flex min-h-11 max-w-full flex-wrap items-center gap-x-2 gap-y-0.5 rounded-full border px-3 py-1.5 text-sm hover:bg-accent sm:min-h-0"
      >
        <span className="font-medium">{set.label}</span>
        <StatusBadge status={set.status} label={formatTyreSetStatusLabel(set.status)} />
        {set.status === 'IN_STORAGE' && set.locationCode ? (
          <span className="text-xs text-muted-foreground">
            {set.binLabel ? `${set.locationCode} · ${set.binLabel}` : set.locationCode}
          </span>
        ) : null}
        {set.plannedSwapOn ? (
          <span className="text-xs text-muted-foreground">
            {t('tyreStorage.summary.swapDate', { date: formatIsoDateOnly(set.plannedSwapOn) })}
          </span>
        ) : null}
      </Link>
      {!readOnly ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          data-action-id="tyreSet.edit"
          className="h-7 px-2 text-xs min-h-11 sm:min-h-0"
          onClick={() => setEditSet(set)}
        >
          {t('tyreStorage.summary.edit')}
        </Button>
      ) : null}
      {nameOtherOwner ? (
        <div className="basis-full">
          <TyreOwnerWarning notice={tyreOwnerNotice(set)} />
        </div>
      ) : null}
    </div>
  )
}

type DialogsProps = {
  createOpen: boolean
  setCreateOpen: (open: boolean) => void
  editSet: TyreSet | null
  setEditSet: (set: TyreSet | null) => void
  /** Only set when the member may create: the Einlagern flow is not mounted otherwise. */
  customerId: string | undefined
  vehicleId?: string
  readOnly: boolean
}

function SummaryDialogs({ createOpen, setCreateOpen, editSet, setEditSet, customerId, vehicleId, readOnly }: DialogsProps) {
  return (
    <>
      {customerId ? (
        <TyreSetEinlagernFlow open={createOpen} onOpenChange={setCreateOpen} customerId={customerId} vehicleId={vehicleId ?? null} />
      ) : null}
      {readOnly ? null : (
        <TyreSetFormDialog open={Boolean(editSet)} onOpenChange={(open) => { if (!open) setEditSet(null) }} existing={editSet} />
      )}
    </>
  )
}

/** The sets as links, those in storage first. */
function TyreSetChips({ sets, readOnly = false, nameOtherOwner = false, setEditSet }: Pick<Props, 'readOnly' | 'nameOtherOwner'> & { sets: TyreSet[]; setEditSet: ChipProps['setEditSet'] }) {
  if (sets.length === 0) return null
  return (
    <div className="flex flex-wrap gap-2">
      {[...sets]
        .sort((a, b) => Number(b.status === 'IN_STORAGE') - Number(a.status === 'IN_STORAGE'))
        .map((set) => (
          <TyreSetChip key={set.id} set={set} readOnly={readOnly} setEditSet={setEditSet} nameOtherOwner={nameOtherOwner} />
        ))}
    </div>
  )
}

/** One line of the order page; the sets are only looked at there. Without a stored set it offers "Räder einlagern". */
function TyreSetsRow({ sets, swapOrder }: { sets: TyreSet[]; swapOrder?: SwapOrder }) {
  const { t } = useTranslation('inventory')
  const canStore = canCreateTyreSet(useAccess()) && Boolean(swapOrder?.storable)
  if (sets.length === 0 && !canStore) return null
  const hasStoredSet = sets.some((set) => set.status === 'IN_STORAGE')
  return (
    <DocumentRow
      title={t('tyreStorage.summary.title')}
      info={<TyreSetChips sets={sets} readOnly setEditSet={() => undefined} />}
      action={
        <>
          <TyreSwapAction order={swapOrder} sets={sets} />
          <TyreStoreAction order={swapOrder} hasStoredSet={hasStoredSet} />
        </>
      }
      testId="order-tyre-storage-row"
    >
      {swapOrder && sets.length > 0 ? <TyreOutboundAssignment order={swapOrder} sets={sets} /> : null}
    </DocumentRow>
  )
}

/** Vehicle mode reads /tyre-sets/by-vehicle, customer mode /tyre-sets/by-customer: no request (and no card) without the read right. */
function usePermittedTyreSets(vehicleId: string | undefined, customerId: string | undefined) {
  const access = useAccess()
  const customerMode = !vehicleId
  const canReadCustomerSets = canReadTyreSetsByCustomer(access)
  const canReadVehicleSets = canReadTyreSetsByVehicle(access)
  const byVehicle = useTyreSetsByVehicle(vehicleId, canReadVehicleSets)
  const byCustomer = useTyreSetsByCustomer(customerId, customerMode && canReadCustomerSets)
  const { data, isLoading } = vehicleId ? byVehicle : byCustomer
  return {
    sets: data?.data ?? [],
    loaded: Boolean(data),
    isLoading,
    hiddenWithoutRead: customerMode ? !canReadCustomerSets : !canReadVehicleSets,
  }
}

export function TyreSetsSummary({ asRow = false, ...props }: Props) {
  const { t } = useTranslation('inventory')
  useEffect(() => {
    void ensureNamespaceLoaded('inventory')
  }, [])

  const { vehicleId, customerId, swapOrder } = props
  const { sets, loaded, isLoading, hiddenWithoutRead } = usePermittedTyreSets(vehicleId, customerId)

  if (!vehicleId && !customerId) return null
  if (hiddenWithoutRead) return null
  // Until the sets are known, neither button of the row is right.
  if (asRow) return loaded ? <TyreSetsRow sets={sets} swapOrder={swapOrder} /> : null
  if (isLoading) {
    return <p className="text-sm text-muted-foreground">{t('tyreStorage.summary.loading')}</p>
  }
  return <TyreSetsBlock {...props} sets={sets} />
}

/** The sets in the file of a vehicle or customer, where they are also created and edited. */
function TyreSetsBlock({ sets, vehicleId, customerId, readOnly = false, swapOrder, nameOtherOwner }: Omit<Props, 'asRow'> & { sets: TyreSet[] }) {
  const { t } = useTranslation('inventory')
  const canCreate = canCreateTyreSet(useAccess())
  const [createOpen, setCreateOpen] = useState(false)
  const [editSet, setEditSet] = useState<TyreSet | null>(null)
  // Only set when the member may create one here.
  const createFor = canCreate && !readOnly ? (customerId ?? sets[0]?.customerId) : undefined

  return (
    <div className="space-y-2 border-t pt-4">
      <div className="flex items-center justify-between gap-2">
        <h3 className="text-sm font-medium text-foreground">{t('tyreStorage.summary.title')}</h3>
        <TyreSwapAction order={swapOrder} sets={sets} />
        {createFor ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-action-id="tyreSet.create"
            className="min-h-11 sm:min-h-9"
            onClick={() => setCreateOpen(true)}
          >
            <Plus className="mr-1 h-3.5 w-3.5" />
            {t('tyreStorage.summary.addSet')}
          </Button>
        ) : null}
      </div>
      <TyreSetChips sets={sets} readOnly={readOnly} setEditSet={setEditSet} nameOtherOwner={nameOtherOwner} />
      <TyreOutboundAssignment order={swapOrder} sets={sets} />
      <SummaryDialogs createOpen={createOpen} setCreateOpen={setCreateOpen} editSet={editSet} setEditSet={setEditSet}
        customerId={createFor} vehicleId={vehicleId} readOnly={readOnly} />
    </div>
  )
}
