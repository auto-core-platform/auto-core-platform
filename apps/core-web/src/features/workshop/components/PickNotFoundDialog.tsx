import { useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { can } from '@/access/access'
import { useAccess } from '@/access/use-access'
import { useAdjustInventoryStock } from '@/api/inventory'
import { workshopKeys } from '@/api/workshop/keys'
import { useReportPickNotFound, type PickNotFoundResult } from '@/api/workshop-pick-not-found'
import { Button } from '@/components/ui/button'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason } from '@/components/ui/disabled-reason'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { ENTITY_ACTION_IDS } from '@/features/actions/entity-action'
import type { PickNotFoundTarget, usePickNotFound } from '@/features/workshop/use-pick-not-found'
import { partsDemandForOrderPath } from '@/lib/app-route-paths'
import { getErrorMessage } from '@/lib/error-utils'
import { formatQuantity } from '@/lib/format/display'
import { parseGermanQuantity } from '@/lib/german-quantity'

export interface PickNotFoundDialogProps {
  orderId: string
  orderNumber: string
  target: PickNotFoundTarget
  onClose: () => void
  /** The report is in: the line can take only what is there. */
  onReported: (lineId: string, countedQuantity: number) => void
  /** Pick the line from another bin instead. */
  onUseBin: (lineId: string, binId: string, quantity: number) => void
}

type Report = PickNotFoundResult & { counted: number }

function CorrectStockButton({ orderId, report, note }: { orderId: string; report: Report; note: string }) {
  const { t } = useTranslation('workshop')
  const adjust = useAdjustInventoryStock(report.catalogItemId)
  const queryClient = useQueryClient()
  if (!can(useAccess(), 'stock.adjust')) return null
  if (adjust.isSuccess) {
    return (
      <p role='status' className='text-sm text-success'>
        {t('pick.notFound.corrected')}
      </p>
    )
  }
  return (
    <div className='space-y-1'>
      <Button
        type='button'
        variant='outline'
        className='w-full max-md:min-h-11'
        data-action-id={ENTITY_ACTION_IDS.workshopPartLineNotFound}
        disabled={adjust.isPending}
        onClick={() =>
          adjust.mutate(
            {
              locationId: report.locationId,
              countedQuantity: report.counted,
              expectedQuantity: Number(report.expectedQuantity),
              reason: 'SHRINKAGE',
              note,
            },
            {
              onSuccess: () =>
                void queryClient.invalidateQueries({ queryKey: workshopKeys.pickAvailability(orderId) }),
            },
          )
        }
      >
        {t('pick.notFound.correct', { qty: formatQuantity(report.counted) })}
      </Button>
      {adjust.error ? (
        <p role='alert' className='text-sm text-destructive'>
          {getErrorMessage(adjust.error, t('pick.notFound.correctFailed'))}
        </p>
      ) : null}
    </div>
  )
}

/** After the report: correct the stock, take the part from another bin or order it. */
function NotFoundNextSteps({ report, ...props }: PickNotFoundDialogProps & { report: Report }) {
  const { t } = useTranslation('workshop')
  const access = useAccess()
  const { target, orderId, orderNumber, onClose, onUseBin } = props
  return (
    <div className='space-y-3'>
      <p role='status' className='text-sm'>
        {t('pick.notFound.reported', { count: report.countNumber })}
      </p>
      <CorrectStockButton orderId={orderId} report={report} note={t('pick.notFound.note', { order: orderNumber, bin: target.bin })} />
      {report.otherBins.slice(0, 3).map((bin) => (
        <Button
          key={bin.id}
          data-action-exempt='ui-state'
          type='button'
          variant='outline'
          className='h-auto min-h-11 w-full whitespace-normal md:min-h-9'
          onClick={() => {
            onUseBin(target.lineId, bin.id, Math.min(target.openQuantity, Number(bin.available)))
            onClose()
          }}
        >
          {t('pick.notFound.useBin', {
            bin: bin.parentName ? `${bin.parentName} · ${bin.name}` : bin.name,
            qty: formatQuantity(bin.available),
          })}
        </Button>
      ))}
      {can(access, 'parts.requisition.purchase') ? (
        <Button asChild variant='outline' className='w-full max-md:min-h-11'>
          <Link to={partsDemandForOrderPath(orderId)}>
            {t('pick.notFound.order')}
          </Link>
        </Button>
      ) : null}
      <DialogFooter>
        <Button data-action-exempt='ui-state' type='button' className='max-md:min-h-11' onClick={onClose}>
          {t('pick.notFound.done')}
        </Button>
      </DialogFooter>
    </div>
  )
}

