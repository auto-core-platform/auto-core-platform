import type { SalesOrder, SalesOrderItem } from '@/api/types'
import type { SalesOrderItemForm } from './sales-order-form'

/**
 * AUT-4908: core charge and battery deposit of a sales order line. The server makes the linked lines from the
 * answers on the part line; the form only holds the answers and never the linked lines themselves.
 */

/** The parts of a stored order or a save answer that the core lines need. */
export type CoreOrder = { items: SalesOrderItem[]; core_line_country?: SalesOrder['core_line_country'] }

export type CoreInputs = Pick<SalesOrderItemForm, 'returned_core_quantity' | 'core_charge_removed' | 'deposit_unit_net'>

type StoredCoreInputs = {
  returned_core_quantity?: number | string | null
  core_charge_removed?: boolean
  deposit_unit_net?: number | string | null
}

/** Form values of the stored answers; unanswered ones stay out so an untouched line compares as before. */
export function coreInputsToForm(item: StoredCoreInputs): CoreInputs {
  return {
    ...(item.returned_core_quantity == null ? {} : { returned_core_quantity: Number(item.returned_core_quantity) }),
    ...(item.core_charge_removed ? { core_charge_removed: true } : {}),
    ...(item.deposit_unit_net == null ? {} : { deposit_unit_net: Number(item.deposit_unit_net) }),
  }
}

/** Request values: omitted keeps the stored answer, null removes a deposit; no more old parts than new ones. */
export function coreInputsPayload({ returned_core_quantity, core_charge_removed, deposit_unit_net }: CoreInputs, quantity: number) {
  return {
    ...(returned_core_quantity === undefined ? {} : { returned_core_quantity: Math.min(returned_core_quantity, quantity) }),
    ...(core_charge_removed === undefined ? {} : { core_charge_removed }),
    ...(deposit_unit_net === undefined ? {} : { deposit_unit_net: deposit_unit_net === '' ? null : Number(deposit_unit_net) }),
  }
}

export function isInvalidDeposit({ deposit_unit_net: value }: CoreInputs): boolean {
  return value !== undefined && value !== '' && !(Number(value) > 0)
}

/** Stored linked lines whose part line is still in the form. */
export function linkedLinesOf(order: CoreOrder | undefined, formItems: readonly SalesOrderItemForm[]): SalesOrderItem[] {
  if (!order) return []
  const parts = new Set(formItems.map((item) => item.order_item_id))
  return order.items.filter((item) => item.linked_line_id && parts.has(item.linked_line_id))
}
