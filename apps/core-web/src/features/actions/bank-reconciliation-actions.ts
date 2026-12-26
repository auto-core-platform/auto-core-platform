import type { TFunction } from 'i18next'
import { Archive, Check, EyeOff, Gift, Layers, Link2, FileSpreadsheet, ListChecks, ListFilter, Undo2, Upload, Wallet } from 'lucide-react'

import { can } from '@/access/access'
import { ENTITY_ACTION_IDS, type EntityActionDefinition } from './entity-action'

export type BankReconciliationActionRecord = {
  id?: string
}

export type BankReconciliationActionContext = {
  uploadStatement?: () => void | Promise<void>
  openAccounting?: () => void | Promise<void>
  confirmTransaction?: () => void | Promise<void>
  confirmReturn?: () => void | Promise<void>
  linkRecordedTransfer?: () => void | Promise<void>
  fileLegacyItem?: () => void | Promise<void>
  ignoreTransaction?: () => void | Promise<void>
  collectDebit?: () => void | Promise<void>
  fileCustomerMoney?: () => void | Promise<void>
  fileSupplierBonus?: () => void | Promise<void>
  openIgnoreRules?: () => void | Promise<void>
  undoTransaction?: () => void | Promise<void>
  reviewMatches?: () => void | Promise<void>
  bookMatches?: () => void | Promise<void>
  undoBatch?: () => void | Promise<void>
}

export function createBankReconciliationActions<
  TRecord extends BankReconciliationActionRecord = BankReconciliationActionRecord,
>(
  t: TFunction<'finance'>,
): EntityActionDefinition<TRecord, BankReconciliationActionContext>[] {
  return [
    {
      id: ENTITY_ACTION_IDS.bankStatementUpload,
      kind: 'run',
      label: t('bankReconciliation.uploadStatement'),
      icon: Upload,
      isAllowed: (access) => can(access, 'bank_reconciliation.import'),
      isEnabled: () => true,
      run: (_record, context) => {
        void context.uploadStatement?.()
      },
    },
    {
      id: ENTITY_ACTION_IDS.bankAccountingOpen,
      kind: 'run',
      label: t('bankReconciliation.accounting.open'),
      icon: FileSpreadsheet,
      isAllowed: (access) => can(access, 'bank_reconciliation.manage'),
      isEnabled: () => true,
      run: (_record, context) => {
        void context.openAccounting?.()
      },
    },
    {
      id: ENTITY_ACTION_IDS.bankTransactionConfirm,
      kind: 'run',
      label: t('bankReconciliation.actions.confirm'),
      icon: Check,
      isAllowed: (access) => can(access, 'bank_reconciliation.manage'),
      isEnabled: () => true,
      run: (_record, context) => {
        void context.confirmTransaction?.()
      },
    },
    {
      id: ENTITY_ACTION_IDS.bankTransactionConfirmReturn,
      kind: 'run',
      label: t('bankReconciliation.returnDebit.confirm'),
      icon: Check,
      isAllowed: (access) => can(access, 'bank_reconciliation.manage'),
      isEnabled: () => true,
      run: (_record, context) => {
        void context.confirmReturn?.()
      },
    },
    {
      id: ENTITY_ACTION_IDS.bankTransactionLink,
      kind: 'run',
      label: t('bankReconciliation.recorded.link'),
      icon: Link2,
      isAllowed: (access) => can(access, 'bank_reconciliation.manage'),
      isEnabled: () => true,
      run: (_record, context) => {
        void context.linkRecordedTransfer?.()
      },
    },
    {
      id: ENTITY_ACTION_IDS.bankTransactionFileLegacy,
      kind: 'run',
      label: t('bankReconciliation.legacy.file'),
      icon: Archive,
      isAllowed: (access) => can(access, 'bank_reconciliation.manage') && can(access, 'legacy_open_item.read'),
      isEnabled: () => true,
      run: (_record, context) => {
        void context.fileLegacyItem?.()
      },
    },
    {
      id: ENTITY_ACTION_IDS.bankTransactionCollective,
      kind: 'run',
      label: t('bankReconciliation.collective.open'),
      icon: Layers,
      isAllowed: (access) => can(access, 'bank_reconciliation.manage'),
      isEnabled: () => true,
      run: (_record, context) => {
        void context.collectDebit?.()
      },
    },
    {
      id: ENTITY_ACTION_IDS.bankTransactionCustomerMoney,
      kind: 'run',
      label: t('bankReconciliation.money.open'),
      icon: Wallet,
      isAllowed: (access) => can(access, 'bank_reconciliation.manage'),
      isEnabled: () => true,
      run: (_record, context) => {
        void context.fileCustomerMoney?.()
      },
    },
    {
      id: ENTITY_ACTION_IDS.bankTransactionSupplierBonus,
      kind: 'run',
      label: t('bankReconciliation.bonus.open'),
      icon: Gift,
      isAllowed: (access) => can(access, 'bank_reconciliation.manage'),
      isEnabled: () => true,
      run: (_record, context) => {
        void context.fileSupplierBonus?.()
      },
    },
    {
      id: ENTITY_ACTION_IDS.bankTransactionIgnoreRules,
      kind: 'run',
      label: t('bankReconciliation.rules.open'),
      icon: ListFilter,
      isAllowed: (access) => can(access, 'bank_reconciliation.manage'),
      isEnabled: () => true,
      run: (_record, context) => {
        void context.openIgnoreRules?.()
      },
    },
    {
      id: ENTITY_ACTION_IDS.bankTransactionIgnore,
      kind: 'run',
      label: t('bankReconciliation.actions.ignore'),
      icon: EyeOff,
      isAllowed: (access) => can(access, 'bank_reconciliation.manage'),
      isEnabled: () => true,
      run: (_record, context) => {
        void context.ignoreTransaction?.()
      },
    },
    {
      id: ENTITY_ACTION_IDS.bankTransactionUndo,
      kind: 'run',
      label: t('bankReconciliation.actions.undo'),
      icon: Undo2,
      isAllowed: (access) => can(access, 'bank_reconciliation.manage'),
      isEnabled: () => true,
      run: (_record, context) => {
        void context.undoTransaction?.()
      },
    },
    {
      id: ENTITY_ACTION_IDS.bankTransactionReviewMatches,
      kind: 'run',
      label: t('bankReconciliation.bulk.review'),
      icon: ListChecks,
      isAllowed: (access) => can(access, 'bank_reconciliation.manage'),
      isEnabled: () => true,
      run: (_record, context) => {
        void context.reviewMatches?.()
      },
    },
    {
      id: ENTITY_ACTION_IDS.bankTransactionBookMatches,
      kind: 'run',
      label: t('bankReconciliation.bulk.title'),
      icon: Check,
      isAllowed: (access) => can(access, 'bank_reconciliation.manage'),
      isEnabled: () => true,
      run: (_record, context) => {
        void context.bookMatches?.()
      },
    },
    {
      id: ENTITY_ACTION_IDS.bankTransactionUndoBatch,
      kind: 'run',
      label: t('bankReconciliation.bulk.undoAll'),
      icon: Undo2,
      isAllowed: (access) => can(access, 'bank_reconciliation.manage'),
      isEnabled: () => true,
      run: (_record, context) => {
        void context.undoBatch?.()
      },
    },
  ]
}
