import type { Access } from '@/access/access'
import type { LucideIcon } from 'lucide-react'
import type { TFunction } from 'i18next'

import type { WorkshopEstimateVersionDetail } from '@/api/workshop-estimates'
import type { CreditNoteResponseDto } from '@/api/useCreditNotes'
import type { Customer, SalesOrder, Vehicle, WorkshopOrder } from '@/api/types'
import {
  executeEntityAction,
  resolveEntityActionChildren,
  type EntityActionChild,
  type EntityActionDefinition,
} from '@/features/actions/entity-action'
import type { CustomerListRow } from '@/features/actions/customer-row-actions'
import {
  estimateVersionToActionRecord,
  type EstimateActionRecord,
} from '@/features/actions/estimate-row-actions'
import type { VehicleListRow } from '@/features/actions/vehicle-row-actions'
import type { WorkshopOrderListRow } from '@/features/actions/work-order-row-actions'
import {
  creditNoteToActionRecord,
  type CreditNoteActionRecord,
  type CreditNoteRowActionContext,
} from '@/features/actions/credit-note-row-actions'
import { vehicleToListRow } from '@/features/peek/VehiclePeekContent'
import { workshopOrderToListRow } from '@/features/peek/WorkshopOrderPeekContent'
import type { GlobalSearchRecordRef } from './global-search-record-route'
import type { WorkshopIntakePrefill } from './workshop-intake-prefill'

export type PaletteContextAction = {
  id: string
  label: string
  icon?: LucideIcon
  description: string
  /** Extra search terms for the palette filter; never displayed. */
  keywords?: string
  destructive?: boolean
  disabled?: boolean
  children?: PaletteContextAction[]
  onSelect: () => void
}

export type PaletteContextActionSection = {
  heading: string
  items: PaletteContextAction[]
}

