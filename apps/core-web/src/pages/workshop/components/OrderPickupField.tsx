import { useTranslation } from 'react-i18next'
import { CalendarClock, Pencil } from 'lucide-react'
import { useAccess } from '@/access/use-access'
import { canUpdateWorkshopOrder } from '@/features/actions/action-role-predicates'
import type { WorkshopOrder } from '@/api/types'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { Label } from '@/components/ui/label'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { fromLocalDateTimeValue } from '@/features/workshop/intake-commitments'
import { formatDateTime } from '@/lib/format'
import { DEFAULT_TIME_ZONE } from '@/lib/i18n/constants'
import { FACT_EDIT_BUTTON } from './order-fact-layout'
import { usePickupEditor } from '../hooks/usePickupEditor'

/** Promised pickup time of the customer (date and time), editable while the order is open. `compact` is for the facts row. */
export function OrderPickupField({ order, canEdit: openForEdit, compact = false }: { order: WorkshopOrder; canEdit: boolean; compact?: boolean }) {
  const { t } = useTranslation('workshop')
  const mayUpdate = canUpdateWorkshopOrder(useAccess())
  const canEdit = openForEdit && mayUpdate
  const current = order.pickup_promised_at ? String(order.pickup_promised_at) : null
  const { open, changeOpen, value, setValue, theirs, save, isPending } = usePickupEditor(order, current)

  const iso = fromLocalDateTimeValue(value, DEFAULT_TIME_ZONE)

  return (
    <div className="flex flex-wrap items-center">
      <div className="font-medium flex items-center" data-testid="order-pickup-value">
        {compact ? null : <CalendarClock className="w-4 h-4 mr-1.5 text-muted-foreground" />}
        {current ? formatDateTime(current) : t(compact ? 'orderPage.facts.none' : 'orderHeader.notSet')}
      </div>
      {canEdit ? (
        <Popover open={open} onOpenChange={changeOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={compact ? FACT_EDIT_BUTTON : 'ml-1 min-h-11'}
              aria-label={compact ? `${t('orderHeader.pickup.label')}: ${t('orderHeader.pickup.edit')}` : undefined}
              data-testid="order-pickup-trigger"
            >
              <Pencil className={compact ? 'size-3.5' : 'mr-1 size-3.5'} />
              {compact ? null : t('orderHeader.pickup.edit')}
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
              {theirs ? (
                <p className="text-sm text-destructive" role="alert" data-testid="order-pickup-conflict">
                  {t('orderHeader.pickup.changed', {
                    value: theirs.value ? formatDateTime(theirs.value) : t('orderHeader.notSet'),
                  })}
                </p>
              ) : null}
              <div className="flex justify-end gap-2">
                {current ? (
                  <Button type="submit" value="clear" variant="outline" className="min-h-11" disabled={isPending}>
                    {t('orderHeader.pickup.clear')}
                  </Button>
                ) : null}
                <Button type="submit" className="min-h-11" disabled={!iso || isPending}>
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
