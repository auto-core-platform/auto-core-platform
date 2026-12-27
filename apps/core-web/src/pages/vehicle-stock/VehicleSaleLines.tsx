import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'

import {
  useChangeVehicleSaleLine,
  useCreateVehicleSaleInternalOrder,
  type VehicleSale,
  type VehicleSaleLine,
  type VehicleSaleLineChange,
} from '@/api/vehicle-stock'
import { useConfirmVehicleSaleNova, useSaveVehicleSaleNova, type SaveVehicleSaleNova } from '@/api/vehicle-sale-nova'
import { CapabilityGate } from '@/components/CapabilityGate'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { useActionAccess } from '@/features/actions/use-action-access'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import {
  createVehicleSaleLineActions,
  type VehicleSaleLineRunContext,
} from '@/features/actions/vehicle-sale-line-actions'
import { formatNumber } from '@/lib/format'
import { formatCurrency } from '@/lib/utils'
import { getErrorMessage } from '@/lib/error-utils'
import { awaitsInternalOrder, extraLines, isNonRevenue, isPassThrough, signedLineTotal } from './vehicle-sale-lines'
import { useLineTypeLabel } from './vehicle-sale-line-form'
import { VehicleSaleLineDialog } from './VehicleSaleLineDialog'
import { VehicleSaleNovaDetail } from './VehicleSaleNovaDetail'
import { VehicleSaleNovaDialog } from './VehicleSaleNovaDialog'
import { VehicleSaleRemoveLineDialog } from './VehicleSaleRemoveLineDialog'

type LinesProps = {
  sale: VehicleSale | undefined
  /** Empty until the draft was saved for the first time. */
  saleId: string
  locked: boolean
  /** Further positions need standard VAT; on a margin sale they can only be removed. */
  standard: boolean
  /** Stores the sale form first, so a typed price is not lost or refused. */
  beforeChange: () => Promise<unknown>
}

/** Positions a discount can take: no discount, no money paid for the buyer, no NoVA, none taken yet; the car first. */
function discountTargets(sale: VehicleSale | undefined): VehicleSaleLine[] {
  const lines = sale?.lines ?? []
  const taken = new Set(lines.map((line) => line.discount_target_line_id))
  return lines.filter(
    (line) => line.line_type !== 'DISCOUNT' && !isNonRevenue(line) && !(line.id && taken.has(line.id)),
  )
}

/** The NoVA position, when it is the one being changed: it has its own dialog. */
function editedNova(sale: VehicleSale | undefined, dialog: { lineId: string | null } | null): VehicleSaleLine | null {
  return sale?.lines?.find((line) => line.id === dialog?.lineId && line.line_type === 'NOVA') ?? null
}

