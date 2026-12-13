import { useEffect, useRef, useState, type KeyboardEvent } from 'react'
import type { WorkshopSearchResponse } from '@/api/types'
import { isScheduledOrder } from './IntakeVehicleOrder'
import { formatVehicleLabel } from '@/features/vehicle-incomplete/vehicle-incomplete'

type SearchVehicle = WorkshopSearchResponse['data']['vehicles'][number]
type ServiceTarget = { id: string, description: string, customerId: string }

interface Options {
  data: WorkshopSearchResponse | undefined
  /** Hits are stale until the typed term has been searched. */
  settled: { search: string, debouncedSearch: string, isLoading: boolean }
  canCreateOrder: boolean
  onService: (vehicle: ServiceTarget) => void
}

/** Next picked vehicle id for ArrowDown/ArrowUp, wrapping around the list. */
export function nextVehicleId(vehicles: SearchVehicle[], activeId: string | null, step: 1 | -1): string {
  const current = vehicles.findIndex(v => v.id === activeId)
  const start = current === -1 ? (step === 1 ? -1 : 0) : current
  return vehicles[(start + step + vehicles.length) % vehicles.length].id
}

/** Vehicle Enter acts on: the only hit, else the arrow-picked one. */
export function enterTarget(vehicles: SearchVehicle[], activeId: string | null): SearchVehicle | undefined {
  return vehicles.length === 1 ? vehicles[0] : vehicles.find(v => v.id === activeId)
}

/** A live order has no start action here (its link stays a Tab stop); an owner is required. */
export function serviceTarget(vehicle: SearchVehicle, canCreateOrder: boolean): ServiceTarget | null {
  const order = vehicle.active_order
  if (!canCreateOrder || !vehicle.customer || (order && !isScheduledOrder(order))) return null
  return { id: vehicle.id, description: formatVehicleLabel(vehicle), customerId: vehicle.customer.id }
}

const EMPTY_VEHICLES: SearchVehicle[] = []

function isSettled({ search, debouncedSearch, isLoading }: Options['settled']): boolean {
  return search === debouncedSearch && !isLoading
}

type KeyAction = { pick: string } | { service: ServiceTarget } | null

/** What a key press does: pick a hit (arrows) or start the service (Enter). */
export function resolveKeyAction(key: string, vehicles: SearchVehicle[], activeId: string | null, canCreateOrder: boolean): KeyAction {
  if (vehicles.length === 0) return null
  if (key === 'ArrowDown' || key === 'ArrowUp') return { pick: nextVehicleId(vehicles, activeId, key === 'ArrowDown' ? 1 : -1) }
  const target = key === 'Enter' ? enterTarget(vehicles, activeId) : undefined
  const service = target ? serviceTarget(target, canCreateOrder) : null
  return service ? { service } : null
}

/** AUT-1965: focuses the search field and wires ArrowUp/Down + Enter of the intake search. */
export function useIntakeSearchKeys({ data, settled, canCreateOrder, onService }: Options) {
  const vehicles = data?.data.vehicles ?? EMPTY_VEHICLES
  const inputRef = useRef<HTMLInputElement>(null)
  const [pickedId, setPickedId] = useState<string | null>(null)
  const activeId = vehicles.some(v => v.id === pickedId) ? pickedId : null

  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const onKeyDown = (event: KeyboardEvent<HTMLInputElement>) => {
    const action = isSettled(settled) && !event.nativeEvent.isComposing ? resolveKeyAction(event.key, vehicles, activeId, canCreateOrder) : null
    if (!action) return
    event.preventDefault()
    if ('pick' in action) setPickedId(action.pick)
    else onService(action.service)
  }

  return { inputRef, activeId, onKeyDown }
}
