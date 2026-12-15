import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { CalendarClock, Pencil } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import { canUpdateWorkshopOrder } from '@/features/actions/action-role-predicates'
import { useUpdateWorkshopOrder } from '@/api/workshop'
import type { WorkshopOrder } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { fromLocalDateTimeValue, toLocalDateTimeValue } from '@/features/workshop/intake-commitments'
import { formatDateTime } from '@/lib/format'
import { getPermissionAwareErrorMessage } from '@/lib/error-utils'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'

/** Promised pickup time of the customer (date and time), editable while the order is open. */
export function OrderPickupField({ order, canEdit: openForEdit }: { order: WorkshopOrder; canEdit: boolean }) {
  const { t } = useTranslation('workshop')
  const mayUpdate = canUpdateWorkshopOrder(useAccess())
  const canEdit = openForEdit && mayUpdate
  const updateOrder = useUpdateWorkshopOrder()
  const current = order.pickup_promised_at ? String(order.pickup_promised_at) : null
  const [open, setOpen] = React.useState(false)
  const [value, setValue] = React.useState('')

  React.useEffect(() => {
    if (open) setValue(toLocalDateTimeValue(current, DEFAULT_TIME_ZONE))
  }, [open, current])

  const save = async (pickupPromisedAt: string | null) => {
    try {
      await updateOrder.mutateAsync({ id: order.id, pickupPromisedAt })
      setOpen(false)
    } catch (error: unknown) {
      toast.error(getPermissionAwareErrorMessage(error, t('orderHeader.pickup.saveFailed')))
    }
  }

  const iso = fromLocalDateTimeValue(value, DEFAULT_TIME_ZONE)

  return (
    <div className="flex flex-wrap items-center">
      <div className="font-medium flex items-center" data-testid="order-pickup-value">
        <CalendarClock className="w-4 h-4 mr-1.5 text-muted-foreground" />
        {current ? formatDateTime(current) : t('orderHeader.notSet')}
      </div>
      {canEdit ? (
        <Popover open={open} onOpenChange={setOpen}>
          <PopoverTrigger asChild>
            <Button type="button" variant="ghost" size="sm" className="ml-1 min-h-11" data-testid="order-pickup-trigger">
              <Pencil className="mr-1 size-3.5" />
              {t('orderHeader.pickup.edit')}
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-72" data-testid="order-pickup-editor">
            <form
              className="space-y-3"
              onSubmit={(event) => {
                event.preventDefault()
                const submitter = (event.nativeEvent as SubmitEvent).submitter as HTMLButtonElement | null
                if (submitter?.value === 'clear') void save(null)
                else if (iso) void save(iso)
              }}
            >
              <div className="space-y-1">
                <Label htmlFor="order-pickup-input">{t('orderHeader.pickup.label')}</Label>
                <Input
                  id="order-pickup-input"
                  type="datetime-local"
                  className="min-h-11"
                  value={value}
                  onChange={(event) => setValue(event.target.value)}
                />
              </div>
              <div className="flex justify-end gap-2">
                {current ? (
                  <Button type="submit" value="clear" variant="outline" className="min-h-11" disabled={updateOrder.isPending}>
                    {t('orderHeader.pickup.clear')}
                  </Button>
                ) : null}
                <Button type="submit" className="min-h-11" disabled={!iso || updateOrder.isPending}>
                  {t('orderHeader.pickup.save')}
                </Button>
              </div>
            </form>
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  )
}