/** Which dialog is open, and the requests behind it and the remove buttons. */
function useLineChanges(sale: VehicleSale | undefined, saleId: string, beforeChange: LinesProps['beforeChange']) {
  const { t } = useTranslation('vehicleStock')
  const mutation = useChangeVehicleSaleLine(saleId)
  const createOrder = useCreateVehicleSaleInternalOrder(saleId)
  const saveNova = useSaveVehicleSaleNova(saleId)
  const confirmNova = useConfirmVehicleSaleNova(saleId)
  const [novaOpen, setNovaOpen] = useState(false)
  const [dialog, setDialog] = useState<{ lineId: string | null } | null>(null)
  /** The position whose removal needs an answer about the open internal order. */
  const [removal, setRemoval] = useState<VehicleSaleLine | null>(null)
  const [pending, setPending] = useState(false)

  const run = async (request: () => Promise<unknown>, failed: string) => {
    setPending(true)
    try {
      await beforeChange()
      await request()
    } catch (error) {
      toast.error(getErrorMessage(error, failed))
    } finally {
      setPending(false)
    }
  }
  const apply = (change: VehicleSaleLineChange) =>
    run(async () => {
      await mutation.mutateAsync(change)
      setDialog(null)
      setRemoval(null)
    }, t('sale.lines.failed'))
  const remove = (lineId: string) => {
    const line = sale?.lines?.find((row) => row.id === lineId)
    if (line?.internal_order?.open) setRemoval(line)
    else void apply({ type: 'remove', lineId })
  }
  const createInternalOrder = () =>
    void run(async () => {
      const updated = await createOrder.mutateAsync({
        task_title: t('sale.lines.internalOrder.taskTitle', { saleNumber: sale?.sale_number ?? '' }),
      })
      toast.success(t('sale.lines.internalOrder.created', { number: updated.open_internal_order?.order_number ?? '' }))
    }, t('sale.lines.internalOrder.failed'))

  const takeNova = (data: SaveVehicleSaleNova) =>
    void run(async () => {
      await saveNova.mutateAsync(data)
      setNovaOpen(false)
      setDialog(null)
    }, t('sale.lines.failed'))
  const keepNova = () => void run(() => confirmNova.mutateAsync(), t('sale.lines.failed'))

  // Cmd+K keeps the context it got first, so the context stays the same and reaches the current requests here.
  const latest = useRef({ remove, createInternalOrder, keepNova })
  useEffect(() => {
    latest.current = { remove, createInternalOrder, keepNova }
  })
  const context = useMemo<VehicleSaleLineRunContext>(
    () => ({
      openAdd: () => setDialog({ lineId: null }),
      openEdit: (lineId) => setDialog({ lineId }),
      remove: (lineId) => latest.current.remove(lineId),
      createInternalOrder: () => latest.current.createInternalOrder(),
      openAddNova: () => setNovaOpen(true),
      confirmNova: () => latest.current.keepNova(),
    }),
    [],
  )

  return {
    dialog,
    removal,
    pending,
    apply,
    context,
    novaOpen,
    takeNova,
    close: () => {
      setDialog(null)
      setNovaOpen(false)
    },
    closeRemoval: () => setRemoval(null),
  }
}

/** The internal order a position is on. */
function LineOrderLink({ order }: { order: VehicleSaleLine['internal_order'] }) {
  const { t } = useTranslation('vehicleStock')
  if (!order) return null
  return (
    <Link
      to={`/workshop/orders/${order.id}`}
      className="inline-flex min-h-11 items-center text-xs underline underline-offset-4"
    >
      {order.open
        ? t('sale.lines.internalOrder.onOrder', { number: order.order_number })
        : t('sale.lines.internalOrder.done', { number: order.order_number })}
    </Link>
  )
}

function LineRow({
  line,
  targetName,
  hasDiscount,
  editable,
  pending,
  context,
}: {
  line: VehicleSaleLine
  targetName: string | null
  hasDiscount: boolean
  editable: boolean
  pending: boolean
  context: VehicleSaleLineRunContext
}) {
  const { t } = useTranslation('vehicleStock')
  const access = useActionAccess()
  const typeLabel = useLineTypeLabel()
  const actions = useMemo(() => createVehicleSaleLineActions(t), [t])
  const record = { id: line.id ?? '', canChange: !pending, name: line.description, hasDiscount }
  const quantity = Number(line.quantity)
  const detail = [
    typeLabel(line.line_type),
    quantity === 1 ? null : `${formatNumber(quantity)} × ${formatCurrency(line.unit_price_gross)}`,
    targetName ? t('sale.lines.discountOn', { name: targetName }) : null,
    isPassThrough(line) ? t('sale.lines.passThroughDetail', { reference: line.pass_through_reference }) : null,
  ]
  const button = { record, runContext: context, access, variant: 'ghost' as const, className: 'h-11 w-11 shrink-0 p-0', iconClassName: 'mr-0', labelClassName: 'sr-only' }
  return (
    <li className="flex items-center gap-2 py-2">
      <div className="min-w-0 flex-1">
        <div className="break-words font-medium">{line.description}</div>
        <div className="text-xs text-muted-foreground">{detail.filter(Boolean).join(' · ')}</div>
        <VehicleSaleNovaDetail nova={line.nova} />
        <LineOrderLink order={line.internal_order} />
      </div>
      <span className="whitespace-nowrap">{formatCurrency(signedLineTotal(line))}</span>
      {editable ? (
        <RegistryActionButton action={actions.edit} label={t('sale.lines.editAria', { name: line.description })} {...button} />
      ) : null}
      <RegistryActionButton action={actions.remove} label={t('sale.lines.removeAria', { name: line.description })} {...button} />
    </li>
  )
}

