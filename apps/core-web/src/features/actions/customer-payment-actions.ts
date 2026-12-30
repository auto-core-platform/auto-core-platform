import type { TFunction } from 'i18next'
import { can } from '@/access/access'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type PayingCustomerRecord = { customers: Array<{ id: string; name: string }> }
export type CustomerPaymentContext = { openPayment: (customer: { id: string; name: string }) => void }

export const customerPaymentId = (customerId: string) => `${ids.receivablesCustomerPayment}.${customerId}`

/** One transfer of a customer over several invoices (AUT-4208): one child per customer on screen. */
export function createCustomerPaymentAction(
  t: TFunction<'finance'>,
): EntityActionDefinition<PayingCustomerRecord, CustomerPaymentContext> {
  return {
    id: ids.receivablesCustomerPayment,
    kind: 'run',
    label: t('receivables.customerPayment.action'),
    isAllowed: (access) => can(access, 'invoice.transfer.record'),
    isEnabled: (record) => record.customers.length > 0,
    children: (record) =>
      record.customers.map((customer) => ({
        id: customerPaymentId(customer.id),
        label: customer.name,
        run: (_record, { openPayment }) => openPayment(customer),
      })),
    run: () => undefined,
  }
}
