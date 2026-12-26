import type { TFunction } from 'i18next'
import { can } from '@/access/access'
import { formatCurrency } from '@/lib/format'
import { ENTITY_ACTION_IDS as ids, type EntityActionDefinition } from './entity-action'

export type KeptDeposit = { id: string; customerName: string; amount: string }
export type VehicleDepositPayBackRecord = { deposits: KeptDeposit[] }
/** `ask` opens the dialog that asks how the money goes back and confirms. */
export type VehicleDepositPayBackContext = { ask: (depositId: string) => void }

export const vehicleDepositPayBackId = (depositId: string) => `${ids.vehicleDepositPayBack}.${depositId}`

/**
 * Pays a deposit kept as customer credit back (AUT-4444): one child per kept credit, for the row button and Cmd+K.
 * Each asks first how the money goes back (AUT-4688), because it cannot be undone.
 */
export function createVehicleDepositPayBackAction(
  t: TFunction<'finance'>,
): EntityActionDefinition<VehicleDepositPayBackRecord, VehicleDepositPayBackContext> {
  return {
    id: ids.vehicleDepositPayBack,
    kind: 'run',
    label: t('receivables.deposits.payBack'),
    paletteLabel: t('receivables.deposits.payBackPalette'),
    isAllowed: (access) => can(access, 'invoice.transfer.record'),
    isEnabled: (record) => record.deposits.length > 0,
    children: (record) =>
      record.deposits.map((deposit) => {
        const amount = formatCurrency(deposit.amount)
        return {
          id: vehicleDepositPayBackId(deposit.id),
          label: `${deposit.customerName} · ${amount}`,
          run: (_record, { ask }) => ask(deposit.id),
        }
      }),
    run: () => undefined,
  }
}