function LineList({
  sale,
  locked,
  standard,
  pending,
  context,
}: Pick<LinesProps, 'sale' | 'locked' | 'standard'> & { pending: boolean; context: VehicleSaleLineRunContext }) {
  const typeLabel = useLineTypeLabel()
  const { t } = useTranslation('vehicleStock')
  const extras = extraLines(sale)
  if (extras.length === 0) return null
  const targetName = (line: VehicleSaleLine) => {
    const target = sale?.lines?.find((row) => row.id === line.discount_target_line_id)
    if (!target) return null
    return target.line_type === 'VEHICLE' ? typeLabel('VEHICLE') : target.description
  }
  return (
    <>
      <ul className="divide-y border-y">
        {extras.map((line) =>
          locked ? (
            <li key={line.id} className="flex items-center gap-2 py-2">
              <span className="min-w-0 flex-1 break-words">
                {line.description} <LineOrderLink order={line.internal_order} />
              </span>
              <span className="whitespace-nowrap">{formatCurrency(signedLineTotal(line))}</span>
            </li>
          ) : (
            <LineRow
              key={line.id}
              line={line}
              targetName={targetName(line)}
              hasDiscount={extras.some((other) => other.discount_target_line_id === line.id)}
              editable={standard}
              pending={pending}
              context={context}
            />
          ),
        )}
      </ul>
      <div className="flex justify-between gap-2 font-semibold" data-testid="sale-lines-total">
        <span>{t('sale.lines.total')}</span>
        <span>{formatCurrency(sale?.total_gross ?? sale?.sale_price ?? 0)}</span>
      </div>
      <p className="text-xs text-muted-foreground">{t('sale.lines.notInContract')}</p>
    </>
  )
}

function AddLine({ saleId, pending, context }: { saleId: string; pending: boolean; context: VehicleSaleLineRunContext }) {
  const { t } = useTranslation('vehicleStock')
  const access = useActionAccess()
  const reasonId = useId()
  const actions = useMemo(() => createVehicleSaleLineActions(t), [t])
  const record = useMemo(() => ({ id: saleId, canChange: Boolean(saleId) && !pending }), [saleId, pending])
  const published = useMemo(() => (saleId ? [actions.add] : []), [actions.add, saleId])
  usePublishCurrentRecordActions('vehicle_sale', record, published, context, access, t('sale.title'))
  const reason = saleId ? null : t('sale.lines.saveFirst')
  if (!actions.add.isAllowed(access)) return null
  return (
    <div className="space-y-1">
      <RegistryActionButton
        action={actions.add}
        record={record}
        runContext={context}
        access={access}
        className="min-h-11"
        aria-describedby={disabledReasonDescribedBy(reasonId, reason)}
      />
      <DisabledReason id={reasonId} reason={reason} />
    </div>
  )
}

type SaleActionProps = { sale: VehicleSale; pending: boolean; context: VehicleSaleLineRunContext }

/** A button for the whole sale that is also in Cmd+K. */
function SaleActionButton({
  sale,
  pending,
  context,
  action,
  label,
}: SaleActionProps & {
  action: ReturnType<typeof createVehicleSaleLineActions>['add'] | null
  label?: string
}) {
  const { t } = useTranslation('vehicleStock')
  const access = useActionAccess()
  const record = useMemo(() => ({ id: sale.id, canChange: !pending }), [sale.id, pending])
  const published = useMemo(() => (action ? [action] : []), [action])
  usePublishCurrentRecordActions('vehicle_sale', record, published, context, access, t('sale.title'))
  if (!action?.isAllowed(access)) return null
  return (
    <RegistryActionButton
      action={action}
      label={label}
      record={record}
      runContext={context}
      access={access}
      variant="outline"
      className="min-h-11"
    />
  )
}

