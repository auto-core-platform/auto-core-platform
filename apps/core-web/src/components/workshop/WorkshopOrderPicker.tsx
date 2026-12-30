import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronsUpDown, X } from 'lucide-react'
import { useTranslation } from 'react-i18next'

import { useBays } from '@/api/bays'
import type { WorkshopOrder } from '@/api/types'
import { useWorkshopOrders } from '@/api/workshop'
import { StatusBadge } from '@/components/status/StatusBadge'
import { Button } from '@/components/ui/button'
import { Command, CommandEmpty, CommandGroup, CommandInput, CommandItem, CommandList } from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { formatDate, formatLocalDateInZone } from '@/lib/format'
import { DEFAULT_TIME_ZONE, ensureNamespaceLoaded } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { isOpenWorkshopOrderStatus } from '@/features/actions/action-role-predicates'

const ORDER_PICKER_PAGE_SIZE = 50

export type WorkshopOrderPickerProps = {
  vehicleId?: string | null
  customerId?: string | null
  value: string
  /** `order` is the picked order (absent when the selection is cleared). */
  onChange: (orderId: string, order?: WorkshopOrder) => void
  preselectToday?: boolean
  /** With `preselectToday`: suggest the vehicle's open order, also one without an appointment today. */
  preselectOpen?: boolean
  disabled?: boolean
  required?: boolean
  id?: string
  ariaLabel?: string
  /** Shown for a preset value whose order is not loaded yet, instead of its id. */
  fallbackLabel?: string
}

function getAppointmentDate(order: WorkshopOrder): string | null {
  return order.scheduledStartAt ?? order.scheduled_start_at ?? null
}

function appointmentDay(order: WorkshopOrder): string | null {
  const start = getAppointmentDate(order)
  return start ? formatLocalDateInZone(new Date(start), DEFAULT_TIME_ZONE) : null
}

function findTodayOrder(orders: WorkshopOrder[]): WorkshopOrder | undefined {
  const today = formatLocalDateInZone(new Date(), DEFAULT_TIME_ZONE)
  return orders.find((order) => appointmentDay(order) === today)
}

/** Today's open order, else the only open one; an order booked for a later day is not the current visit. */
function findOpenOrder(orders: WorkshopOrder[]): WorkshopOrder | undefined {
  const today = formatLocalDateInZone(new Date(), DEFAULT_TIME_ZONE)
  const open = orders.filter((order) => isOpenWorkshopOrderStatus(order.status) && (appointmentDay(order) ?? today) <= today)
  return findTodayOrder(open) ?? (open.length === 1 ? open[0] : undefined)
}

function formatTriggerLabel(selectedOrder: WorkshopOrder | undefined, value: string, placeholder: string, fallbackLabel = value): string {
  if (!selectedOrder) return value ? fallbackLabel : placeholder
  const appointment = getAppointmentDate(selectedOrder)
  return appointment ? `${selectedOrder.order_number} · ${formatDate(appointment)}` : selectedOrder.order_number
}

function TriggerLabel({ label, muted }: { label: string; muted: boolean }) {
  return <span className={cn('truncate', muted && 'text-muted-foreground')}>{label}</span>
}

function useBayNameMap() {
  const { data } = useBays()
  return useMemo(() => {
    const map = new Map<string, string>()
    for (const bay of data?.data ?? []) map.set(bay.id, bay.name)
    return map
  }, [data])
}

function usePreselectTodayOrder(params: {
  preselectToday: boolean
  preselectOpen: boolean
  value: string
  orders: WorkshopOrder[]
  scopeKey: string
  onChange: (orderId: string, order?: WorkshopOrder) => void
}) {
  const { preselectToday, preselectOpen, value, orders, scopeKey, onChange } = params
  const didAutoSelectRef = useRef(false)
  useEffect(() => {
    didAutoSelectRef.current = false
  }, [scopeKey])
  useEffect(() => {
    if (!preselectToday || value || didAutoSelectRef.current || orders.length === 0) return
    const suggested = preselectOpen ? findOpenOrder(orders) : findTodayOrder(orders)
    if (suggested) {
      didAutoSelectRef.current = true
      onChange(suggested.id, suggested)
    }
  }, [preselectToday, preselectOpen, value, orders, onChange])

  return (nextValue: string) => {
    didAutoSelectRef.current = true
    onChange(nextValue, orders.find((order) => order.id === nextValue))
  }
}

function useOrderPickerData(vehicleId: string | null | undefined, customerId: string | null | undefined, open: boolean) {
  const filters = useMemo(() => [
    ...(vehicleId ? [{ field: 'vehicle_id', value: vehicleId }] : []),
    ...(customerId ? [{ field: 'customer_id', value: customerId }] : []),
  ], [vehicleId, customerId])

  const { data, isLoading } = useWorkshopOrders(
    { page: 1, pageSize: ORDER_PICKER_PAGE_SIZE, filters },
    { enabled: Boolean(vehicleId || customerId || open) },
  )
  const orders = useMemo(() => data?.data ?? [], [data?.data])
  const bayNameById = useBayNameMap()
  return { orders, isLoading, bayNameById }
}

