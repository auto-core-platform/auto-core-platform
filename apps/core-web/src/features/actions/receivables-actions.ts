import { Download, FileText, PhoneCall } from 'lucide-react'
import type { TFunction } from 'i18next'
import { can } from '@/access/access'
import { canReadReceivables } from '@/lib/receivables-access'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type ReceivablesExportRecord = { hasItems: boolean }

/** CSV of the filtered open items; the page runs it, the palette opens the page with `?action=`. */
export function createReceivablesExportAction(
  t: TFunction<'finance'>,
): EntityActionDefinition<ReceivablesExportRecord, { exportCsv: () => Promise<void> | void }> {
  return {
    id: ids.receivablesExportCsv,
    kind: 'run',
    label: t('receivables.export'),
    icon: Download,
    isAllowed: canReadReceivables,
    isEnabled: (record) => record.hasItems,
    run: (_record, { exportCsv }) => exportCsv(),
  }
}

export type ReceivableContactRecord = { customers: { customerId: string; customerName: string }[] }
/** `open` opens the dialog of one customer. */
export type ReceivableContactContext = { open: (customerId: string) => void }

export const receivableContactActionId = (customerId: string) => `${ids.receivablesRecordContact}.${customerId.replaceAll('-', '')}`

/** "Kontakt erfassen" of a collection call (AUT-4207): one child per listed customer, for the row button and Cmd+K. */
export function createReceivableContactAction(
  t: TFunction<'finance'>,
): EntityActionDefinition<ReceivableContactRecord, ReceivableContactContext> {
  return {
    id: ids.receivablesRecordContact,
    kind: 'run',
    label: t('receivables.contact.record'),
    icon: PhoneCall,
    isAllowed: (access) => can(access, 'finance.receivables.contact.create'),
    isEnabled: (record) => record.customers.length > 0,
    children: (record) =>
      record.customers.map((customer) => ({
        id: receivableContactActionId(customer.customerId),
        label: customer.customerName,
        run: (_record, { open }) => open(customer.customerId),
      })),
    run: () => undefined,
  }
}

export type CustomerStatementRecord = { id: string }

/** Account statement PDF of one customer, one file per legal entity (AUT-4210). Download only. */
export function createCustomerStatementAction(
  t: TFunction<'finance'>,
): EntityActionDefinition<CustomerStatementRecord, { download: (customerId: string) => Promise<void> | void }> {
  return {
    id: ids.receivablesCustomerStatement,
    kind: 'run',
    label: t('receivables.statement.action'),
    icon: FileText,
    isAllowed: canReadReceivables,
    isEnabled: () => true,
    run: ({ id }, { download }) => download(id),
  }
}