/** Adds the NoVA position, or keeps its amount once the sale changed. */
function NovaButton(props: SaleActionProps) {
  const { t } = useTranslation('vehicleStock')
  const actions = useMemo(() => createVehicleSaleLineActions(t), [t])
  const nova = props.sale.lines?.find((line) => line.line_type === 'NOVA')
  if (!nova) return <SaleActionButton {...props} action={actions.addNova} />
  return <SaleActionButton {...props} action={nova.nova?.state === 'CHECK' ? actions.confirmNova : null} />
}

/** Puts what is not on the car's internal order yet on it (AUT-4551). */
function InternalOrderButton(props: SaleActionProps) {
  const { t } = useTranslation('vehicleStock')
  const actions = useMemo(() => createVehicleSaleLineActions(t), [t])
  return (
    <SaleActionButton
      {...props}
      action={actions.createInternalOrder}
      label={props.sale.open_internal_order ? t('sale.lines.internalOrder.addTo') : undefined}
    />
  )
}

/** The dialog for the position that is added or changed; NoVA has its own. */
function LineDialogs({
  sale,
  saleId,
  changes,
}: {
  sale: VehicleSale | undefined
  saleId: string
  changes: ReturnType<typeof useLineChanges>
}) {
  const { dialog } = changes
  const nova = editedNova(sale, dialog)
  if (sale && (changes.novaOpen || nova)) {
    return (
      <VehicleSaleNovaDialog
        saleId={saleId}
        vehicleId={sale.vehicle_id}
        line={nova}
        pending={changes.pending}
        onSubmit={changes.takeNova}
        onClose={changes.close}
      />
    )
  }
  if (!dialog) return null
  return (
    <VehicleSaleLineDialog
      saleId={saleId}
      // No id means adding: the car of a sale without stored lines has none either.
      line={dialog.lineId === null ? null : (sale?.lines?.find((line) => line.id === dialog.lineId) ?? null)}
      targets={discountTargets(sale)}
      pending={changes.pending}
      onSubmit={(change) => void changes.apply(change)}
      onClose={changes.close}
    />
  )
}

/** The positions below the price field, which is the car's own row. A sale with only the car needs no click here. */
export function VehicleSaleLines({ sale, saleId, locked, standard, beforeChange }: LinesProps) {
  const changes = useLineChanges(sale, saleId, beforeChange)
  const { context } = changes
  const canAdd = standard && !locked
  if (!canAdd && extraLines(sale).length === 0) return null
  return (
    <div className="space-y-2 text-sm">
      <LineList sale={sale} locked={locked} standard={standard} pending={changes.pending} context={context} />
      <div className="flex flex-wrap items-start gap-2">
        {canAdd ? <AddLine saleId={saleId} pending={changes.pending} context={context} /> : null}
        {canAdd && sale ? (
          <CapabilityGate capability="nova">
            <NovaButton sale={sale} pending={changes.pending} context={context} />
          </CapabilityGate>
        ) : null}
        {!locked && sale && extraLines(sale).some(awaitsInternalOrder) ? (
          <InternalOrderButton sale={sale} pending={changes.pending} context={context} />
        ) : null}
      </div>
      {changes.removal ? (
        <VehicleSaleRemoveLineDialog
          line={changes.removal}
          pending={changes.pending}
          onSubmit={(change) => void changes.apply(change)}
          onClose={changes.closeRemoval}
        />
      ) : null}
      <LineDialogs sale={sale} saleId={saleId} changes={changes} />
    </div>
  )
}