type WorkshopOrderOptionProps = {
  order: WorkshopOrder
  selected: boolean
  bayName?: string
  noAppointmentLabel: string
  onSelect: (orderId: string) => void
}

function WorkshopOrderOption({ order, selected, bayName, noAppointmentLabel, onSelect }: WorkshopOrderOptionProps) {
  const appointment = getAppointmentDate(order)
  const dateLabel = appointment ? formatDate(appointment) : noAppointmentLabel
  const searchValue = [order.order_number, dateLabel, bayName, order.status].filter(Boolean).join(' ')
  const subtitle = bayName ? `${dateLabel} · ${bayName}` : dateLabel

  return (
    <CommandItem value={searchValue} className="min-h-11 py-2" onSelect={() => onSelect(order.id)}>
      <Check className={cn('mr-1 h-4 w-4 shrink-0', selected ? 'opacity-100' : 'opacity-0')} />
      <div className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="truncate font-medium">{order.order_number}</div>
          <div className="truncate text-xs text-muted-foreground">{subtitle}</div>
        </div>
        <StatusBadge status={order.status} className="shrink-0" />
      </div>
    </CommandItem>
  )
}

function ClearOrderButton({ visible, label, onClear }: { visible: boolean; label: string; onClear: () => void }) {
  if (!visible) return null
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="min-h-11 min-w-11 shrink-0"
      aria-label={label}
      onClick={onClear}
    >
      <X className="h-4 w-4" />
    </Button>
  )
}

type WorkshopOrderCommandContentProps = {
  orders: WorkshopOrder[]
  value: string
  isLoading: boolean
  bayNameById: Map<string, string>
  onSelect: (orderId: string) => void
}

function WorkshopOrderCommandContent({
  orders,
  value,
  isLoading,
  bayNameById,
  onSelect,
}: WorkshopOrderCommandContentProps) {
  const { t } = useTranslation('workshop')
  return (
    <Command>
      <CommandInput placeholder={t('orderPicker.searchPlaceholder')} />
      <CommandList>
        <CommandEmpty>{isLoading ? t('orderPicker.loading') : t('orderPicker.empty')}</CommandEmpty>
        <CommandGroup>
          {orders.map((order) => (
            <WorkshopOrderOption
              key={order.id}
              order={order}
              selected={order.id === value}
              bayName={bayNameById.get(order.bayId ?? order.bay_id ?? '')}
              noAppointmentLabel={t('orderPicker.noAppointment')}
              onSelect={onSelect}
            />
          ))}
        </CommandGroup>
      </CommandList>
    </Command>
  )
}

export function WorkshopOrderPicker({
  vehicleId,
  customerId,
  value,
  onChange,
  preselectToday = false,
  preselectOpen = false,
  disabled = false,
  required,
  id,
  ariaLabel,
  fallbackLabel,
}: WorkshopOrderPickerProps) {
  const { t } = useTranslation(['workshop', 'common'])
  useEffect(() => {
    void ensureNamespaceLoaded('workshop')
  }, [])

  const [open, setOpen] = useState(false)
  const { orders, isLoading, bayNameById } = useOrderPickerData(vehicleId, customerId, open)
  const selectManualOrder = usePreselectTodayOrder({
    preselectToday,
    preselectOpen,
    value,
    orders,
    scopeKey: `${vehicleId ?? ''}:${customerId ?? ''}`,
    onChange,
  })

  const selectedOrder = orders.find((order) => order.id === value)
  const triggerLabel = formatTriggerLabel(selectedOrder, value, t('workshop:orderPicker.placeholder'), fallbackLabel)
  return (
    <div className="flex min-w-0 items-center gap-1">
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            role="combobox"
            aria-expanded={open}
            aria-required={required}
            aria-label={ariaLabel ?? t('workshop:orderPicker.label')}
            disabled={disabled}
            className="min-h-11 min-w-0 flex-1 justify-between font-normal"
          >
            <TriggerLabel label={triggerLabel} muted={!value} />
            <ChevronsUpDown className="ml-2 h-4 w-4 shrink-0 opacity-50" />
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-[min(24rem,calc(100vw-2rem))] p-0" align="start">
          <WorkshopOrderCommandContent
            orders={orders}
            value={value}
            isLoading={isLoading}
            bayNameById={bayNameById}
            onSelect={(orderId) => {
              selectManualOrder(orderId)
              setOpen(false)
            }}
          />
        </PopoverContent>
      </Popover>
      <ClearOrderButton
        visible={Boolean(value && !disabled)}
        label={t('workshop:orderPicker.clear')}
        onClear={() => selectManualOrder('')}
      />
    </div>
  )
}
