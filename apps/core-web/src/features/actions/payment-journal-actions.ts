import { Download } from 'lucide-react'
import type { TFunction } from 'i18next'
import { canReadReceivables } from '@/lib/receivables-access'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type PaymentJournalExportRecord = { hasItems: boolean }

/** CSV of the filtered payments; the page runs it, the palette opens the page with `?action=`. */
export function createPaymentJournalExportAction(
  t: TFunction<'finance'>,
): EntityActionDefinition<PaymentJournalExportRecord, { exportCsv: () => Promise<void> | void }> {
  return {
    id: ids.paymentJournalExportCsv,
    kind: 'run',
    label: t('paymentJournal.export'),
    icon: Download,
    isAllowed: canReadReceivables,
    isEnabled: (record) => record.hasItems,
    run: (_record, { exportCsv }) => exportCsv(),
  }
}
