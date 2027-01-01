import {
  ADMINS,
  ADMINS_ACCOUNTING,
  BACK_OFFICE,
  BACK_OFFICE_ACCOUNTING,
  BACK_OFFICE_DEMO,
  BACK_OFFICE_DEMO_ACCOUNTING,
  op,
} from './operation-helpers.js';
import type { OperationTable } from './operation-types.js';

export const SALES_OPERATIONS: OperationTable = {
  'SalesController.createDraft': op(
    'invoice.draft.create',
    BACK_OFFICE,
    'site',
  ),
  // AUT-4292: e-invoice recipient facts of a customer and the overrides of a draft.
  'EInvoiceController.listRecipients': op(
    'customer.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'tenant',
  ),
  'EInvoiceController.upsertRecipient': op(
    'customer.update',
    BACK_OFFICE_DEMO,
    'tenant',
  ),
  'EInvoiceController.getInvoiceRecipient': op(
    'invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'EInvoiceController.updateInvoiceRecipient': op(
    'invoice.draft.edit',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  // AUT-4300: download and e-mail delivery of archived e-invoices.
  'InvoiceEInvoiceController.getStatus': op(
    'invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
    ['document_site'],
  ),
  'InvoiceEInvoiceController.getArtifact': op(
    'invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
    ['document_site'],
  ),
  'InvoiceEInvoiceController.createDelivery': op(
    'invoice.einvoice.send',
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['document_site', 'business_state'],
  ),
  'CreditNoteEInvoiceController.getStatus': op(
    'credit_note.read',
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['document_site'],
  ),
  'CreditNoteEInvoiceController.getArtifact': op(
    'credit_note.read',
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['document_site'],
  ),
  'CreditNoteEInvoiceController.createDelivery': op(
    'credit_note.einvoice.send',
    ADMINS_ACCOUNTING,
    'site',
    ['document_site', 'business_state'],
  ),
  'FreeInvoiceController.create': op(
    'invoice.draft.create',
    BACK_OFFICE,
    'site',
  ),
  'SalesController.updateDraft': op('invoice.draft.edit', BACK_OFFICE, 'site', [
    'business_state',
  ]),
  'SalesController.finalize': op('invoice.issue', BACK_OFFICE, 'site', [
    'fiscal_lock',
    'business_state',
  ]),
  'DownPaymentsController.list': op(
    'invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'DownPaymentsController.create': op('invoice.issue', BACK_OFFICE, 'site', [
    'fiscal_lock',
    'business_state',
  ]),
  'SalesController.findAll': op(
    'invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'SalesController.billableOrders': op(
    'invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'SalesController.unbilledDeliveries': op(
    'invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'SalesController.cappedCount': op(
    'invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'SalesController.aggregate': op(
    'invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'SalesController.findOne': op(
    'invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  // AUT-4738: only who may create the draft asks what "Abrechnen und kassieren" would do.
  'WorkshopOrderCheckoutController.checkout': op(
    'invoice.draft.create',
    BACK_OFFICE,
    'site',
  ),
  'InvoicesController.createDraft': op(
    'invoice.draft.create',
    BACK_OFFICE,
    'site',
  ),
  'InvoicesController.regenerate': op(
    'invoice.draft.create',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'InvoicesController.discard': op(
    'invoice.draft.create',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'InvoicesController.updateDiscounts': op(
    'invoice.issue',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'InvoicesController.getTaxCase': op(
    'invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
    ['document_site'],
  ),
  'InvoicesController.setTaxCase': op(
    'invoice.draft.edit',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'InvoicesController.issue': op('invoice.issue', BACK_OFFICE, 'site', [
    'fiscal_lock',
    'business_state',
  ]),
  // AUT-3324: ACCOUNTING may render a missing PDF; the content of an issued invoice is frozen.
  'InvoicesController.generatePdf': op(
    'invoice.pdf.generate',
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['document_site'],
  ),
  'InvoicesController.getPdf': op(
    'invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
    ['document_site'],
  ),
  // AUT-3332: history, e-mail delivery and "handed over" of an issued invoice.
  'InvoiceDeliveryController.list': op(
    'invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
    ['document_site'],
  ),
  'InvoiceDeliveryController.create': op(
    'invoice.send',
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['document_site', 'business_state'],
  ),
  'InvoicesController.getOrderCostBearers': op(
    'invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
    ['document_site'],
  ),
  'InvoicesController.getWarrantyPayerOptions': op(
    'invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
    ['document_site'],
  ),
  'InvoicesController.getPayerAvailability': op(
    'invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'InvoicesController.closeInternalOrder': op(
    'invoice.draft.create',
    BACK_OFFICE,
    'site',
    ['document_site', 'business_state'],
  ),
  'InvoicesController.getPreview': op(
    'invoice.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
    ['document_site'],
  ),
  // AUT-4512: parts ordered for a counter customer.
  'CounterPartsController.demand': op(
    'parts.requisition.purchase',
    BACK_OFFICE,
    'site',
  ),
  'CounterPartsController.order': op(
    'parts.requisition.purchase',
    BACK_OFFICE,
    'site',
  ),
  'CounterPartsController.decide': op(
    'parts.requisition.purchase',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'CounterPartsController.pickups': op(
    'sales.order.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'CounterPartsController.status': op(
    'sales.order.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'CounterPartsController.sendPickupEmail': op(
    'sales.order.update',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'SalesQuoteController.getPdf': op(
    'sales.order.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'SalesQuoteController.send': op('sales.order.update', BACK_OFFICE, 'site', [
    'business_state',
  ]),
  'SalesQuoteController.convert': op(
    'sales.order.update',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'SalesQuoteController.reject': op('sales.order.update', BACK_OFFICE, 'site', [
    'business_state',
  ]),
  'SalesOrderController.create': op('sales.order.create', BACK_OFFICE, 'site'),
  'SalesOrderController.walkInSale': op(
    'sales.order.create',
    BACK_OFFICE,
    'site',
  ),
  'SalesOrderController.findAll': op(
    'sales.order.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'SalesOrderController.cappedCount': op(
    'sales.order.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'SalesOrderController.findOne': op(
    'sales.order.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'SalesOrderDocumentController.document': op(
    'sales.order.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'PartSupplyController.salesOrder': op(
    'sales.order.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'site',
  ),
  'SalesOrderController.searchParts': op(
    ['sales.order.update', 'stock.read'],
    BACK_OFFICE,
    'site',
    ['document_site'],
  ),
  'SalesOrderController.update': op('sales.order.update', BACK_OFFICE, 'site', [
    'business_state',
  ]),
  'SalesOrderController.cancel': op('sales.order.update', BACK_OFFICE, 'site', [
    'business_state',
  ]),
  'SalesOrderController.pick': op('sales.order.update', BACK_OFFICE, 'site', [
    'business_state',
  ]),
  'SalesOrderController.releasePicks': op(
    'sales.order.update',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'SalesOrderController.remove': op('sales.order.delete', BACK_OFFICE, 'site', [
    'business_state',
  ]),
  'SalesOrderController.createInvoice': op(
    'sales.order.invoice',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  // AUT-4530: handover with a delivery note, billed later with the collective invoice.
  'SalesDeliveryController.handOver': op(
    'sales.order.invoice',
    BACK_OFFICE,
    'site',
    ['fiscal_lock', 'business_state'],
  ),
  // AUT-4534: return before billing.
  'SalesDeliveryController.returnGoods': op(
    'sales.order.invoice',
    BACK_OFFICE,
    'site',
    ['fiscal_lock', 'business_state'],
  ),
  'SalesDeliveryController.returnBins': op(
    'sales.order.invoice',
    BACK_OFFICE,
    'site',
    ['document_site'],
  ),
  // AUT-4537: monthly invoice over counter deliveries.
  'CollectiveInvoiceController.overview': op(
    'invoice.collective.issue',
    ADMINS_ACCOUNTING,
    'site',
  ),
  'CollectiveInvoiceController.preview': op(
    'invoice.collective.issue',
    ADMINS_ACCOUNTING,
    'site',
  ),
  'CollectiveInvoiceController.issue': op(
    'invoice.collective.issue',
    ADMINS_ACCOUNTING,
    'site',
    ['fiscal_lock', 'business_state'],
  ),
  'CollectiveInvoiceController.changeRecipient': op(
    'invoice.collective.issue',
    ADMINS_ACCOUNTING,
    'site',
    ['business_state'],
  ),
  // AUT-4731: only who may invoice the order asks what "Kassieren" would take.
  'SalesOrderCheckoutController.checkout': op(
    'sales.order.invoice',
    BACK_OFFICE,
    'site',
  ),
  'SalesOrderController.createPartialInvoice': op(
    'sales.order.invoice',
    BACK_OFFICE,
    'site',
    ['business_state'],
  ),
  'CreditNotesController.list': op(
    'credit_note.read',
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['site_membership'],
  ),
  'CreditNotesController.cappedCount': op(
    'credit_note.read',
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['site_membership'],
  ),
  'CreditNotesController.getPdf': op(
    'credit_note.read',
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['document_site'],
  ),
  'CreditNotesController.findOne': op(
    'credit_note.read',
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['document_site'],
  ),
  'CreditNotesController.getStockReturns': op(
    'credit_note.read',
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['document_site'],
  ),
  'CreditNotesController.updateDraft': op(
    'credit_note.edit',
    ADMINS_ACCOUNTING,
    'site',
    ['document_site', 'business_state'],
  ),
  'CreditNotesController.finalize': op(
    'credit_note.finalize',
    ADMINS_ACCOUNTING,
    'site',
    ['document_site', 'fiscal_lock', 'business_state'],
  ),
  'CreditNotesController.void': op(
    'credit_note.void',
    ADMINS_ACCOUNTING,
    'site',
    ['document_site', 'fiscal_lock', 'business_state'],
  ),
  'CreditNoteReversalController.getState': op(
    'credit_note.read',
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['document_site'],
  ),
  'CreditNoteReversalController.getPdf': op(
    'credit_note.read',
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['document_site'],
  ),
  'CreditNoteReversalController.reverse': op(
    'credit_note.void',
    ADMINS_ACCOUNTING,
    'site',
    ['document_site', 'fiscal_lock', 'business_state'],
  ),
  'CreditNotesController.generatePdf': op(
    'credit_note.pdf.generate',
    ADMINS_ACCOUNTING,
    'site',
    ['document_site'],
  ),
  'InvoiceCreditNotesController.listForInvoice': op(
    'credit_note.read',
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['document_site'],
  ),
  'InvoiceCreditNotesController.distribute': op(
    'credit_note.create',
    ADMINS_ACCOUNTING,
    'site',
    ['document_site', 'business_state'],
  ),
  'InvoiceCreditNotesController.createFromInvoice': op(
    'credit_note.create',
    ADMINS_ACCOUNTING,
    'site',
    ['document_site', 'fiscal_lock', 'business_state'],
  ),
  // AUT-2952: a request is no document. SALES asks; only the credit-note writers decide.
  'CreditNoteRequestsController.create': op(
    'credit_note.request',
    BACK_OFFICE,
    'site',
    ['document_site', 'business_state'],
  ),
  'CreditNoteRequestsController.listOpen': op(
    'credit_note.read',
    BACK_OFFICE_ACCOUNTING,
    'site',
    ['site_membership'],
  ),
  'CreditNoteRequestsController.convert': op(
    'credit_note.create',
    ADMINS_ACCOUNTING,
    'site',
    ['document_site', 'fiscal_lock', 'business_state'],
  ),
  'CreditNoteRequestsController.reject': op(
    'credit_note.create',
    ADMINS_ACCOUNTING,
    'site',
    ['document_site', 'business_state'],
  ),
  'CustomerTransferPaymentsController.candidates': op(
    'invoice.transfer.record',
    ADMINS_ACCOUNTING,
    'site',
    ['document_site'],
  ),
  'CustomerTransferPaymentsController.record': op(
    'invoice.transfer.record',
    ADMINS_ACCOUNTING,
    'site',
    ['document_site', 'fiscal_lock', 'business_state'],
  ),
  'SettlementController.getSettlement': op(
    'invoice.settlement.read',
    ADMINS_ACCOUNTING,
    'site',
    ['document_site'],
  ),
  'SettlementController.recordSettlement': op(
    'invoice.settlement.record',
    ADMINS,
    'site',
    ['document_site', 'fiscal_lock', 'business_state'],
  ),
  // AUT-3319: admins only; a sales member's payment grant (AUT-3326) collects but never reverses.
  'SettlementController.reverseExternalSettlement': op(
    'fiscal_receipt.cancel',
    ADMINS,
    'site',
    ['document_site', 'fiscal_lock', 'business_state'],
  ),
  'SettlementController.recordTransferPayment': op(
    'invoice.transfer.record',
    ADMINS_ACCOUNTING,
    'site',
    ['document_site', 'fiscal_lock', 'business_state'],
  ),
  'SettlementController.reverseTransferPayment': op(
    'invoice.transfer.reverse',
    ADMINS_ACCOUNTING,
    'site',
    ['document_site', 'fiscal_lock', 'business_state'],
  ),
  'SettlementController.recordCreditPayout': op(
    'invoice.transfer.record',
    ADMINS_ACCOUNTING,
    'site',
    ['document_site', 'fiscal_lock', 'business_state'],
  ),
  'SettlementController.recordCreditOffset': op(
    'invoice.transfer.record',
    ADMINS_ACCOUNTING,
    'site',
    ['document_site', 'fiscal_lock', 'business_state'],
  ),
  'SettlementController.creditPayoutOptions': op(
    'invoice.transfer.record',
    ADMINS_ACCOUNTING,
    'site',
    ['document_site'],
  ),
  'SettlementController.creditOffsetCandidates': op(
    'invoice.transfer.record',
    ADMINS_ACCOUNTING,
    'site',
    ['document_site'],
  ),
  'SettlementController.advanceCandidates': op(
    'invoice.transfer.record',
    ADMINS_ACCOUNTING,
    'site',
    ['document_site'],
  ),
  'SettlementController.recordAdvanceOffset': op(
    'invoice.transfer.record',
    ADMINS_ACCOUNTING,
    'site',
    ['document_site', 'fiscal_lock', 'business_state'],
  ),
  'SettlementController.reverseCreditMovement': op(
    'invoice.transfer.reverse',
    ADMINS_ACCOUNTING,
    'site',
    ['document_site', 'fiscal_lock', 'business_state'],
  ),
  'SettlementController.reconcileSettlement': op(
    'invoice.settlement.reconcile',
    ADMINS,
    'site',
    ['document_site', 'fiscal_lock', 'business_state'],
  ),
  'FiscalReceiptsController.cancelFiscalReceipt': op(
    'fiscal_receipt.cancel',
    ADMINS,
    'site',
    ['document_site', 'fiscal_lock', 'business_state'],
  ),
  // AUT-2921: the controller's filter answers a refusal with FISCAL_PERIOD_UNLOCK_FORBIDDEN.
  'FiscalPeriodUnlockController.preview': op(
    'finance.settings.update',
    ADMINS,
    'tenant',
  ),
  'FiscalPeriodUnlockController.unlock': op(
    'finance.settings.update',
    ADMINS,
    'tenant',
    ['fiscal_lock'],
  ),
  'FinanceController.getSettings': op(
    'finance.settings.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'tenant',
  ),
  // AUT-4415: revenue of the whole business; the site must be one of the user's sites.
  'FinanceController.getRevenueStatement': op(
    'finance.revenue_report.read',
    ADMINS_ACCOUNTING,
    'tenant',
    ['site_membership'],
  ),
  // AUT-4519: cost and margin of the business; the sites must be the user's sites.
  'GrossProfitController.getReport': op(
    'finance.gross_profit.read',
    ADMINS_ACCOUNTING,
    'tenant',
    ['site_membership'],
  ),
  'FinanceController.updateSettings': op(
    'finance.settings.update',
    ADMINS,
    'tenant',
    ['fiscal_lock'],
  ),
  // AUT-2891: forward only; every other finance setting stays with `finance.settings.update`.
  'FinanceController.advanceLockDate': op(
    'finance.lock_date.advance',
    ADMINS_ACCOUNTING,
    'tenant',
    ['fiscal_lock'],
  ),
  // AUT-4900: starts the closing of a month or opens it again; the lock date stays.
  'FiscalClosingController.setClosingDate': op(
    'finance.lock_date.advance',
    ADMINS_ACCOUNTING,
    'tenant',
    ['fiscal_lock'],
  ),
  // AUT-4901: read by every dialog with a booking day.
  'BookingLockController.getBookingLock': op(
    'finance.settings.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'tenant',
  ),
  'FinanceController.listCostBearerPayers': op(
    'finance.settings.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'tenant',
  ),
  'FinanceController.upsertCostBearerPayer': op(
    'finance.settings.update',
    ADMINS,
    'tenant',
  ),
  'FinanceController.deleteCostBearerPayer': op(
    'finance.settings.update',
    ADMINS,
    'tenant',
  ),
  'DunningSettingsController.getSettings': op(
    'finance.dunning.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'DunningSettingsController.updateSettings': op(
    'finance.dunning.settings.update',
    ADMINS,
    'tenant',
  ),
  'DunningApprovalController.approve': op(
    'finance.dunning.approve',
    ADMINS,
    'tenant',
  ),
  'DunningApprovalController.undo': op(
    'finance.dunning.approve',
    ADMINS,
    'tenant',
  ),
  'DunningNoticeStatusController.history': op(
    'finance.dunning.run',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'DunningNoticeStatusController.send': op(
    'finance.dunning.approve',
    ADMINS,
    'tenant',
  ),
  'DunningNoticeStatusController.cancel': op(
    'finance.dunning.approve',
    ADMINS,
    'tenant',
  ),
  'DunningNoticePdfController.generate': op(
    'finance.dunning.approve',
    ADMINS,
    'tenant',
  ),
  'DunningNoticePdfController.download': op(
    'finance.dunning.run',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'DunningProposalController.dueSummary': op(
    'finance.dunning.read',
    ADMINS_ACCOUNTING,
    'tenant',
    ['site_membership'],
  ),
  'DunningProposalController.proposal': op(
    'finance.dunning.run',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'FinanceController.getRevenueGroups': op(
    'finance.revenue_group.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'tenant',
  ),
  'FinanceController.getRevenueGroupTaxRates': op(
    'finance.revenue_group.create',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'FinanceController.createRevenueGroup': op(
    'finance.revenue_group.create',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'FinanceController.updateRevenueGroup': op(
    'finance.revenue_group.update',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'DashboardRevenueController.summary': op(
    'report.revenue.read',
    BACK_OFFICE,
    'tenant',
    ['site_membership'],
  ),
  'ReceivableFlagController.set': op(
    'finance.dunning.block.update',
    ADMINS_ACCOUNTING,
    'tenant',
    ['site_membership', 'business_state'],
  ),
  'ReceivableFlagController.clear': op(
    'finance.dunning.block.update',
    ADMINS_ACCOUNTING,
    'tenant',
    ['site_membership', 'business_state'],
  ),
  'ReceivablesController.list': op(
    'finance.receivables.read',
    ADMINS_ACCOUNTING,
    'tenant',
    ['site_membership'],
  ),
  'ReceivablesController.customers': op(
    'finance.receivables.read',
    ADMINS_ACCOUNTING,
    'tenant',
    ['site_membership'],
  ),
  'ReceivablesController.recordContact': op(
    'finance.receivables.contact.create',
    ADMINS_ACCOUNTING,
    'tenant',
    ['site_membership'],
  ),
  'ReceivablesController.summary': op(
    'finance.receivables.read',
    ADMINS_ACCOUNTING,
    'tenant',
    ['site_membership'],
  ),
  'ReceivablesController.deposits': op(
    'finance.receivables.read',
    ADMINS_ACCOUNTING,
    'tenant',
    ['site_membership'],
  ),
  'ReceivablesController.payBackDeposit': op(
    'invoice.transfer.record',
    ADMINS_ACCOUNTING,
    'site',
    ['document_site', 'business_state'],
  ),
  'ReceivablesController.advances': op(
    'finance.receivables.read',
    ADMINS_ACCOUNTING,
    'tenant',
    ['site_membership'],
  ),
  'ReceivablesController.payBackAdvance': op(
    'invoice.transfer.record',
    ADMINS_ACCOUNTING,
    'site',
    ['fiscal_lock', 'business_state'],
  ),
  'ReceivablesController.exportCsv': op(
    'finance.receivables.read',
    ADMINS_ACCOUNTING,
    'tenant',
    ['site_membership'],
  ),
  'CustomerStatementController.list': op(
    'finance.receivables.read',
    ADMINS_ACCOUNTING,
    'tenant',
    ['site_membership'],
  ),
  'CustomerStatementController.download': op(
    'finance.receivables.read',
    ADMINS_ACCOUNTING,
    'tenant',
    ['site_membership'],
  ),
  'RecapitulativeStatementController.list': op(
    'finance.receivables.read',
    ADMINS_ACCOUNTING,
    'tenant',
    ['site_membership'],
  ),
  'PaymentJournalController.list': op(
    'finance.receivables.read',
    ADMINS_ACCOUNTING,
    'tenant',
    ['site_membership'],
  ),
  'PaymentJournalController.summary': op(
    'finance.receivables.read',
    ADMINS_ACCOUNTING,
    'tenant',
    ['site_membership'],
  ),
  'PaymentJournalController.exportCsv': op(
    'finance.receivables.read',
    ADMINS_ACCOUNTING,
    'tenant',
    ['site_membership'],
  ),
  'AccountingExportReadinessController.readiness': op(
    'accounting_export.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'AccountingAllocationBackfillController.missing': op(
    'accounting_export.read',
    ADMINS_ACCOUNTING,
    'tenant',
    ['site_membership'],
  ),
  // No fiscal_lock: an export needs a locked period, and the invoice is not changed.
  'AccountingAllocationBackfillController.backfill': op(
    'accounting_export.create',
    ADMINS_ACCOUNTING,
    'tenant',
    ['site_membership'],
  ),
  'AccountingExportReadinessController.drafts': op(
    'accounting_export.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'AccountingExportNotExportedController.summary': op(
    'accounting_export.read',
    ADMINS_ACCOUNTING,
    'tenant',
    ['site_membership'],
  ),
  'AccountingExportNotExportedController.controlSums': op(
    'accounting_export.read',
    ADMINS_ACCOUNTING,
    'tenant',
    ['site_membership'],
  ),
  'AccountingExportNotExportedController.list': op(
    'accounting_export.read',
    ADMINS_ACCOUNTING,
    'tenant',
    ['site_membership'],
  ),
  'AccountingExportNotExportedController.items': op(
    'accounting_export.read',
    ADMINS_ACCOUNTING,
    'tenant',
    ['site_membership'],
  ),
  'AccountingExportNotExportedController.mark': op(
    'accounting_export.create',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'AccountingExportNotExportedController.unmark': op(
    'accounting_export.create',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'AccountingExportController.preview': op(
    'accounting_export.preview',
    ADMINS_ACCOUNTING,
    'tenant',
    ['fiscal_lock'],
  ),
  'AccountingExportController.generate': op(
    'accounting_export.create',
    ADMINS_ACCOUNTING,
    'tenant',
    ['fiscal_lock'],
  ),
  'AccountingExportController.list': op(
    'accounting_export.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'AccountingExportController.findOne': op(
    'accounting_export.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'AccountingExportController.withdraw': op(
    'accounting_export.create',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'AccountingExportController.download': op(
    'accounting_export.download',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'LegacyOpenItemController.closurePreview': op(
    'legacy_open_item.close',
    ADMINS,
    'tenant',
  ),
  'LegacyOpenItemController.close': op(
    'legacy_open_item.close',
    ADMINS,
    'tenant',
  ),
  'LegacyOpenItemController.list': op(
    'legacy_open_item.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'LegacyOpenItemController.customerTotals': op(
    'legacy_open_item.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'LegacyOpenItemController.customerOptions': op(
    'legacy_open_item.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'LegacyOpenItemController.customerSummary': op(
    'legacy_open_item.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'LegacyOpenItemController.customerOverdueFlag': op(
    'legacy_open_item.flag.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'tenant',
  ),
  'LegacyOpenItemController.customerOverdueFlags': op(
    'legacy_open_item.flag.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'tenant',
  ),
  'LegacyOpenItemController.exportCsv': op(
    'legacy_open_item.export',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'MarginRuleController.findAll': op(
    'margin_rule.read',
    BACK_OFFICE_DEMO,
    'tenant',
  ),
  'MarginRuleController.suggestRetail': op(
    'margin_rule.read',
    BACK_OFFICE_DEMO,
    'tenant',
  ),
  'MarginRuleController.getThreshold': op(
    'margin_rule.read',
    BACK_OFFICE_DEMO,
    'tenant',
  ),
  'MarginRuleController.preview': op(
    'margin_rule.read',
    BACK_OFFICE_DEMO,
    'tenant',
  ),
  'MarginRuleController.updateThreshold': op(
    'margin_rule.threshold.update',
    ADMINS,
    'tenant',
  ),
  'MarginRuleController.create': op('margin_rule.create', ADMINS, 'tenant'),
  'MarginRuleController.update': op('margin_rule.update', ADMINS, 'tenant'),
  'MarginRuleController.patch': op('margin_rule.update', ADMINS, 'tenant'),
  'MarginRuleController.delete': op('margin_rule.delete', ADMINS, 'tenant'),
  // AUT-4354: resolving follows creating a document; reading follows customers and parts, writing is admin-only.
  'PriceImportController.run': op('margin_rule.create', ADMINS, 'tenant'),
  'PartsPricingController.resolve': op(
    'invoice.draft.create',
    BACK_OFFICE,
    'tenant',
  ),
  'PartsPricingController.preview': op(
    'margin_rule.read',
    BACK_OFFICE,
    'tenant',
  ),
  'PartsPricingController.listGroups': op(
    'margin_rule.read',
    BACK_OFFICE_DEMO,
    'tenant',
  ),
  'PartsPricingController.listPartGroups': op(
    'margin_rule.read',
    BACK_OFFICE_DEMO,
    'tenant',
  ),
  'PartsPricingController.listPriceLists': op(
    'margin_rule.read',
    BACK_OFFICE_DEMO,
    'tenant',
  ),
  'PartsPricingController.createGroup': op(
    'margin_rule.create',
    ADMINS,
    'tenant',
  ),
  'PartsPricingController.updateGroup': op(
    'margin_rule.update',
    ADMINS,
    'tenant',
  ),
  'PartsPricingController.createPartGroup': op(
    'margin_rule.create',
    ADMINS,
    'tenant',
  ),
  'PartsPricingController.updatePartGroup': op(
    'margin_rule.update',
    ADMINS,
    'tenant',
  ),
  'PartsPricingController.createPriceList': op(
    'margin_rule.create',
    ADMINS,
    'tenant',
  ),
  'PartsPricingController.updatePriceList': op(
    'margin_rule.update',
    ADMINS,
    'tenant',
  ),
  'CustomerController.create': op(
    'customer.create',
    BACK_OFFICE_DEMO,
    'tenant',
  ),
  'CustomerController.duplicateCheck': op(
    'customer.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'tenant',
  ),
  'CustomerController.findAll': op(
    'customer.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'tenant',
  ),
  'CustomerController.cappedCount': op(
    'customer.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'tenant',
  ),
  'CustomerController.findOne': op(
    'customer.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'tenant',
  ),
  'CustomerController.getActivity': op(
    'customer.read',
    BACK_OFFICE_DEMO_ACCOUNTING,
    'tenant',
  ),
  'CustomerController.update': op(
    'customer.update',
    BACK_OFFICE_DEMO,
    'tenant',
  ),
  // AUT-2827: the due date of the next invoice follows these terms, so SALES only reads them.
  'CustomerController.updatePaymentTerms': op(
    'customer.payment_terms.update',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  // AUT-4526: decides how the customer is billed, so SALES only reads it.
  'CustomerController.updateCollectiveBilling': op(
    'customer.collective_billing.update',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'CustomerController.liftLegacyRestriction': op(
    'customer.update',
    BACK_OFFICE,
    'tenant',
  ),
  'CustomerController.remove': op('customer.delete', BACK_OFFICE, 'tenant', [
    'business_state',
  ]),
  // A merge removes one of the two records: same right as deleting a customer (AUT-2821).
  'CustomerMergeController.preview': op(
    'customer.delete',
    BACK_OFFICE,
    'tenant',
  ),
  'CustomerMergeController.merge': op(
    'customer.delete',
    BACK_OFFICE,
    'tenant',
    ['business_state'],
  ),
  'CustomerController.art15Export': op(
    'customer.gdpr_export',
    ADMINS,
    'tenant',
  ),
  'CustomerController.art20Export': op(
    'customer.gdpr_export',
    ADMINS,
    'tenant',
  ),
  'CustomerController.erasureStatus': op('customer.erase', ADMINS, 'tenant'),
  'CustomerController.requestErasure': op('customer.erase', ADMINS, 'tenant'),
  'CustomerController.completeErasureResponse': op(
    'customer.erase',
    ADMINS,
    'tenant',
  ),
  'CustomerController.erase': op('customer.erase', ADMINS, 'tenant'),
  'CustomerNotesController.list': op(
    'customer.note.read',
    BACK_OFFICE,
    'tenant',
  ),
  'CustomerNotesController.create': op(
    'customer.note.manage',
    BACK_OFFICE,
    'tenant',
  ),
  'CustomerNotesController.update': op(
    'customer.note.manage',
    BACK_OFFICE,
    'tenant',
  ),
  'CustomerNotesController.setPinned': op(
    'customer.note.manage',
    BACK_OFFICE,
    'tenant',
  ),
  'CustomerNotesController.remove': op(
    'customer.note.manage',
    BACK_OFFICE,
    'tenant',
  ),
  'CustomerConsentController.getPreferences': op(
    'customer.consent.read',
    BACK_OFFICE,
    'tenant',
  ),
  'CustomerConsentController.getHistory': op(
    'customer.consent.read',
    BACK_OFFICE,
    'tenant',
  ),
  'CustomerConsentController.recordEvent': op(
    'customer.consent.record',
    BACK_OFFICE,
    'tenant',
  ),
  'CustomerConsentController.getConsentTexts': op(
    'customer.consent.read',
    BACK_OFFICE,
    'tenant',
  ),
  'CustomerConsentController.recordGrants': op(
    'customer.consent.record',
    BACK_OFFICE,
    'tenant',
  ),
  'CustomerConsentController.getNewAddressConsent': op(
    'customer.consent.read',
    BACK_OFFICE,
    'tenant',
  ),
  'CustomerConsentController.confirmNewAddressConsent': op(
    'customer.consent.record',
    BACK_OFFICE,
    'tenant',
  ),
  'CustomerAdvertisingBlockController.get': op(
    'customer.consent.read',
    BACK_OFFICE,
    'tenant',
  ),
  'CustomerAdvertisingBlockController.set': op(
    'customer.consent.record',
    BACK_OFFICE,
    'tenant',
  ),
  'CustomerAdvertisingBlockController.remove': op(
    'customer.consent.record',
    BACK_OFFICE,
    'tenant',
  ),
  'CustomerAdvertisingBlockController.liftPrivacyObjection': op(
    'customer.privacy_objection.lift',
    ADMINS,
    'tenant',
  ),
  'CustomerPrivacyDeclarationController.create': op(
    'customer.privacy.signature.request',
    BACK_OFFICE,
    'tenant',
  ),
  'CustomerPrivacyDeclarationController.options': op(
    'customer.privacy.signature.request',
    BACK_OFFICE,
    'tenant',
  ),
  'CustomerPrivacyDeclarationController.list': op(
    'customer.consent.read',
    BACK_OFFICE,
    'tenant',
  ),
  'CustomerPrivacyDeclarationController.recordPaper': op(
    'customer.consent.record',
    BACK_OFFICE,
    'tenant',
  ),
  'CustomerPrivacyDeclarationController.templatePdf': op(
    'customer.consent.read',
    BACK_OFFICE,
    'tenant',
  ),
  'CustomerPrivacyDeclarationController.paperDocument': op(
    'customer.consent.read',
    BACK_OFFICE,
    'tenant',
  ),
  'DunningBlockController.getCustomerBlock': op(
    'finance.dunning.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'DunningBlockController.getInvoiceBlock': op(
    'finance.dunning.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'DunningBlockController.setCustomerBlock': op(
    'finance.dunning.block.update',
    ADMINS_ACCOUNTING,
    'tenant',
    ['business_state'],
  ),
  'DunningBlockController.clearCustomerBlock': op(
    'finance.dunning.block.update',
    ADMINS_ACCOUNTING,
    'tenant',
    ['business_state'],
  ),
  'DunningBlockController.setInvoiceBlock': op(
    'finance.dunning.block.update',
    ADMINS_ACCOUNTING,
    'tenant',
    ['business_state'],
  ),
  'DunningBlockController.clearInvoiceBlock': op(
    'finance.dunning.block.update',
    ADMINS_ACCOUNTING,
    'tenant',
    ['business_state'],
  ),
  'BankReconciliationController.listSuggestions': op(
    'bank_reconciliation.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'BankReconciliationController.matchOverview': op(
    'bank_reconciliation.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'BankReconciliationController.searchCandidates': op(
    'bank_reconciliation.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'BankReconciliationController.listReturnSuggestions': op(
    'bank_reconciliation.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'BankReconciliationController.confirmReturn': op(
    'bank_reconciliation.manage',
    ADMINS_ACCOUNTING,
    'tenant',
    ['business_state'],
  ),
  'BankReconciliationController.fileCustomerCredit': op(
    'bank_reconciliation.manage',
    ADMINS_ACCOUNTING,
    'tenant',
    ['business_state'],
  ),
  'BankReconciliationController.bookDownPayment': op(
    'bank_reconciliation.manage',
    ADMINS_ACCOUNTING,
    'tenant',
    ['fiscal_lock', 'business_state'],
  ),
  'BankReconciliationController.listCustomerOrders': op(
    'bank_reconciliation.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'BankReconciliationController.fileSupplierBonus': op(
    'bank_reconciliation.manage',
    ADMINS_ACCOUNTING,
    'tenant',
    ['business_state'],
  ),
  'BankReconciliationController.fileSupplierBonusDocument': op(
    'bank_reconciliation.manage',
    ADMINS_ACCOUNTING,
    'site',
    ['fiscal_lock', 'business_state'],
  ),
  'BankReconciliationController.listIgnoreRules': op(
    'bank_reconciliation.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'BankReconciliationController.updateIgnoreRule': op(
    'bank_reconciliation.manage',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'BankReconciliationController.deleteIgnoreRule': op(
    'bank_reconciliation.manage',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'BankReconciliationController.confirm': op(
    'bank_reconciliation.manage',
    ADMINS_ACCOUNTING,
    'tenant',
    ['business_state'],
  ),
  'BankReconciliationController.collectiveOptions': op(
    'bank_reconciliation.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'BankReconciliationController.confirmCollective': op(
    'bank_reconciliation.manage',
    ADMINS_ACCOUNTING,
    'tenant',
    ['business_state'],
  ),
  'BankReconciliationController.linkPayment': op(
    'bank_reconciliation.manage',
    ADMINS_ACCOUNTING,
    'tenant',
    ['business_state'],
  ),
  'BankReconciliationController.undo': op(
    'bank_reconciliation.manage',
    ADMINS_ACCOUNTING,
    'tenant',
    ['business_state'],
  ),
  'BankReconciliationController.ignore': op(
    'bank_reconciliation.manage',
    ADMINS_ACCOUNTING,
    'tenant',
    ['business_state'],
  ),
  'BankReconciliationController.fileLegacy': op(
    'bank_reconciliation.manage',
    ADMINS_ACCOUNTING,
    'tenant',
    ['business_state'],
  ),
  'BankReconciliationController.importStatement': op(
    'bank_reconciliation.import',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'BankReconciliationController.listTransactions': op(
    'bank_reconciliation.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'BankReconciliationController.transactionSummary': op(
    'bank_reconciliation.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'BankReconciliationController.listImports': op(
    'bank_reconciliation.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'BankReconciliationController.listImportAccounts': op(
    'bank_reconciliation.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'BankReconciliationController.markHandled': op(
    'bank_reconciliation.manage',
    ADMINS_ACCOUNTING,
    'tenant',
    ['business_state'],
  ),
  'BankReconciliationController.createExport': op(
    'bank_reconciliation.manage',
    ADMINS_ACCOUNTING,
    'tenant',
    ['business_state'],
  ),
  'BankReconciliationController.listExports': op(
    'bank_reconciliation.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
  'BankReconciliationController.downloadExport': op(
    'bank_reconciliation.read',
    ADMINS_ACCOUNTING,
    'tenant',
  ),
};
