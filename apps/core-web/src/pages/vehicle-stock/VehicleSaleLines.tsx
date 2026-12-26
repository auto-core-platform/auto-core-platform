import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'

import { useChangeVehicleSaleLine, type VehicleSale, type VehicleSaleLine, type VehicleSaleLineChange } from '@/api/vehicle-stock'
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
import { extraLines, signedLineTotal } from './vehicle-sale-lines'
import { useLineTypeLabel } from './vehicle-sale-line-form'
import { VehicleSaleLineDialog } from './VehicleSaleLineDialog'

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

/** Positions a discount can take: everything that is not a discount and has none yet, the car first. */
function discountTargets(sale: VehicleSale | undefined): VehicleSaleLine[] {
  const lines = sale?.lines ?? []
  const taken = new Set(lines.map((line) => line.discount_target_line_id))
  return lines.filter((line) => line.line_type !== 'DISCOUNT' && !(line.id && taken.has(line.id)))
}

/** Which dialog is open, and the requests behind it and the remove buttons. */
function useLineChanges(saleId: string, beforeChange: LinesProps['beforeChange']) {
  const { t } = useTranslation('vehicleStock')
  const mutation = useChangeVehicleSaleLine(saleId)
  const [dialog, setDialog] = useState<{ lineId: string | null } | null>(null)
  const [pending, setPending] = useState(false)

  const apply = async (change: VehicleSaleLineChange) => {
    setPending(true)
    try {
      await beforeChange()
      await mutation.mutateAsync(change)
      setDialog(null)
    } catch (error) {
      toast.error(getErrorMessage(error, t('sale.lines.failed')))
    } finally {
      setPending(false)
    }
  }

  // Cmd+K keeps the context it got first, so the context stays the same and reaches the current request here.
  const latestApply = useRef(apply)
  useEffect(() => {
    latestApply.current = apply
  })
  const context = useMemo<VehicleSaleLineRunContext>(
    () => ({
      openAdd: () => setDialog({ lineId: null }),
      openEdit: (lineId) => setDialog({ lineId }),
      remove: (lineId) => void latestApply.current({ type: 'remove', lineId }),
    }),
    [],
  )

  return { dialog, pending, apply, context, close: () => setDialog(null) }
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
  ]
  const button = { record, runContext: context, access, variant: 'ghost' as const, className: 'h-11 w-11 shrink-0 p-0', iconClassName: 'mr-0', labelClassName: 'sr-only' }
  return (
    <li className="flex items-center gap-2 py-2">
      <div className="min-w-0 flex-1">
        <div className="break-words font-medium">{line.description}</div>
        <div className="text-xs text-muted-foreground">{detail.filter(Boolean).join(' · ')}</div>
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
              <span className="min-w-0 flex-1 break-words">{line.description}</span>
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

/** The positions below the price field, which is the car's own row. A sale with only the car needs no click here. */
export function VehicleSaleLines({ sale, saleId, locked, standard, beforeChange }: LinesProps) {
  const changes = useLineChanges(saleId, beforeChange)
  const { dialog, context } = changes
  const canAdd = standard && !locked
  if (!canAdd && extraLines(sale).length === 0) return null
  return (
    <div className="space-y-2 text-sm">
      <LineList sale={sale} locked={locked} standard={standard} pending={changes.pending} context={context} />
      {canAdd ? <AddLine saleId={saleId} pending={changes.pending} context={context} /> : null}
      {dialog ? (
        <VehicleSaleLineDialog
          // No id means adding: the car of a sale without stored lines has none either.
          line={dialog.lineId === null ? null : (sale?.lines?.find((line) => line.id === dialog.lineId) ?? null)}
          targets={discountTargets(sale)}
          pending={changes.pending}
          onSubmit={(change) => void changes.apply(change)}
          onClose={changes.close}
        />
      ) : null}
    </div>
  )
}
