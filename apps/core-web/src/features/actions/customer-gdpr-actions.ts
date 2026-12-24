import type { TFunction } from 'i18next'
import { Download, FileDown, UserX } from 'lucide-react'

import { canEraseCustomerData, canExportCustomerData } from './action-role-predicates'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type CustomerGdprContext = {
  /** Handlers of the card on the customer page; without it (Strg+K) the action opens that page. */
  gdpr?: {
    downloadAccess: () => void
    exportData: () => void
    openErase: () => void
  }
  navigate: (href: string) => void
}

export type CustomerGdprAction = EntityActionDefinition<{ id: string }, CustomerGdprContext>

/** The customer page's "Datenschutz" card answers `?action=<id>`. */
function run(id: string, handler: keyof NonNullable<CustomerGdprContext['gdpr']>): CustomerGdprAction['run'] {
  return (record, context) => {
    if (context.gdpr) context.gdpr[handler]()
    else context.navigate(`/customers/${record.id}?action=${id}`)
  }
}

/** GDPR requests of one customer (AUT-2820): the same definitions for the card and Strg+K. Admins only. */
export function createCustomerGdprActions(t: TFunction<'customers'>): CustomerGdprAction[] {
  const searchKeywords = t('gdpr.searchKeywords')
  return [
    {
      id: ids.customerGdprAccess,
      kind: 'run',
      label: t('gdpr.access'),
      searchKeywords,
      icon: Download,
      isAllowed: canExportCustomerData,
      isEnabled: () => true,
      run: run(ids.customerGdprAccess, 'downloadAccess'),
    },
    {
      id: ids.customerGdprExport,
      kind: 'run',
      label: t('gdpr.export'),
      searchKeywords,
      icon: FileDown,
      isAllowed: canExportCustomerData,
      isEnabled: () => true,
      run: run(ids.customerGdprExport, 'exportData'),
    },
    {
      id: ids.customerGdprErase,
      kind: 'dialog',
      label: t('gdpr.erase'),
      searchKeywords,
      icon: UserX,
      // No `destructive` confirm step: the action only opens the dialog, which asks for the customer's name.
      isAllowed: canEraseCustomerData,
      isEnabled: () => true,
      run: run(ids.customerGdprErase, 'openErase'),
    },
  ]
}
