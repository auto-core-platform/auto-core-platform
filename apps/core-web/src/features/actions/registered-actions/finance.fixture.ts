import type { TFunction } from 'i18next'

import {
  createAccountingAllocationBackfillAction,
  createAccountingExportCloseMonthAction,
  createAccountingExportCreateAction,
  createAccountingExportReadinessEmptyActions,
  createNotExportedActions,
  createSetCreditorAccountAction,
} from '../accounting-export-readiness-actions'
import { createBankReconciliationActions } from '../bank-reconciliation-actions'
import { createCreditNoteChangeRecipientAction } from '../credit-note-recipient-actions'
import { createCreditNoteRequestActions } from '../credit-note-request-actions'
import {
  createCreditNoteReversalPdfAction,
  createCreditNoteReverseAction,
} from '../credit-note-reversal-actions'
import {
  createCreditNoteDraftActions,
  createCreditNoteListActions,
  createCreditNotePrintAction,
} from '../credit-note-row-actions'
import { createInvoiceSettlementActions, createRegisterPaymentActions } from '../invoice-settlement-actions'
import { createCashBookActions, createCashBookRowActions } from '../cash-book-actions'
import { createClosingActions } from '../cash-closing-actions'
import {
  createLegacyOpenItemsCloseAction,
  createLegacyOpenItemsExportAction,
} from '../legacy-open-item-actions'
import { createPaymentJournalExportAction } from '../payment-journal-actions'
import { createGrossProfitExportAction } from '../gross-profit-actions'
import { createVehicleDepositPayBackAction } from '../vehicle-deposit-actions'
import { createAdvanceOffsetAction, createCustomerAdvancePayBackAction } from '../customer-advance-actions'
import { createCustomerStatementAction, createReceivableContactAction, createReceivablesExportAction } from '../receivables-actions'
import { createCustomerPaymentAction } from '../customer-payment-actions'
import { createDunningActions } from '../dunning-actions'
import { createReceivableFlagActions } from '../receivable-flag-actions'
import { createRecapitulativeStatementExportAction } from '../recapitulative-statement-actions'
import { createRevenueExportAction } from '../revenue-actions'

const t = ((key: string) => key) as TFunction<'finance'>

export const registeredFinanceActions = () => [
  createAccountingAllocationBackfillAction(t),
  createAccountingExportCloseMonthAction(t),
  createAccountingExportCreateAction(t),
  ...Object.values(createAccountingExportReadinessEmptyActions(t)),
  ...Object.values(createNotExportedActions(t)),
  ...createBankReconciliationActions(t),
  createCreditNoteChangeRecipientAction(t, true),
  ...Object.values(createCreditNoteDraftActions(t)),
  ...Object.values(createCreditNoteListActions(t)),
  createCreditNotePrintAction(t),
  ...Object.values(createCreditNoteRequestActions(t)),
  createCreditNoteReversalPdfAction(t, true),
  createCreditNoteReverseAction(t, { eligible: true, warnings: [] }),
  ...Object.values(createInvoiceSettlementActions(t)),
  ...Object.values(createRegisterPaymentActions(t)),
  ...Object.values(createCashBookActions(t)),
  ...Object.values(createCashBookRowActions(t)),
  ...Object.values(createClosingActions(t)),
  createLegacyOpenItemsCloseAction(t),
  createLegacyOpenItemsExportAction(t),
  createPaymentJournalExportAction(t),
  createVehicleDepositPayBackAction(t),
  createCustomerAdvancePayBackAction(t),
  createAdvanceOffsetAction(t),
  createReceivablesExportAction(t),
  createReceivableContactAction(t),
  createCustomerPaymentAction(t),
  createCustomerStatementAction(t),
  ...Object.values(createDunningActions(t)),
  ...createReceivableFlagActions(t),
  createRecapitulativeStatementExportAction(t),
  createRevenueExportAction(t),
  createGrossProfitExportAction(t),
  createSetCreditorAccountAction(t),
]
