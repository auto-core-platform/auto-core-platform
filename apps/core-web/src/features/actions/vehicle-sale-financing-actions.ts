import type { TFunction } from 'i18next'
import { Landmark, UserRound, WalletCards } from 'lucide-react'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type VehicleSaleFinancingActionRecord = {
  id: string
  /** A draft or invoiced sale; a cancelled one keeps what it has. */
  open: boolean
  financed: boolean
  refused: boolean
  /** A leasing invoice goes to the company: the customer can no longer take it over. */
  invoicedLeasing: boolean
  /** The bank of an invoiced loan still owes something. */
  bankOwes: boolean
  pending: boolean
}

export type VehicleSaleFinancingActionContext = {
  edit: () => void
  otherBank: () => void
  customerPays: () => void | Promise<void>
  recordBankPayment: () => void
}

type Action = EntityActionDefinition<VehicleSaleFinancingActionRecord, VehicleSaleFinancingActionContext>

/** AUT-4600: who pays a vehicle sale. */
export function createVehicleSaleFinancingActions(t: TFunction<'vehicleStock'>) {
  const edit: Action = {
    id: ENTITY_ACTION_IDS.vehicleSaleFinancing,
    kind: 'dialog',
    label: t('sale.financing.edit'),
    searchKeywords: 'kredit leasing bank finanzierung loan financing',
    icon: Landmark,
    isAllowed: (access) => can(access, 'vehicle_sale.update'),
    isEnabled: (record) => Boolean(record.id) && record.open && !record.pending,
    run: (_record, context) => context.edit(),
  }
  const otherBank: Action = {
    id: ENTITY_ACTION_IDS.vehicleSaleFinancingOtherBank,
    kind: 'dialog',
    label: t('sale.financing.otherBank'),
    icon: Landmark,
    isAllowed: (access) => can(access, 'vehicle_sale.update'),
    isEnabled: (record) => record.open && record.refused && !record.invoicedLeasing && !record.pending,
    run: (_record, context) => context.otherBank(),
  }
  const customerPays: Action = {
    id: ENTITY_ACTION_IDS.vehicleSaleFinancingCustomerPays,
    kind: 'run',
    label: t('sale.financing.customerPays'),
    icon: UserRound,
    isAllowed: (access) => can(access, 'vehicle_sale.update'),
    isEnabled: (record) => record.open && record.financed && !record.invoicedLeasing && !record.pending,
    confirm: () => ({
      title: t('sale.financing.customerPaysTitle'),
      description: t('sale.financing.customerPaysDescription'),
      confirmLabel: t('sale.financing.customerPays'),
    }),
    run: (_record, context) => context.customerPays(),
  }
  const recordBankPayment: Action = {
    id: ENTITY_ACTION_IDS.vehicleSaleFinancingBankPayment,
    kind: 'dialog',
    label: t('sale.financing.recordBankPayment'),
    icon: WalletCards,
    isAllowed: (access) => can(access, 'invoice.transfer.record'),
    isEnabled: (record) => record.bankOwes,
    run: (_record, context) => context.recordBankPayment(),
  }
  return { edit, otherBank, customerPays, recordBankPayment }
}
