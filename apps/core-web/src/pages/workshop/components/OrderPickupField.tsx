import { useTranslation } from 'react-i18next'
import { Pencil } from 'lucide-react'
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

function PickupForm({ current, value, setValue, theirs, save, isPending }: Omit<ReturnType<typeof usePickupEditor>, 'open' | 'changeOpen'> & { current: string | null }) {
  const { t } = useTranslation('workshop')
  const iso = fromLocalDateTimeValue(value, DEFAULT_TIME_ZONE)
  return (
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
  )
}

/** Promised pickup time of the customer (date and time) in the facts row, editable while the order is open. */
export function OrderPickupField({ order, canEdit }: { order: WorkshopOrder; canEdit: boolean }) {
  const { t } = useTranslation('workshop')
  const mayUpdate = canUpdateWorkshopOrder(useAccess())
  const current = order.pickup_promised_at ? String(order.pickup_promised_at) : null
  const { open, changeOpen, ...editor } = usePickupEditor(order, current)

  return (
    <div className="flex flex-wrap items-center">
      <div className="font-medium flex items-center" data-testid="order-pickup-value">
        {current ? formatDateTime(current) : t('orderPage.facts.none')}
      </div>
      {canEdit && mayUpdate ? (
        <Popover open={open} onOpenChange={changeOpen}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className={FACT_EDIT_BUTTON}
              aria-label={`${t('orderHeader.pickup.label')}: ${t('orderHeader.pickup.edit')}`}
              data-testid="order-pickup-trigger"
            >
              <Pencil className="size-3.5" />
            </Button>
          </PopoverTrigger>
          <PopoverContent className="w-72" data-testid="order-pickup-editor">
            <PickupForm current={current} {...editor} />
          </PopoverContent>
        </Popover>
      ) : null}
    </div>
  )
}
