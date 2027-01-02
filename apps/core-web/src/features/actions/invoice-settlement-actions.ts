import type { TFunction } from 'i18next'
import { Printer } from 'lucide-react'
import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

type SettlementRecord = { id: string }
type SettlementMethod = 'CASH' | 'CARD'
type SettlementRunContext = {
  run: (method?: SettlementMethod) => void
}

export function createInvoiceSettlementActions(t: TFunction<'finance'>) {
  const recordId = ENTITY_ACTION_IDS.invoiceRecordSettlement
  const record: EntityActionDefinition<SettlementRecord, SettlementRunContext> = {
    id: recordId,
    kind: 'run',
    label: t('actions.recordSettlement'),
    isAllowed: (access) => can(access, 'invoice.settlement.record'),
    isEnabled: () => true,
    children: [
      { id: `${recordId}.cash`, label: t('settlement.methodCash'), run: (_record, context) => context.run('CASH') },
      { id: `${recordId}.card`, label: t('settlement.methodCard'), run: (_record, context) => context.run('CARD') },
    ],
    run: (_record, context) => context.run(),
  }
  const reconcile: EntityActionDefinition<SettlementRecord, SettlementRunContext> = {
    id: ENTITY_ACTION_IDS.invoiceReconcileSettlement,
    kind: 'run',
    label: t('actions.reconcile'),
    isAllowed: (access) => can(access, 'invoice.settlement.reconcile'),
    isEnabled: () => true,
    run: (_record, context) => context.run(),
  }
  const cancel: EntityActionDefinition<SettlementRecord, SettlementRunContext> = {
    id: ENTITY_ACTION_IDS.invoiceCancelFiscalReceipt,
    kind: 'run',
    label: t('settlement.cancelFiscalReceipt'),
    destructive: true,
    confirm: {
      title: t('settlement.cancelFiscalReceipt'),
      description: t('settlement.cancelFiscalReceiptDescription'),
      confirmLabel: t('settlement.cancelFiscalReceipt'),
      cancelLabel: t('actions.cancel'),
    },
    isAllowed: (access) => can(access, 'fiscal_receipt.cancel'),
    isEnabled: () => true,
    run: (_record, context) => context.run(),
  }
  const recordTransfer: EntityActionDefinition<SettlementRecord, SettlementRunContext> = {
    id: ENTITY_ACTION_IDS.invoiceRecordTransfer,
    kind: 'run',
    label: t('settlement.transfer.record'),
    isAllowed: (access) => can(access, 'invoice.transfer.record'),
    isEnabled: () => true,
    run: (_record, context) => context.run(),
  }
  const payoutCredit: EntityActionDefinition<SettlementRecord, SettlementRunContext> = {
    id: ENTITY_ACTION_IDS.invoicePayoutCredit,
    kind: 'run',
    label: t('settlement.credit.payoutAction'),
    isAllowed: (access) => can(access, 'invoice.transfer.record'),
    isEnabled: () => true,
    run: (_record, context) => context.run(),
  }
  const offsetCredit: EntityActionDefinition<SettlementRecord, SettlementRunContext> = {
    id: ENTITY_ACTION_IDS.invoiceOffsetCredit,
    kind: 'run',
    label: t('settlement.credit.offsetAction'),
    isAllowed: (access) => can(access, 'invoice.transfer.record'),
    isEnabled: () => true,
    run: (_record, context) => context.run(),
  }
  const printWriteOffReceipt: EntityActionDefinition<SettlementRecord, SettlementRunContext> = {
    id: ENTITY_ACTION_IDS.invoicePrintWriteOffReceipt,
    kind: 'run',
    label: t('settlement.writeOff.print'),
    icon: Printer,
    isAllowed: (access) => can(access, 'invoice.transfer.record'),
    isEnabled: () => true,
    run: (_record, context) => context.run(),
  }
  const reverseSettlement: EntityActionDefinition<SettlementRecord, SettlementRunContext> = {
    id: ENTITY_ACTION_IDS.invoiceReverseSettlement,
    kind: 'run',
    label: t('settlement.externalReversal.title'),
    isAllowed: (access) => can(access, 'fiscal_receipt.cancel'),
    isEnabled: () => true,
    run: (_record, context) => context.run(),
  }
  return { record, reconcile, cancel, recordTransfer, payoutCredit, offsetCredit, printWriteOffReceipt, reverseSettlement, ...createBadDebtActions(t) }
}

/** AUT-4237: write off an uncollectable receivable, take that back, and read its proof. */
function createBadDebtActions(t: TFunction<'finance'>) {
  const badDebtAction = (id: string, label: string): EntityActionDefinition<SettlementRecord, SettlementRunContext> => ({
    id,
    kind: 'run',
    label,
    isAllowed: (access) => can(access, 'invoice.bad_debt.write'),
    isEnabled: () => true,
    run: (_record, context) => context.run(),
  })
  return {
    writeOffBadDebt: badDebtAction(ENTITY_ACTION_IDS.invoiceWriteOffBadDebt, t('badDebt.action')),
    reverseBadDebt: badDebtAction(ENTITY_ACTION_IDS.invoiceReverseBadDebt, t('badDebt.reverseAction')),
    badDebtEvidence: badDebtAction(ENTITY_ACTION_IDS.invoiceBadDebtEvidence, t('badDebt.evidenceDownload')),
  }
}

/** AUT-4489: the German register. The dialogs ask for everything, so the palette only opens them. */
export function createRegisterPaymentActions(t: TFunction<'finance'>) {
  const takeRegisterPayment: EntityActionDefinition<SettlementRecord, SettlementRunContext> = {
    id: ENTITY_ACTION_IDS.invoiceTakeRegisterPayment,
    kind: 'run',
    label: t('register.take'),
    isAllowed: (access) => can(access, 'cash_register.payment.take'),
    isEnabled: () => true,
    run: (_record, context) => context.run(),
  }
  const correctRegisterPayment: EntityActionDefinition<SettlementRecord, SettlementRunContext> = {
    id: ENTITY_ACTION_IDS.invoiceCorrectRegisterPayment,
    kind: 'run',
    label: t('register.correct'),
    isAllowed: (access) => can(access, 'cash_register.payment.correct'),
    isEnabled: () => true,
    run: (_record, context) => context.run(),
  }
  const printRegisterReceipt: EntityActionDefinition<SettlementRecord, SettlementRunContext> = {
    id: ENTITY_ACTION_IDS.invoicePrintRegisterReceipt,
    kind: 'run',
    label: t('register.receipt.printThermal'),
    icon: Printer,
    isAllowed: (access) => can(access, 'cash_register.receipt.reprint'),
    isEnabled: () => true,
    run: (_record, context) => context.run(),
  }
  return { takeRegisterPayment, correctRegisterPayment, printRegisterReceipt }
}
