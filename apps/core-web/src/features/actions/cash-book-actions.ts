import type { TFunction } from 'i18next'
import { Printer } from 'lucide-react'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type CashBookActionKey =
  | 'transfer'
  | 'expense'
  | 'otherIncome'
  | 'private'
  | 'oldPayment'
  | 'oldPayout'
  | 'safeDeposit'
  | 'safeCount'
  | 'zeroReceipt'
  | 'closing'
  | 'report'

export type CashBookActionContext = { open: (key: CashBookActionKey) => void }
export type CashBookDefinition = EntityActionDefinition<object, CashBookActionContext>
export type CashRowContext = { run: () => void }
export type CashRowDefinition = EntityActionDefinition<object, CashRowContext>
type Permission = Parameters<typeof can>[1]

const PAGE_ACTIONS: Record<CashBookActionKey, { id: string; permission: Permission }> = {
  transfer: { id: ENTITY_ACTION_IDS.cashBookTransfer, permission: 'cash_register.transfer.record' },
  expense: { id: ENTITY_ACTION_IDS.cashBookExpense, permission: 'cash_register.expense.record' },
  otherIncome: { id: ENTITY_ACTION_IDS.cashBookOtherIncome, permission: 'cash_register.expense.record' },
  private: { id: ENTITY_ACTION_IDS.cashBookPrivate, permission: 'cash_register.private.record' },
  oldPayment: { id: ENTITY_ACTION_IDS.cashBookOldPayment, permission: 'cash_register.payment.take' },
  oldPayout: { id: ENTITY_ACTION_IDS.cashBookOldPayout, permission: 'cash_register.credit.pay_out' },
  safeDeposit: { id: ENTITY_ACTION_IDS.cashBookSafeDeposit, permission: 'cash_register.transfer.record' },
  safeCount: { id: ENTITY_ACTION_IDS.cashBookSafeCount, permission: 'cash_register.transfer.record' },
  zeroReceipt: { id: ENTITY_ACTION_IDS.cashBookZeroReceipt, permission: 'cash_register.payment.take' },
  closing: { id: ENTITY_ACTION_IDS.cashBookClosing, permission: 'cash_register.closing.create' },
  report: { id: ENTITY_ACTION_IDS.cashBookReport, permission: 'cash_register.closing.create' },
}

function definition<TContext>(
  id: string,
  label: string,
  permission: Permission,
  run: (context: TContext) => void,
): EntityActionDefinition<object, TContext> {
  return {
    id,
    kind: 'run',
    label,
    isAllowed: (access) => can(access, permission),
    isEnabled: () => true,
    run: (_record, context) => run(context),
  }
}

/** AUT-4490: the page actions of the cash book. The dialogs ask for everything, so the palette only opens them. */
export function createCashBookActions(t: TFunction<'finance'>): Record<CashBookActionKey, CashBookDefinition> {
  return Object.fromEntries(
    Object.entries(PAGE_ACTIONS).map(([key, { id, permission }]) => [
      key,
      definition<CashBookActionContext>(id, t(`cashBook.actions.${key as CashBookActionKey}`), permission, (context) =>
        context.open(key as CashBookActionKey),
      ),
    ]),
  ) as Record<CashBookActionKey, CashBookDefinition>
}

/** The buttons of one row: correct, print, open the voucher, confirm a waiting request. */
export function createCashBookRowActions(t: TFunction<'finance'>) {
  const row = (id: string, label: string, permission: Permission) =>
    definition<CashRowContext>(id, label, permission, (context) => context.run())
  return {
    correct: row(ENTITY_ACTION_IDS.cashBookCorrect, t('cashBook.entry.correct'), 'cash_register.payment.correct'),
    correctMethod: row(
      ENTITY_ACTION_IDS.cashBookCorrectMethod,
      t('closing.method.action'),
      'cash_register.payment.correct',
    ),
    printReceipt: {
      ...row(ENTITY_ACTION_IDS.cashBookPrintReceipt, t('cashBook.entry.receipt'), 'cash_register.receipt.reprint'),
      icon: Printer,
    },
    voucher: row(ENTITY_ACTION_IDS.cashBookVoucher, t('cashBook.entry.voucher'), 'cash_register.transfer.record'),
    confirmApproval: row(
      ENTITY_ACTION_IDS.cashBookConfirmApproval,
      t('cashBook.approvals.confirm'),
      'cash_register.approval.confirm',
    ),
  }
}
