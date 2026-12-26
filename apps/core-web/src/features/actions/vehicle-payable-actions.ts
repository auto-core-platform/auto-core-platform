import type { TFunction } from 'i18next'
import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type VehiclePayableRecord = {
  id: string
  status: string
  hasContract: boolean
  activePaymentCount: number
  /** Money owed to the seller, after the bank of a financed car. */
  sellerOpen: boolean
  /** The bank of a recorded loan with a known amount is not paid yet. */
  bankPayable: boolean
  canEnterBill: boolean
  hasBill: boolean
}

export type VehiclePayableRunContext = {
  openPayment: () => void
  openBankPayment: () => void
  openCancel: () => void
  pickContract: () => void
  openContract: () => void
  openBillForm: () => void
  openBill: () => void
}

/** Actions of a vehicle purchase payable (AUT-4417): dialog buttons and Cmd+K share these. */
export function createVehiclePayableActions(t: TFunction<'finance'>) {
  const record: EntityActionDefinition<VehiclePayableRecord, VehiclePayableRunContext> = {
    id: ENTITY_ACTION_IDS.vehiclePayableRecordPayment,
    kind: 'dialog',
    label: t('vehiclePayables.actions.recordPayment'),
    isAllowed: (access) => can(access, 'purchase.invoice.pay'),
    isEnabled: (payable) => payable.status === 'OPEN' && payable.sellerOpen,
    run: (_payable, context) => context.openPayment(),
  }
  const payBank: EntityActionDefinition<VehiclePayableRecord, VehiclePayableRunContext> = {
    id: ENTITY_ACTION_IDS.vehiclePayablePayBank,
    kind: 'dialog',
    label: t('vehiclePayables.actions.payBank'),
    isAllowed: (access) => can(access, 'purchase.invoice.pay'),
    isEnabled: (payable) => payable.bankPayable,
    run: (_payable, context) => context.openBankPayment(),
  }
  const cancel: EntityActionDefinition<VehiclePayableRecord, VehiclePayableRunContext> = {
    id: ENTITY_ACTION_IDS.vehiclePayableCancelPayment,
    kind: 'dialog',
    label: t('vehiclePayables.actions.cancelPayment'),
    isAllowed: (access) => can(access, 'purchase.invoice.pay'),
    isEnabled: (payable) => payable.activePaymentCount > 0,
    run: (_payable, context) => context.openCancel(),
  }
  const uploadContract: EntityActionDefinition<VehiclePayableRecord, VehiclePayableRunContext> = {
    id: ENTITY_ACTION_IDS.vehiclePayableUploadContract,
    kind: 'dialog',
    label: t('vehiclePayables.actions.uploadContract'),
    isAllowed: (access) => can(access, 'purchase.invoice.update'),
    isEnabled: () => true,
    run: (_payable, context) => context.pickContract(),
  }
  const openContract: EntityActionDefinition<VehiclePayableRecord, VehiclePayableRunContext> = {
    id: ENTITY_ACTION_IDS.vehiclePayableOpenContract,
    kind: 'run',
    label: t('vehiclePayables.actions.openContract'),
    isAllowed: (access) => can(access, 'purchase.invoice.read'),
    isEnabled: (payable) => payable.hasContract,
    run: (_payable, context) => context.openContract(),
  }
  const enterBill: EntityActionDefinition<VehiclePayableRecord, VehiclePayableRunContext> = {
    id: ENTITY_ACTION_IDS.vehiclePayableEnterBill,
    kind: 'dialog',
    label: t('vehiclePayables.actions.enterBill'),
    isAllowed: (access) => can(access, 'purchase.invoice.pay'),
    isEnabled: (payable) => payable.canEnterBill,
    run: (_payable, context) => context.openBillForm(),
  }
  const openBill: EntityActionDefinition<VehiclePayableRecord, VehiclePayableRunContext> = {
    id: ENTITY_ACTION_IDS.vehiclePayableOpenBill,
    kind: 'run',
    label: t('vehiclePayables.actions.openBill'),
    isAllowed: (access) => can(access, 'purchase.invoice.read'),
    isEnabled: (payable) => payable.hasBill,
    run: (_payable, context) => context.openBill(),
  }
  return { record, payBank, cancel, uploadContract, openContract, enterBill, openBill }
}
