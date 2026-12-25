import type { TFunction } from 'i18next'
import { can } from '@/access/access'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type VehicleDepositRecord = { customerName: string; amount: string }

/** Pays a deposit kept as customer credit back (AUT-4444); asks first, because it cannot be undone. */
export function createVehicleDepositPayBackAction(
  t: TFunction<'finance'>,
  record: VehicleDepositRecord,
): EntityActionDefinition<VehicleDepositRecord, { payBack: () => Promise<void> | void }> {
  return {
    id: ids.vehicleDepositPayBack,
    kind: 'run',
    label: t('receivables.deposits.payBack'),
    confirm: {
      title: t('receivables.deposits.payBackTitle'),
      description: t('receivables.deposits.payBackDescription', { amount: record.amount, name: record.customerName }),
      confirmLabel: t('receivables.deposits.payBack'),
      cancelLabel: t('receivables.deposits.cancel'),
    },
    isAllowed: (access) => can(access, 'invoice.transfer.record'),
    isEnabled: () => true,
    run: (_record, { payBack }) => payBack(),
  }
}