export function filterPaletteContextActions(
  actions: PaletteContextAction[],
  query: string,
): PaletteContextAction[] {
  const trimmed = query.trim()
  if (!trimmed) return actions

  // Every word must match the label, description or hidden keywords, in any order ("neues Fahrzeug").
  const words = trimmed.toLowerCase().split(/\s+/)
  return actions.filter((action) => {
    const text = `${action.label} ${action.description} ${action.keywords ?? ''}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })
}

function mapRegistryChildren<TRecord extends object, TRunContext>(
  children: EntityActionChild<TRecord, TRunContext>[] | undefined,
  access: Access,
  record: TRecord,
  runContext: TRunContext,
  fallbackDescription: string,
): PaletteContextAction[] | undefined {
  if (!children) return undefined

  return children
    .filter(
      (child) =>
        (child.isAllowed ? child.isAllowed(access) : true) &&
        (child.isEnabled ? child.isEnabled(record) : true),
    )
    .map((child) => {
      const nested = resolveEntityActionChildren(child.children, record, runContext)
      return {
        id: child.id,
        label: child.label,
        icon: child.icon,
        description: child.description ?? fallbackDescription,
        destructive: child.destructive,
        children: mapRegistryChildren(nested, access, record, runContext, fallbackDescription),
        onSelect: () => {
          executeEntityAction(child, record, runContext)
        },
      }
    })
}

function showDisabled<TRecord, TRunContext>(
  definition: EntityActionDefinition<TRecord, TRunContext>,
  record: TRecord,
) {
  const mode = definition.whenUnavailable
  return (typeof mode === 'function' ? mode(record) : mode) === 'disable'
}

export function mapRegistryActionsToPalette<TRecord extends object, TRunContext>(
  definitions: EntityActionDefinition<TRecord, TRunContext>[],
  access: Access,
  record: TRecord,
  runContext: TRunContext,
  describe: (definition: EntityActionDefinition<TRecord, TRunContext>) => string,
): PaletteContextAction[] {
  return definitions.flatMap((definition) => {
    if (!definition.isAllowed(access)) return []
    const enabled = definition.isEnabled(record)
    if (!enabled && !showDisabled(definition, record)) return []

    const description = describe(definition)
    const rawChildren = resolveEntityActionChildren(definition.children, record, runContext)
    const children = mapRegistryChildren(rawChildren, access, record, runContext, description)
    if (definition.children && (!children || children.length === 0)) return []

    return [
      {
        id: definition.id,
        label: definition.labelFor?.(record) ?? definition.paletteLabel ?? definition.label,
        icon: definition.icon,
        description,
        keywords: definition.searchKeywords,
        destructive: definition.destructive,
        disabled: !enabled,
        children,
        onSelect: () => {
          if (!definition.isEnabled(record)) return
          executeEntityAction(definition, record, runContext)
        },
      },
    ]
  })
}

export function buildWorkshopOrderPaletteContextActions<TRunContext>(
  definitions: EntityActionDefinition<WorkshopOrderListRow, TRunContext>[],
  access: Access,
  order: WorkshopOrder,
  runContext: TRunContext,
  t: TFunction<'nav'>,
): PaletteContextAction[] {
  const record = workshopOrderToListRow(order)
  return mapRegistryActionsToPalette(definitions, access, record, runContext, () =>
    t('globalSearch.contextActions.workOrder', { orderNo: record.orderNo }),
  )
}

export function buildCustomerPaletteContextActions<TRunContext>(
  definitions: EntityActionDefinition<CustomerListRow, TRunContext>[],
  access: Access,
  customer: Customer,
  runContext: TRunContext,
  t: TFunction<'nav'>,
): PaletteContextAction[] {
  return mapRegistryActionsToPalette(definitions, access, customer, runContext, () =>
    t('globalSearch.contextActions.customer'),
  )
}

export function buildSalesOrderPaletteContextActions<TRunContext>(
  definitions: EntityActionDefinition<SalesOrder, TRunContext>[],
  access: Access,
  salesOrder: SalesOrder,
  runContext: TRunContext,
  t: TFunction<'nav'>,
): PaletteContextAction[] {
  return mapRegistryActionsToPalette(definitions, access, salesOrder, runContext, () =>
    t('globalSearch.contextActions.salesOrder', { orderNo: salesOrder.order_number }),
  )
}

export function buildVehiclePaletteContextActions<TRunContext>(
  definitions: EntityActionDefinition<VehicleListRow, TRunContext>[],
  access: Access,
  vehicle: Vehicle,
  runContext: TRunContext,
  t: TFunction<'nav'>,
): PaletteContextAction[] {
  const record = vehicleToListRow(vehicle)
  return mapRegistryActionsToPalette(definitions, access, record, runContext, () =>
    t('globalSearch.contextActions.vehicle', { vehicle: record.vehicle }),
  )
}

export function buildEstimatePaletteContextActions<TRunContext>(
  definitions: EntityActionDefinition<EstimateActionRecord, TRunContext>[],
  access: Access,
  estimate: WorkshopEstimateVersionDetail,
  runContext: TRunContext,
  t: TFunction<'nav'>,
): PaletteContextAction[] {
  const record = estimateVersionToActionRecord(estimate)
  return mapRegistryActionsToPalette(definitions, access, record, runContext, () =>
    t('globalSearch.contextActions.estimate', { number: record.estimate_number, version: record.version }),
  )
}

export function buildCreditNotePaletteContextActions(
  definitions: EntityActionDefinition<CreditNoteActionRecord, CreditNoteRowActionContext>[],
  access: Access,
  creditNote: CreditNoteResponseDto,
  runContext: CreditNoteRowActionContext,
  t: TFunction<'nav'>,
): PaletteContextAction[] {
  const record = creditNoteToActionRecord(creditNote, access)
  return mapRegistryActionsToPalette(definitions, access, record, runContext, () =>
    t('globalSearch.contextActions.creditNote', {
      number: record.creditNumber ?? creditNote.id.slice(0, 8),
    }),
  )
}

export function intakePrefillForRecord(
  ref: GlobalSearchRecordRef | null,
  order: WorkshopOrder | undefined,
  vehicle: Vehicle | undefined,
): WorkshopIntakePrefill | null {
  if (!ref) return null
  if (ref.entity === 'workshop_order' && order) {
    return { customerId: order.customer?.id, vehicleId: order.vehicle?.id }
  }
  if (ref.entity === 'customer') {
    return { customerId: ref.id }
  }
  if (ref.entity === 'vehicle' && vehicle) {
    return { customerId: vehicle.customer?.id, vehicleId: vehicle.id }
  }
  return null
}
