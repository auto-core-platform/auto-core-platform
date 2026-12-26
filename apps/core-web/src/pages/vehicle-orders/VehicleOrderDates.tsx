import { useId, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { useAccess } from '@/access/use-access'
import { useChangeVehicleOrderDate, type ChangeVehicleOrderDateInput, type VehicleOrder } from '@/api/vehicle-orders'
import { SubmitButtonPending } from '@/components/data-table/data-table-states'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { DateField } from '@/components/ui/date-field'
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { Label } from '@/components/ui/label'
import { REQUIRED_LABEL_CLASS } from '@/components/ui/required-label'
import { Textarea } from '@/components/ui/textarea'
import type { EntityActionDefinition } from '@/features/actions/entity-action'
import { RegistryActionButton } from '@/features/actions/RegistryActionButton'
import { usePublishCurrentRecordActions } from '@/features/actions/use-current-record-actions'
import { createVehicleOrderDateAction } from '@/features/actions/vehicle-order-actions'
import { getErrorMessage } from '@/lib/error-utils'
import { formatDateTime, formatIsoDateOnlyLocalized } from '@/lib/format/display'

type Kind = ChangeVehicleOrderDateInput['kind']

const KINDS = ['PROMISED', 'EXPECTED'] as const

/** A change of a promised date that is already set needs a reason. */
function missingInput(date: string, needsReason: boolean, reason: string) {
  if (!date) return 'orders.dates.dateMissing' as const
  if (needsReason && !reason.trim()) return 'orders.dates.reasonMissing' as const
  return null
}

function DateDialog({ order, kind, onClose }: { order: VehicleOrder; kind: Kind; onClose: () => void }) {
  const { t } = useTranslation('vehicleStock')
  const change = useChangeVehicleOrderDate()
  const current = kind === 'PROMISED' ? order.promised_date : order.expected_date
  const [date, setDate] = useState(current ?? '')
  const [reason, setReason] = useState('')
  const dateId = useId()
  const reasonId = useId()
  const hintId = useId()
  const needsReason = kind === 'PROMISED' && Boolean(current)
  const missingKey = missingInput(date, needsReason, reason)
  const missing = missingKey ? t(missingKey) : null

  const submit = async () => {
    try {
      await change.mutateAsync({ id: order.id, data: { kind, date, reason: reason.trim() || undefined } })
      onClose()
    } catch (error) {
      toast.error(getErrorMessage(error, t('orders.saveFailed')))
    }
  }

  return (
    <Dialog open onOpenChange={(open) => (open ? undefined : onClose())}>
      <DialogContent data-testid="vehicle-order-date-dialog">
        <DialogHeader>
          <DialogTitle>{t(`orders.dates.${kind}`)}</DialogTitle>
        </DialogHeader>
        <div className="space-y-2">
          <Label htmlFor={dateId} className={REQUIRED_LABEL_CLASS}>
            {t('orders.dates.date')}
          </Label>
          <DateField id={dateId} required value={date} onChange={setDate} />
          <Label htmlFor={reasonId} className={needsReason ? REQUIRED_LABEL_CLASS : undefined}>
            {t('orders.dates.reason')}
          </Label>
          <Textarea
            id={reasonId}
            rows={2}
            maxLength={500}
            aria-required={needsReason || undefined}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
          />
        </div>
        <DialogFooter className="gap-2 max-sm:flex-col">
          <Button type="button" variant="outline" className="max-sm:min-h-11" onClick={onClose}>
            {t('orders.keep')}
          </Button>
          <div className="flex flex-col gap-1 sm:items-end">
            <SubmitButtonPending
              pending={change.isPending}
              label={t('orders.dates.save')}
              className="max-sm:min-h-11"
              disabled={missing !== null}
              describedBy={disabledReasonDescribedBy(hintId, missing)}
              onClick={submit}
            />
            <DisabledReason id={hintId} reason={missing} />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

function DateHistory({ changes }: { changes: VehicleOrder['date_changes'] }) {
  const { t, i18n } = useTranslation('vehicleStock')
  const day = (value: string | null) =>
    value ? formatIsoDateOnlyLocalized(value, i18n.language) : t('orders.noDate')
  if (changes.length === 0) return <p className="text-sm text-muted-foreground">{t('orders.dates.noHistory')}</p>
  return (
    <ul className="space-y-2 text-sm" data-testid="vehicle-order-date-history">
      {changes.map((change) => (
        <li key={change.id} className="border-t pt-2">
          <span className="font-medium">{t(`orders.dates.${change.kind}`)}</span>: {day(change.old_date)} →{' '}
          {day(change.new_date)}
          <span className="block text-muted-foreground">
            {[
              change.user_name,
              formatDateTime(change.createdAt),
              change.reason,
            ]
              .filter(Boolean)
              .join(' · ')}
          </span>
        </li>
      ))}
    </ul>
  )
}

/** Strg+K offers "change date" once per date, so the two can be told apart. */
function usePublishDateActions(order: VehicleOrder, access: ReturnType<typeof useAccess>, open: (kind: Kind) => void) {
  const { t } = useTranslation('vehicleStock')
  const definitions = useMemo(() => {
    const changeDate = createVehicleOrderDateAction(t)
    return KINDS.map(
      (kind): EntityActionDefinition<{ id: string; status: string }, { open: (kind: Kind) => void }> => ({
        id: `${changeDate.id}.${kind}`,
        kind: changeDate.kind,
        label: changeDate.label,
        paletteLabel: `${t('orders.dates.change')}: ${t(`orders.dates.${kind}`)}`,
        icon: changeDate.icon,
        isAllowed: changeDate.isAllowed,
        isEnabled: changeDate.isEnabled,
        run: (_record, context) => context.open(kind),
      }),
    )
  }, [t])
  const context = useMemo(() => ({ open }), [open])
  const record = useMemo(() => ({ id: order.id, status: order.status }), [order.id, order.status])
  usePublishCurrentRecordActions('vehicle_order', record, definitions, context, access, t('orders.title'))
}

export function VehicleOrderDates({ order }: { order: VehicleOrder }) {
  const { t, i18n } = useTranslation('vehicleStock')
  const access = useAccess()
  const [editing, setEditing] = useState<Kind | null>(null)
  const changeAction = createVehicleOrderDateAction(t)
  usePublishDateActions(order, access, setEditing)
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">{t('orders.sections.dates')}</CardTitle>
      </CardHeader>
      <CardContent className="space-y-3">
        {KINDS.map((kind) => {
          const value = kind === 'PROMISED' ? order.promised_date : order.expected_date
          return (
            <div key={kind} className="flex flex-wrap items-center justify-between gap-2" data-testid={`order-date-${kind}`}>
              <div>
                <div className="text-sm text-muted-foreground">{t(`orders.dates.${kind}`)}</div>
                <div className="font-medium">
                  {value ? formatIsoDateOnlyLocalized(value, i18n.language) : t('orders.noDate')}
                </div>
              </div>
              <RegistryActionButton
                action={changeAction}
                record={order}
                runContext={{ open: () => setEditing(kind) }}
                access={access}
                className="max-sm:min-h-11"
                size="sm"
                aria-label={`${t('orders.dates.change')}: ${t(`orders.dates.${kind}`)}`}
              />
            </div>
          )
        })}
        <DateHistory changes={order.date_changes} />
        {editing ? <DateDialog order={order} kind={editing} onClose={() => setEditing(null)} /> : null}
      </CardContent>
    </Card>
  )
}