/** "Wie viele sind da?" */
function NotFoundQuantityForm({
  onReport,
  ...props
}: PickNotFoundDialogProps & { onReport: (report: Report) => void }) {
  const { t } = useTranslation('workshop')
  const { orderId, target, onClose, onReported } = props
  const report = useReportPickNotFound(orderId)
  const [raw, setRaw] = useState('0')
  const counted = parseGermanQuantity(raw)
  const invalid = raw.trim() === '' || !Number.isFinite(counted) || counted < 0
  const reason = invalid ? t('pick.notFound.invalid') : null

  const submit = async () => {
    if (invalid || report.isPending) return
    try {
      const result = await report.mutateAsync({
        lineId: target.lineId,
        locationId: target.locationId,
        countedQuantity: counted,
      })
      onReported(target.lineId, Math.min(counted, target.openQuantity))
      onReport({ ...result, counted })
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t('pick.notFound.failed')))
    }
  }

  return (
    <form
      noValidate
      className='space-y-3'
      onSubmit={(event) => {
        event.preventDefault()
        // The dialog sits inside the pick form: its submit must not confirm the pick.
        event.stopPropagation()
        void submit()
      }}
    >
      <div className='space-y-1'>
        <Label htmlFor='pick-not-found-qty'>{t('pick.notFound.question')}</Label>
        <Input
          id='pick-not-found-qty'
          inputMode='decimal'
          autoComplete='off'
          aria-required
          aria-invalid={invalid || undefined}
          className='h-11 text-right tabular-nums md:h-9'
          value={raw}
          onChange={(event) => setRaw(event.target.value)}
          onFocus={(event) => event.currentTarget.select()}
        />
      </div>
      <DialogFooter className='gap-2'>
        <Button
          data-action-exempt='ui-state'
          type='button'
          variant='outline'
          className='max-md:min-h-11'
          onClick={onClose}
        >
          {t('pick.drawer.cancel')}
        </Button>
        <Button
          type='submit'
          className='max-md:min-h-11'
          disabled={invalid || report.isPending}
          aria-describedby={reason ? 'pick-not-found-reason' : undefined}
        >
          {t('pick.notFound.report')}
        </Button>
      </DialogFooter>
      <DisabledReason id='pick-not-found-reason' reason={reason} className='text-right' />
    </form>
  )
}

export function PickNotFoundDialog(props: PickNotFoundDialogProps) {
  const { t } = useTranslation('workshop')
  const [report, setReport] = useState<Report | null>(null)
  const { target, onClose } = props
  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent className='max-w-sm' aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle className='break-words pr-8'>
            {t('pick.notFound.title', { itemNo: target.itemNo, bin: target.bin })}
          </DialogTitle>
        </DialogHeader>
        {report ? (
          <NotFoundNextSteps {...props} report={report} />
        ) : (
          <NotFoundQuantityForm {...props} onReport={setReport} />
        )}
      </DialogContent>
    </Dialog>
  )
}

/** The open report of the pick drawer, if any. */
export function PickNotFoundSlot({
  notFound,
  orderId,
  order,
  onReported,
  onUseBin,
}: Pick<PickNotFoundDialogProps, 'onReported' | 'onUseBin'> & {
  notFound: ReturnType<typeof usePickNotFound>
  orderId: string | null | undefined
  order: { order_number?: string | null } | null | undefined
}) {
  if (!notFound.target || !orderId) return null
  return (
    <PickNotFoundDialog
      key={notFound.target.lineId}
      orderId={orderId}
      orderNumber={order?.order_number ?? ''}
      target={notFound.target}
      onClose={notFound.close}
      onReported={onReported}
      onUseBin={onUseBin}
    />
  )
}
