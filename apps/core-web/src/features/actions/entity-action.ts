import type { ReactNode } from 'react'
import type { LucideIcon } from 'lucide-react'

import type { Access } from '@/access/access'

import type { DataTableRowContextAction } from '@/components/data-table/data-table-context-menu'
import { requestEntityActionConfirm } from './action-confirm-host'

/**
 * Stable registry action id format: `<entity>.<action>` with optional dot-separated
 * child segments (`<entity>.<action>.<segment>...`, e.g. `customer.delete`,
 * `workOrder.jobCardPdf`, `workOrder.taskState.t1.done`). The first segment is the
 * camelCase entity name (`[a-z][a-zA-Z0-9]*`); each following segment is non-empty
 * alphanumeric (`[a-zA-Z0-9]+`) so child sub-menu items can include record ids.
 * Page action buttons rendered from the registry expose this id via `data-action-id`
 * so automated guard tests (AUT-700) can verify every page action resolves to a
 * registered definition.
 */
export const ENTITY_ACTION_ID_PATTERN = /^[a-z][a-zA-Z0-9]*(\.[a-zA-Z0-9]+)+$/

export const ENTITY_ACTION_IDS = {
  taskCreate: 'task.create',
  taskCallback: 'task.callback',
  taskTake: 'task.take',
  taskReached: 'task.reached',
  taskNotReached: 'task.notReached',
  taskDone: 'task.done',
  taskReassign: 'task.reassign',
  customerAddNote: 'customer.addNote',
  customerEditNote: 'customer.editNote',
  customerPinNote: 'customer.pinNote',
  customerDeleteNote: 'customer.deleteNote',
  customerMerge: 'customer.merge',
  customerCreate: 'customer.create',
  customerNewSalesOrder: 'customer.newSalesOrder',
  customerNewFreeInvoice: 'customer.newFreeInvoice',
  customerStartService: 'customer.startService',
  customerNewEstimate: 'customer.newEstimate',
  customerAddVehicle: 'customer.addVehicle',
  customerGrantConsent: 'customer.grantConsent',
  customerRevokeConsent: 'customer.revokeConsent',
  customerPrivacyOpen: 'customer.privacy.open',
  customerSetAdvertisingBlock: 'customer.setAdvertisingBlock',
  customerRemoveAdvertisingBlock: 'customer.removeAdvertisingBlock',
  customerLiftPrivacyObjection: 'customer.liftPrivacyObjection',
  customerLiftLegacyRestriction: 'customer.liftLegacyRestriction',
  customerGdprAccess: 'customer.gdprAccess',
  customerGdprExport: 'customer.gdprExport',
  customerGdprErase: 'customer.gdprErase',
  customerGdprRequestErasure: 'customer.gdprRequestErasure',
  customerGdprCompleteResponse: 'customer.gdprCompleteResponse',
  vehicleCreate: 'vehicle.create',
  vehicleEdit: 'vehicle.edit',
  vehicleDecommission: 'vehicle.decommission',
  vehicleReactivate: 'vehicle.reactivate',
  vehicleDelete: 'vehicle.delete',
  vehicleRecordMileage: 'vehicle.recordMileage',
  vehicleStartService: 'vehicle.startService',
  vehicleNewEstimate: 'vehicle.newEstimate',
  vehicleChangeCustomer: 'vehicle.changeCustomer',
  vehicleFetchData: 'vehicle.fetchData',
  vehicleAddParty: 'vehicle.addParty',
  vehicleCampaignAdd: 'vehicle.campaignAdd',
  vehicleNoticeAdd: 'vehicle.noticeAdd',
  vehicleNoticeEdit: 'vehicle.noticeEdit',
  vehicleNoticeMarkDone: 'vehicle.noticeMarkDone',
  vehicleNoticeDismiss: 'vehicle.noticeDismiss',
  vehicleOpenCampaignsPrevious: 'vehicle.openCampaignsPrevious',
  vehicleOpenCampaignsNext: 'vehicle.openCampaignsNext',
  vehicleOpenCampaignsResetFilters: 'vehicle.openCampaignsResetFilters',
  vehicleOpenCampaignsBulkDone: 'vehicle.openCampaignsBulkDone',
  vehicleOpenCampaignsAddToOrder: 'vehicle.openCampaignsAddToOrder',
  vehicleOpenCampaignsSelectAll: 'vehicle.openCampaignsSelectAll',
  vehicleOpenCampaignsAddSelected: 'vehicle.openCampaignsAddSelected',
  vehicleOpenCampaignsFollowUp: 'vehicle.openCampaignsFollowUp',
  vehicleOldPayersEnd: 'vehicle.oldPayersEnd',
  vehicleEndParty: 'vehicle.endParty',
  vehicleBack: 'vehicle.back',
  vehicleCopyVin: 'vehicle.copyVin',
  vehicleRecordInspection: 'vehicle.recordInspection',
  vehicleImportInspection: 'vehicle.importInspection',
  vehicleOpenInspectionOrder: 'vehicle.openInspectionOrder',
  vehicleCreateInspectionOrder: 'vehicle.createInspectionOrder',
  vehiclePickerlExport: 'vehicle.pickerl.export',
  customerEditBillTo: 'customer.editBillTo',
  customerOpen: 'customer.open',
  customerAuditHistory: 'customer.auditHistory',
  vehicleAuditHistory: 'vehicle.auditHistory',
  invoiceAuditHistory: 'invoice.auditHistory',
  workOrderAuditHistory: 'workOrder.auditHistory',
  customerDelete: 'customer.delete',
  workOrderEditBillTo: 'workOrder.editBillTo',
  workOrderEditApprover: 'workOrder.editApprover',
  workOrderRecordPayerApproval: 'workOrder.recordPayerApproval',
  workOrderOpenPayerApproval: 'workOrder.openPayerApproval',
  workOrderOpen: 'workOrder.open',
  workOrderCheckIn: 'workOrder.checkIn',
  workOrderAccept: 'workOrder.accept',
  workOrderJobCardPdf: 'workOrder.jobCardPdf',
  workOrderRecordTyreMeasurement: 'workOrder.recordTyreMeasurement',
  workOrderAssignMechanic: 'workOrder.assignMechanic',
  workOrderTaskState: 'workOrder.taskState',
  workOrderTaskCostBearer: 'workOrder.taskCostBearer',
  workOrderTaskPayer: 'workOrder.taskPayer',
  workOrderTaskLaborCorrect: 'workOrder.taskLaborCorrect',
  workshopPartRequestAssign: 'workshopPartRequest.assign',
  workshopPartRequestCancel: 'workshopPartRequest.cancel',
  workOrderCoreLines: 'workOrder.coreLines',
  workshopPartLineIssue: 'workshopPartLine.issue',
  workshopPartLineReturnStaged: 'workshopPartLine.returnStaged',
  workshopPartLineUndoIssue: 'workshopPartLine.undoIssue',
  workshopPartLineTakeFromStock: 'workshopPartLine.takeFromStock',
  workshopPickBoxReturned: 'workshopPickQueue.boxReturned',
  partsShortageOrder: 'partsShortage.order',
  partsShortageReserve: 'partsShortage.reserve',
  partsShortageTransfer: 'partsShortage.transfer',
  workOrderReschedule: 'workOrder.reschedule',
  workOrderPlanAppointment: 'workOrder.planAppointment',
  workOrderUndoNotes: 'workOrder.undoNotes',
  workOrderCheckout: 'workOrder.checkout',
  workOrderCancel: 'workOrder.cancel',
  workOrderAbort: 'workOrder.abort',
  workOrderOpenInvoice: 'workOrder.openInvoice',
  workOrderCreateDraftInvoice: 'workOrder.createDraftInvoice',
  workOrderSupplementaryBilling: 'workOrder.supplementaryBilling',
  workOrderIssueInvoice: 'workOrder.issueInvoice',
  workOrderPreviewDraftInvoice: 'workOrder.previewDraftInvoice',
  workOrderRegenerateDraftInvoice: 'workOrder.regenerateDraftInvoice',
  workOrderDiscardDraftInvoice: 'workOrder.discardDraftInvoice',
  workOrderReopenTask: 'workOrder.reopenTask',
  workOrderAddTask: 'workOrder.addTask',
  workOrderAddNoticeTask: 'workOrder.addNoticeTask',
  workOrderFitmentSearch: 'workOrder.fitmentSearch',
  workOrderAddPackage: 'workOrder.addPackage',
  workOrderAddDeduction: 'workOrder.addDeduction',
  workOrderDeleteTask: 'workOrder.deleteTask',
  workOrderCreateWarrantyClaim: 'workOrder.createWarrantyClaim',
  workOrderImportMeasurement: 'workOrder.importMeasurement',
  workOrderLoanerBook: 'workOrder.loanerBook',
  workOrderResumeWaitingTasks: 'workOrder.resumeWaitingTasks',
  workOrderConfirmReadyEmail: 'workOrder.confirmReadyEmail',
  workOrderReadyPhoneInformed: 'workOrder.readyPhoneInformed',
  workOrderResendReadyEmail: 'workOrder.resendReadyEmail',
  workOrderInformCustomer: 'workOrder.informCustomer',
  workOrderReportDelay: 'workOrder.reportDelay',
  workOrderContactEmail: 'workOrder.contactEmail',
  workOrderContactReached: 'workOrder.contactReached',
  workOrderContactNotReached: 'workOrder.contactNotReached',
  workOrderVehicleHandover: 'workOrder.vehicleHandover',
  workOrderVehicleHandoverRevert: 'workOrder.vehicleHandoverRevert',
  workOrderCarAway: 'workOrder.carAway',
  workOrderCarArrival: 'workOrder.carArrival',
  workOrderPlanNextVisit: 'workOrder.planNextVisit',
  workOrderCarAwayUndo: 'workOrder.carAwayUndo',
  workOrderInformRescheduledCustomer: 'workOrder.informRescheduledCustomer',
  workOrderCreateEstimate: 'workOrder.createEstimate',
  workOrderReviseEstimate: 'workOrder.reviseEstimate',
  workOrderNotifyEstimateOverrun: 'workOrder.notifyEstimateOverrun',
  workOrderReviseAndSendEstimate: 'workOrder.reviseAndSendEstimate',
  workOrderSendEstimate: 'workOrder.sendEstimate',
  workOrderRecordEstimateDecision: 'workOrder.recordEstimateDecision',
  workOrderPreviewEstimate: 'workOrder.previewEstimate',
  workOrderDownloadEstimatePdf: 'workOrder.downloadEstimatePdf',
  workOrderAskWarrantyApproval: 'workOrder.askWarrantyApproval',
  warrantyApprovalAnswer: 'warrantyApproval.answer',
  warrantyApprovalAskMore: 'warrantyApproval.askMore',
  warrantyApprovalBillCustomer: 'warrantyApproval.billCustomer',
  warrantyApprovalBillDealer: 'warrantyApproval.billDealer',
  warrantyApprovalCreateClaim: 'warrantyApproval.createClaim',
  warrantyClaimPrint: 'warrantyClaim.print',
  warrantyClaimSubmit: 'warrantyClaim.submit',
  warrantyClaimApprove: 'warrantyClaim.approve',
  warrantyClaimReject: 'warrantyClaim.reject',
  warrantyClaimClose: 'warrantyClaim.close',
  warrantyClaimDelete: 'warrantyClaim.delete',
  warrantyClaimUseLinesTotal: 'warrantyClaim.useLinesTotal',
  warrantyClaimPayCustomer: 'warrantyClaim.payCustomer',
  warrantyClaimPayWarranty: 'warrantyClaim.payWarranty',
  warrantyClaimPayGoodwill: 'warrantyClaim.payGoodwill',
  warrantyClaimPayInternal: 'warrantyClaim.payInternal',
  warrantyClaimTransferFile: 'warrantyClaim.transferFile',
  warrantyClaimImportAnswer: 'warrantyClaim.importAnswer',
  loanerVehicleAdd: 'loanerVehicle.add',
  loanerVehicleBook: 'loanerVehicle.book',
  loanerVehicleEdit: 'loanerVehicle.edit',
  loanerVehicleMaintenance: 'loanerVehicle.maintenance',
  loanerVehicleAvailable: 'loanerVehicle.available',
  loanerVehicleRetire: 'loanerVehicle.retire',
  loanerVehicleRemove: 'loanerVehicle.remove',
  loanerVehicleCorrectReturn: 'loanerVehicle.correctReturn',
  loanerBookingHandOver: 'loanerBooking.handOver',
  loanerBookingReturn: 'loanerBooking.return',
  loanerBookingExtend: 'loanerBooking.extend',
  loanerBookingLinkOrder: 'loanerBooking.linkOrder',
  loanerFeeInvoice: 'loanerFee.invoice',
  loanerFeeWaive: 'loanerFee.waive',
  loanerBookingEdit: 'loanerBooking.edit',
  loanerBookingProtocol: 'loanerBooking.protocol',
  loanerBookingCancel: 'loanerBooking.cancel',
  loanerBookingNoShow: 'loanerBooking.noShow',
  loanerBookingPrint: 'loanerBooking.print',
  loanerVehicleWhoHad: 'loanerVehicle.whoHad',
  loanerHistoryPrint: 'loanerHistory.print',
  loanerHistoryExport: 'loanerHistory.export',
  pickToteSlipPrint: 'pickToteSlip.print',
  agentProposalBatchApprove: 'agentProposal.batchApprove',
  workshopFindingAdoptLines: 'workshopFinding.adoptLines',
  workshopFindingAccept: 'workshopFinding.accept',
  workshopFindingReject: 'workshopFinding.reject',
  agentProposalClearSelection: 'agentProposal.clearSelection',
  agentProposalSwitchSite: 'agentProposal.switchSite',
  agentSupervisionMarkSeen: 'agentSupervision.markSeen',
  bookingRequestAccept: 'bookingRequest.accept',
  bookingRequestAcceptSeparate: 'bookingRequest.acceptSeparate',
  bookingRequestReschedule: 'bookingRequest.reschedule',
  bookingRequestReject: 'bookingRequest.reject',
  bookingRequestRetentionHold: 'bookingRequest.retentionHold',
  vehicleOpen: 'vehicle.open',
  vehiclePickerlContact: 'vehicle.pickerl.contact',
  gewaehrleistungFollowUp: 'gewaehrleistung.followUp',
  vehiclePickerlHide: 'vehicle.pickerl.hide',
  vehiclePickerlUnhide: 'vehicle.pickerl.unhide',
  estimateOpen: 'estimate.open',
  estimateFollowUp: 'estimate.followUp',
  estimateNoCalls: 'estimate.noCalls',
  estimateCreate: 'estimate.create',
  tyreSetRecordTyreMeasurement: 'tyreSet.recordTyreMeasurement',
  tyreSetCreate: 'tyreSet.create',
  tyreSetSwap: 'tyreSet.swap',
  tyreSetOutboundAssign: 'tyreSet.outboundAssign',
  tyreSetOutboundRemove: 'tyreSet.outboundRemove',
  tyreSetEdit: 'tyreSet.edit',
  tyreSetPrintTag: 'tyreSet.printTag',
  tyreSetCheckIn: 'tyreSet.checkIn',
  tyreSetBillStorageFee: 'tyreSet.billStorageFee',
  tyreSetCheckOut: 'tyreSet.checkOut',
  tyreSetMove: 'tyreSet.move',
  tyreSetDispose: 'tyreSet.dispose',
  tyreSetDisposalObjection: 'tyreSet.disposalObjection',
  tyreSetDisposalComplete: 'tyreSet.disposalComplete',
  tyreSetDisposalRevert: 'tyreSet.disposalRevert',
  tyreSetDisposerProof: 'tyreSet.disposerProof',
  tyreSetExportDueCsv: 'tyreSet.exportDueCsv',
  tyreSetShowAll: 'tyreSet.showAll',
  tyreSetShowDue: 'tyreSet.showDue',
  tyreSetSendReminder: 'tyreSet.sendReminder',
  inventoryCountCreate: 'inventoryCount.create',
  inventoryCountOpen: 'inventoryCount.open',
  inventoryCountComplete: 'inventoryCount.complete',
  inventoryCountFinish: 'inventoryCount.finish',
  inventoryCountPost: 'inventoryCount.post',
  inventoryCountPrint: 'inventoryCount.print',
  inventoryCountExport: 'inventoryCount.export',
  inventoryCountProtocolPrint: 'inventoryCount.protocolPrint',
  inventoryCountCancel: 'inventoryCount.cancel',
  inventoryCountAddLine: 'inventoryCount.addLine',
  inventoryCountCancelCompleted: 'inventoryCount.cancelCompleted',
  inventoryCountLineRecount: 'inventoryCount.lineRecount',
  inventoryCountRecountSelectDifferences: 'inventoryCount.recountSelectDifferences',
  inventoryCountRecountClearSelection: 'inventoryCount.recountClearSelection',
  inventoryCountRecountSelected: 'inventoryCount.recountSelected',
  inventoryCountDiscardUnsaved: 'inventoryCount.discardUnsaved',
  stockTransferCreate: 'stockTransfer.create',
  stockTransferEdit: 'stockTransfer.edit',
  stockTransferApprove: 'stockTransfer.approve',
  stockTransferReject: 'stockTransfer.reject',
  stockTransferCancel: 'stockTransfer.cancel',
  stockTransferShip: 'stockTransfer.ship',
  stockTransferReceive: 'stockTransfer.receive',
  stockTransferReturn: 'stockTransfer.return',
  stockTransferFound: 'stockTransfer.found',
  stockTransferWriteOff: 'stockTransfer.writeOff',
  stockTransferAcceptReturn: 'stockTransfer.acceptReturn',
  stockTransferPrintPackingSlip: 'stockTransfer.printPackingSlip',
  stockTransferPrintDeliveryNote: 'stockTransfer.printDeliveryNote',
  stockTransferSwitchSite: 'stockTransfer.switchSite',
  legacyOpenItemsExportCsv: 'legacyOpenItems.exportCsv',
  legacyOpenItemsClose: 'legacyOpenItems.close',
  receivablesExportCsv: 'receivables.exportCsv',
  dunningCreateProposal: 'dunning.createProposal',
  dunningApprove: 'dunning.approve',
  dunningUndoApproval: 'dunning.undoApproval',
  dunningOpenPdf: 'dunning.openPdf',
  dunningDownloadPdf: 'dunning.downloadPdf',
  dunningMarkSent: 'dunning.markSent',
  dunningCancelNotice: 'dunning.cancelNotice',
  dunningSetBlock: 'dunning.setBlock',
  dunningClearBlock: 'dunning.clearBlock',
  dunningSaveSettings: 'dunning.saveSettings',
  revenueExportCsv: 'revenue.exportCsv',
  grossProfitExportCsv: 'grossProfit.exportCsv',
  paymentJournalExportCsv: 'paymentJournal.exportCsv',
  inventoryValueExportCsv: 'inventoryValue.exportCsv',
  recapitulativeStatementExportCsv: 'recapitulativeStatement.exportCsv',
  vehicleDepositPayBack: 'vehicleDeposit.payBack',
  customerAdvancePayBack: 'customerAdvance.payBack',
  downPaymentRequest: 'downPayment.request',
  workshopKpiExportWorkCsv: 'workshopKpi.exportWorkCsv',
  workshopKpiExportStockCsv: 'workshopKpi.exportStockCsv',
  autosignConnectionCreate: 'autosign.connectionCreate',
  financePeriodUnlock: 'finance.periodUnlock',
  accountingExportWithdraw: 'accountingExport.withdraw',
  financeEInvoiceActivation: 'finance.eInvoiceActivation',
  invoiceEInvoiceXml: 'invoice.eInvoiceXml',
  invoiceEInvoicePdf: 'invoice.eInvoicePdf',
  invoiceEInvoiceSend: 'invoice.eInvoiceSend',
  creditNoteEInvoiceXml: 'creditNote.eInvoiceXml',
  creditNoteEInvoicePdf: 'creditNote.eInvoicePdf',
  creditNoteEInvoiceSend: 'creditNote.eInvoiceSend',
  autosignConnectionTest: 'autosign.connectionTest',
  autosignConnectionConfirmAvv: 'autosign.connectionConfirmAvv',
  autosignConnectionEnable: 'autosign.connectionEnable',
  autosignConnectionDisable: 'autosign.connectionDisable',
  autosignConnectionReplaceKey: 'autosign.connectionReplaceKey',
  autosignConnectionRetire: 'autosign.connectionRetire',
  autosignPrivacyUpload: 'autosign.privacyUpload',
  autosignPrivacyValidate: 'autosign.privacyValidate',
  autosignPrivacyEditManifest: 'autosign.privacyEditManifest',
  autosignPrivacyPublish: 'autosign.privacyPublish',
  autosignPrivacyRetire: 'autosign.privacyRetire',
  documentBrandingReplaceFooter: 'documentBranding.replaceFooter',
  autosignFailedRequestRetry: 'autosign.failedRequestRetry',
  customerPrivacyTablet: 'customerPrivacy.tablet',
  customerPrivacyLinkEmail: 'customerPrivacy.linkEmail',
  customerPrivacyLinkHandout: 'customerPrivacy.linkHandout',
  customerPrivacyResend: 'customerPrivacy.resend',
  customerPrivacyShowLink: 'customerPrivacy.showLink',
  customerPrivacyRefresh: 'customerPrivacy.refresh',
  customerPrivacyWithdraw: 'customerPrivacy.withdraw',
  customerPrivacySignedPdf: 'customerPrivacy.signedPdf',
  customerPrivacyPrintTemplate: 'customerPrivacy.printTemplate',
  customerPrivacyPaper: 'customerPrivacy.paper',
  customerPrivacyPaperProof: 'customerPrivacy.paperProof',
  estimateSignatureTablet: 'estimateSignature.tablet',
  estimateSignatureLinkEmail: 'estimateSignature.linkEmail',
  estimateSignatureLinkHandout: 'estimateSignature.linkHandout',
  estimateSignatureShowLink: 'estimateSignature.showLink',
  estimateSignatureRemind: 'estimateSignature.remind',
  estimateSignatureResend: 'estimateSignature.resend',
  estimateSignatureWithdraw: 'estimateSignature.withdraw',
  estimateSignatureRefresh: 'estimateSignature.refresh',
  estimateSignatureSignedPdf: 'estimateSignature.signedPdf',
  estimateSignatureEvidence: 'estimateSignature.evidence',
  accountingExportReadinessCreateExport: 'accountingExportReadiness.createExport',
  accountingExportReadinessCurrentMonth: 'accountingExportReadiness.currentMonth',
  accountingExportReadinessResetFilters: 'accountingExportReadiness.resetFilters',
  accountingExportReadinessBackfillAccount: 'accountingExportReadiness.backfillAccount',
  accountingExportReadinessSetCreditorAccount: 'accountingExportReadiness.setCreditorAccount',
  accountingExportReadinessCloseMonth: 'accountingExportReadiness.closeMonth',
  accountingExportReadinessMarkByHand: 'accountingExportReadiness.markByHand',
  accountingExportReadinessUnmarkByHand: 'accountingExportReadiness.unmarkByHand',
  accountingExportReadinessNotExportedCsv: 'accountingExportReadiness.notExportedCsv',
  accountingExportReadinessNotExportedAllCsv: 'accountingExportReadiness.notExportedAllCsv',
  importJobResume: 'importJob.resume',
  importJobOpen: 'importJob.open',
  importJobUndo: 'importJob.undo',
  importJobRestorePrevious: 'importJob.restorePrevious',
  importJobDownloadErrors: 'importJob.downloadErrors',
  importJobCancel: 'importJob.cancel',
  workshopHolidayEdit: 'workshopHoliday.edit',
  workshopTyrePrepareMark: 'workshopTyrePrepare.mark',
  workshopTyrePrepareUnmark: 'workshopTyrePrepare.unmark',
  workshopTyrePreparePrint: 'workshopTyrePrepare.print',
  workshopTyreReceiptPrint: 'workshopTyreReceipt.print',
  workshopTyreReceiptSign: 'workshopTyreReceipt.sign',
  workshopCommandApply: 'workshopCommand.apply',
  workshopCommandApplyNow: 'workshopCommand.applyNow',
  workshopCommandReview: 'workshopCommand.review',
  workshopCommandDictate: 'workshopCommand.dictate',
  workshopCommandEdit: 'workshopCommand.edit',
  workshopCommandReset: 'workshopCommand.reset',
  workshopCommandChoose: 'workshopCommand.choose',
  workshopCommandOpenOrders: 'workshopCommand.openOrders',
  workshopCommandExit: 'workshopCommand.exit',
  workshopScanTyreLabel: 'workshop.scanTyreLabel',
  creditNoteCreate: 'creditNote.create',
  creditNotePrint: 'creditNote.print',
  creditNoteFinalize: 'creditNote.finalize',
  creditNoteVoid: 'creditNote.void',
  creditNoteReverse: 'creditNote.reverse',
  creditNoteReversalPdf: 'creditNote.reversalPdf',
  vehicleSaleReverse: 'vehicleSale.reverse',
  invoiceCreateFromOrder: 'invoice.createFromOrder',
  invoiceCreateFree: 'invoice.createFree',
  invoiceDownloadPdf: 'invoice.downloadPdf',
  invoicePreview: 'invoice.preview',
  invoiceSend: 'invoice.send',
  pdfPreviewOpenInNewTab: 'pdfPreview.openInNewTab',
  invoiceCreateCreditNote: 'invoice.createCreditNote',
  invoiceRequestCreditNote: 'invoice.requestCreditNote',
  creditNoteRequestConvert: 'creditNoteRequest.convert',
  creditNoteRequestReject: 'creditNoteRequest.reject',
  invoiceOpenWorkshopOrder: 'invoice.openWorkshopOrder',
  invoiceSwitchSite: 'invoice.switchSite',
  workOrderSwitchSite: 'workOrder.switchSite',
  invoiceFinalize: 'invoice.finalize',
  invoiceDiscardDraft: 'invoice.discardDraft',
  invoiceRecordSettlement: 'invoice.recordSettlement',
  invoiceTakeRegisterPayment: 'invoice.takeRegisterPayment',
  invoiceCorrectRegisterPayment: 'invoice.correctRegisterPayment',
  invoicePrintRegisterReceipt: 'invoice.printRegisterReceipt',
  cashBookTransfer: 'cashBook.transfer',
  cashBookExpense: 'cashBook.expense',
  cashBookOtherIncome: 'cashBook.otherIncome',
  cashBookPrivate: 'cashBook.private',
  cashBookOldPayment: 'cashBook.oldPayment',
  cashBookOldPayout: 'cashBook.oldPayout',
  cashBookSafeDeposit: 'cashBook.safeDeposit',
  cashBookSafeCount: 'cashBook.safeCount',
  cashBookZeroReceipt: 'cashBook.zeroReceipt',
  cashBookCorrect: 'cashBook.correct',
  cashBookPrintReceipt: 'cashBook.printReceipt',
  cashBookVoucher: 'cashBook.voucher',
  cashBookConfirmApproval: 'cashBook.confirmApproval',
  cashBookClosing: 'cashBook.closing',
  cashBookReport: 'cashBook.report',
  cashBookCorrectMethod: 'cashBook.correctMethod',
  cashClosingPrint: 'cashClosing.print',
  cashReportPrint: 'cashClosing.printReport',
  cashClosingExplain: 'cashClosing.explainTerminal',
  cashClosingCancelPayment: 'cashClosing.cancelPayment',
  invoiceReverseSettlement: 'invoice.reverseSettlement',
  invoiceRecordTransfer: 'invoice.recordTransfer',
  invoicePayoutCredit: 'invoice.payoutCredit',
  invoiceOffsetCredit: 'invoice.offsetCredit',
  invoiceOffsetAdvance: 'invoice.offsetAdvance',
  invoicePrintWriteOffReceipt: 'invoice.printWriteOffReceipt',
  invoiceReconcileSettlement: 'invoice.reconcileSettlement',
  invoiceCancelFiscalReceipt: 'invoice.cancelFiscalReceipt',
  purchaseInvoiceRecordPayment: 'purchaseInvoice.recordPayment',
  purchaseInvoiceCancelPayment: 'purchaseInvoice.cancelPayment',
  vehiclePayableRecordPayment: 'vehiclePayable.recordPayment',
  vehiclePayableCancelPayment: 'vehiclePayable.cancelPayment',
  vehiclePayableUploadContract: 'vehiclePayable.uploadContract',
  vehiclePayableOpenContract: 'vehiclePayable.openContract',
  vehiclePayablePayBank: 'vehiclePayable.payBank',
  vehicleLoanRecord: 'vehicleLoan.record',
  vehicleLoanRemove: 'vehicleLoan.remove',
  vehicleLoanPapers: 'vehicleLoan.papers',
  vehicleLoanUploadLetter: 'vehicleLoan.uploadLetter',
  vehicleLoanOpenLetter: 'vehicleLoan.openLetter',
  vehiclePayableEnterBill: 'vehiclePayable.enterBill',
  vehiclePayableOpenBill: 'vehiclePayable.openBill',
  vendorCreditNoteRecord: 'vendorCreditNote.record',
  vendorCreditNoteOffset: 'vendorCreditNote.offset',
  purchaseInvoiceCancel: 'purchaseInvoice.cancel',
  purchaseInvoiceUploadDocument: 'purchaseInvoice.uploadDocument',
  purchaseInvoicePostDraft: 'purchaseInvoice.postDraft',
  purchaseInvoiceAttachDocument: 'purchaseInvoice.attachDocument',
  purchaseInvoiceCopyAsDraft: 'purchaseInvoice.copyAsDraft',
  purchaseInvoiceDeleteDraft: 'purchaseInvoice.deleteDraft',
  savedViewOpen: 'savedView.open',
  savedViewRename: 'savedView.rename',
  savedViewDelete: 'savedView.delete',
  savedViewShare: 'savedView.share',
  savedViewUnshare: 'savedView.unshare',
  savedViewCopy: 'savedView.copy',
  inventoryItemBulkAdjustPrice: 'inventoryItem.bulkAdjustPrice',
  inventoryItemMove: 'inventoryItem.move',
  inventoryItemReceive: 'inventoryItem.receive',
  inventoryItemAdjust: 'inventoryItem.adjust',
  inventoryItemEdit: 'inventoryItem.edit',
  inventoryItemDeactivate: 'inventoryItem.deactivate',
  inventoryItemReactivate: 'inventoryItem.reactivate',
  inventoryItemDelete: 'inventoryItem.delete',
  inventoryItemPrintLabel: 'inventoryItem.printLabel',
  storageLocationPrintLabel: 'storageLocation.printLabel',
  inventoryTransactionReverse: 'inventoryTransaction.reverse',
  salesOrderDelete: 'salesOrder.delete',
  counterPartOrder: 'counterPart.order',
  counterPartPickupEmail: 'counterPart.pickupEmail',
  counterPartCancelSupplierOrder: 'counterPart.cancelSupplierOrder',
  counterPartKeepStock: 'counterPart.keepStock',
  counterPartReturnToVendor: 'counterPart.returnToVendor',
  counterPartPrintLabels: 'counterPart.printLabels',
  partCancellationRequest: 'partCancellation.request',
  partCancellationLine: 'partCancellation.line',
  partCancellationDropDraft: 'partCancellation.dropDraft',
  partCancellationKeep: 'partCancellation.keep',
  partCancellationReturn: 'partCancellation.return',
  partCancellationReassign: 'partCancellation.reassign',
  partCancellationConfirmed: 'partCancellation.confirmed',
  partCancellationRefused: 'partCancellation.refused',
  partCancellationDone: 'partCancellation.done',
  salesOrderCreateInvoice: 'salesOrder.createInvoice',
  salesOrderCreatePartialInvoice: 'salesOrder.createPartialInvoice',
  salesOrderReleasePicks: 'salesOrder.releasePicks',
  salesOrderPick: 'salesOrder.pick',
  salesOrderEditBillTo: 'salesOrder.editBillTo',
  salesOrderAdvanceStatus: 'salesOrder.advanceStatus',
  salesOrderCancel: 'salesOrder.cancel',
  salesQuotePdf: 'salesQuote.pdf',
  salesQuoteSend: 'salesQuote.send',
  salesQuoteConvert: 'salesQuote.convert',
  salesQuoteReject: 'salesQuote.reject',
  salesOrderReturn: 'salesOrder.return',
  invoiceBacklogCreateSales: 'invoiceBacklog.createSales',
  invoiceBacklogCreateWorkshop: 'invoiceBacklog.createWorkshop',
  invoiceBacklogRetry: 'invoiceBacklog.retry',
  salesOrderPrintPickList: 'salesOrder.printPickList',
  salesOrderPrintDeliveryNote: 'salesOrder.printDeliveryNote',
  salesOrderPrintOrderConfirmation: 'salesOrder.printOrderConfirmation',
  salesOrderLineReleasePicks: 'salesOrder.line.releasePicks',
  salesOrderLinePick: 'salesOrder.line.pick',
  bankStatementUpload: 'bankStatement.upload',
  bankAccountingOpen: 'bankAccounting.open',
  bankTransactionConfirm: 'bankTransaction.confirm',
  bankTransactionConfirmReturn: 'bankTransaction.confirmReturn',
  bankTransactionLink: 'bankTransaction.link',
  bankTransactionFileLegacy: 'bankTransaction.fileLegacy',
  bankTransactionIgnore: 'bankTransaction.ignore',
  bankTransactionCollective: 'bankTransaction.collective',
  bankTransactionCustomerMoney: 'bankTransaction.customerMoney',
  bankTransactionSupplierBonus: 'bankTransaction.supplierBonus',
  bankTransactionIgnoreRules: 'bankTransaction.ignoreRules',
  bankTransactionUndo: 'bankTransaction.undo',
  bankTransactionReviewMatches: 'bankTransaction.reviewMatches',
  bankTransactionBookMatches: 'bankTransaction.bookMatches',
  bankTransactionUndoBatch: 'bankTransaction.undoBatch',
  platformTenantMemberReactivate: 'platformTenantMember.reactivate',
  hrEmployeeCreate: 'hrEmployee.create',
  hrEmployeeDeactivate: 'hrEmployee.deactivate',
  hrEmployeeRaiseLeave: 'hrEmployee.raiseLeave',
  hrEmployeeSaveServiceDate: 'hrEmployee.saveServiceDate',
  hrAttendanceRequestCreate: 'hrAttendance.requestCorrection',
  hrAttendanceRequestApprove: 'hrAttendance.requestApprove',
  hrAttendanceRequestReject: 'hrAttendance.requestReject',
  hrLeaveBook: 'hrLeave.book',
  hrLeaveYearEnd: 'hrLeave.yearEnd',
  hrLeaveCarryover: 'hrLeave.carryover',
  hrLeaveRemind: 'hrLeave.remind',
  hrLeaveForfeit: 'hrLeave.forfeit',
  hrLeaveForfeitRevert: 'hrLeave.forfeitRevert',
  hrLeavePreviousMonth: 'hrLeave.previousMonth',
  hrLeaveNextMonth: 'hrLeave.nextMonth',
  hrLeaveCurrentMonth: 'hrLeave.currentMonth',
  hrLeaveEdit: 'hrLeave.edit',
  hrLeavePreviousYear: 'hrLeave.previousYear',
  hrLeaveNextYear: 'hrLeave.nextYear',
  hrLeaveCancel: 'hrLeave.cancel',
  hrLeaveApprove: 'hrLeave.approve',
  hrLeaveReject: 'hrLeave.reject',
  hrLeaveNoticeDismiss: 'hrLeave.noticeDismiss',
  hrAttendanceConfirmReview: 'hrAttendance.confirmReview',
  hrAttendanceAddBreak: 'hrAttendance.addBreak',
  hrAttendanceExportMonthDays: 'hrAttendance.exportMonthDaysCsv',
  hrAttendanceExportMonthTotals: 'hrAttendance.exportMonthTotalsCsv',
  vehicleOrderCreate: 'vehicleOrder.create',
  vehicleOrderBack: 'vehicleOrder.back',
  vehicleOrderMarkOrdered: 'vehicleOrder.markOrdered',
  vehicleOrderCopy: 'vehicleOrder.copy',
  vehicleOrderCancel: 'vehicleOrder.cancel',
  vehicleOrderChangeDate: 'vehicleOrder.changeDate',
  vehicleOrderAssignCustomer: 'vehicleOrder.assignCustomer',
  vehicleOrderEditCustomer: 'vehicleOrder.editCustomer',
  vehicleOrderUploadSigned: 'vehicleOrder.uploadSigned',
  vehicleOrderReopen: 'vehicleOrder.reopen',
  vehicleOrderWithdraw: 'vehicleOrder.withdraw',
  vehicleOrderOpenDocument: 'vehicleOrder.openDocument',
  vehicleStockReports: 'vehicleStock.reports',
  vehicleStockSales: 'vehicleStock.sales',
  vehicleStockCreatePurchase: 'vehicleStock.createPurchase',
  vehicleStockDeleteDraft: 'vehicleStock.deleteDraft',
  vehicleStockBack: 'vehicleStock.back',
  vehicleStockListing: 'vehicleStock.listing',
  vehicleStockPrep: 'vehicleStock.stockPrep',
  vehicleStockMoveSite: 'vehicleStock.moveSite',
  vehicleStockSell: 'vehicleStock.sell',
  vehicleStockTestDrive: 'vehicleStock.testDrive',
  vehicleStockTestDrivePrint: 'vehicleStock.testDrivePrint',
  vehicleStockReserve: 'vehicleStock.reserve',
  vehicleStockReserveChange: 'vehicleStock.reserveChange',
  vehicleStockReserveRelease: 'vehicleStock.reserveRelease',
  vehicleStockCostAdd: 'vehicleStock.costAdd',
  vehicleStockCostReverse: 'vehicleStock.costReverse',
  vehicleArrivalSaveOk: 'vehicleArrival.saveOk',
  vehicleArrivalSave: 'vehicleArrival.save',
  vehicleArrivalClear: 'vehicleArrival.clear',
  vehicleArrivalRepairOrder: 'vehicleArrival.repairOrder',
  transportClaimEdit: 'transportClaim.edit',
  transportClaimRefund: 'transportClaim.refund',
  vehicleStockReportsStock: 'vehicleStockReports.stock',
  vehicleStockReportsExportCsv: 'vehicleStockReports.exportCsv',
  vehicleStockReportsVatCorrections: 'vehicleStockReports.vatCorrections',
  vehicleStockReportsShowAge: 'vehicleStockReports.showAge',
  vehicleStockReportsShowMargin: 'vehicleStockReports.showMargin',
  vehicleStockReportsPreviousPage: 'vehicleStockReports.previousPage',
  vehicleStockReportsNextPage: 'vehicleStockReports.nextPage',
  vehicleStockReportsResetFilters: 'vehicleStockReports.resetFilters',
  vehicleStockReportsBucketAll: 'vehicleStockReports.bucketAll',
  vehicleStockReportsBucket030: 'vehicleStockReports.bucket030',
  vehicleStockReportsBucket3160: 'vehicleStockReports.bucket3160',
  vehicleStockReportsBucket6190: 'vehicleStockReports.bucket6190',
  vehicleStockReportsBucket91180: 'vehicleStockReports.bucket91180',
  vehicleStockReportsBucketOver180: 'vehicleStockReports.bucketOver180',
  vehicleStockReportsBucketOver90: 'vehicleStockReports.bucketOver90',
  vehicleStockReportsBucketMissingDate: 'vehicleStockReports.bucketMissingDate',
  vehiclePurchaseBack: 'vehiclePurchase.back',
  vehiclePurchaseReceive: 'vehiclePurchase.receive',
  vehiclePurchaseReverse: 'vehiclePurchase.reverse',
  vehiclePurchaseAddPrice: 'vehiclePurchase.addPrice',
  vehiclePurchaseConfirmTax: 'vehiclePurchase.confirmTax',
  vehicleStockSaveNova: 'vehicleStock.saveNova',
  vehicleStockOpenNovaDocument: 'vehicleStock.openNovaDocument',
  vehiclePurchaseContractCreate: 'vehiclePurchase.contract.create',
  vehiclePurchaseContractDownload: 'vehiclePurchase.contract.download',
  vehiclePurchaseContractUploadSigned: 'vehiclePurchase.contract.uploadSigned',
  vehiclePurchaseContractOpenSigned: 'vehiclePurchase.contract.openSigned',
  vehicleSaleBack: 'vehicleSale.back',
  vehicleSaleCancel: 'vehicleSale.cancel',
  vehicleSaleRecordHandover: 'vehicleSale.recordHandover',
  vehicleSaleCorrectWarranty: 'vehicleSale.correctWarranty',
  vehicleSaleAuditHistory: 'vehicleSale.auditHistory',
  vehicleSaleDownloadKaufvertrag: 'vehicleSale.downloadKaufvertrag',
  vehicleSaleFinalize: 'vehicleSale.finalize',
  vehicleSaleAddLine: 'vehicleSale.addLine',
  vehicleSaleEditLine: 'vehicleSale.editLine',
  vehicleSaleRemoveLine: 'vehicleSale.removeLine',
  vehicleSaleCreateInternalOrder: 'vehicleSale.createInternalOrder',
  vehicleSaleAddNova: 'vehicleSale.addNova',
  vehicleSaleConfirmNova: 'vehicleSale.confirmNova',
  vehicleSaleMarginWaiver: 'vehicleSale.marginWaiver',
  vehicleSaleTradeInArrival: 'vehicleSale.tradeInArrival',
  vehicleSaleTradeInPropose: 'vehicleSale.tradeInPropose',
  vehicleSaleTradeInSign: 'vehicleSale.tradeInSign',
  vehicleSaleTradeInUploadSignature: 'vehicleSale.tradeInUploadSignature',
  vehicleSaleTradeInTakeOut: 'vehicleSale.tradeInTakeOut',
  vehicleSaleTradeInStatement: 'vehicleSale.tradeInStatement',
  vehicleSaleFinancing: 'vehicleSale.financing',
  vehicleSaleFinancingOtherBank: 'vehicleSale.financingOtherBank',
  vehicleSaleFinancingCustomerPays: 'vehicleSale.financingCustomerPays',
  vehicleSaleFinancingBankPayment: 'vehicleSale.financingBankPayment',
  vehiclePhotoUpload: 'vehiclePhoto.upload',
  vehiclePhotoCamera: 'vehiclePhoto.camera',
  vehiclePhotoSetCover: 'vehiclePhoto.setCover',
  vehiclePhotoMoveEarlier: 'vehiclePhoto.moveEarlier',
  vehiclePhotoMoveLater: 'vehiclePhoto.moveLater',
  vehiclePhotoDelete: 'vehiclePhoto.delete',
  vehicleListingBack: 'vehicleListing.back',
  vehicleListingRefresh: 'vehicleListing.refresh',
  vehicleListingRetryLoad: 'vehicleListing.retryLoad',
  vehicleListingRetryCreate: 'vehicleListing.retryCreate',
  vehicleListingRetryValidation: 'vehicleListing.retryValidation',
  vehicleListingMovePhotoUp: 'vehicleListing.movePhotoUp',
  vehicleListingMovePhotoDown: 'vehicleListing.movePhotoDown',
  vehicleListingExcludePhoto: 'vehicleListing.excludePhoto',
  vehicleListingIncludePhoto: 'vehicleListing.includePhoto',
  vehicleListingEquipment: 'vehicleListing.equipment',
  vehicleListingExportAssertion: 'vehicleListing.exportAssertion',
  vehicleListingChannelActive: 'vehicleListing.channelActive',
  purchaseOrderCreate: 'purchaseOrder.create',
  purchaseOrderReceiveWithoutOrder: 'purchaseOrder.receiveWithoutOrder',
  purchaseOrderReceiveDelivery: 'purchaseOrder.receiveDelivery',
  purchaseOrderFilterOverdue: 'purchaseOrder.filterOverdue',
  purchaseOrderMarkAsSent: 'purchaseOrder.markAsSent',
  purchaseOrderSend: 'purchaseOrder.send',
  purchaseOrderResend: 'purchaseOrder.resend',
  purchaseOrderViewPdf: 'purchaseOrder.viewPdf',
  purchaseOrderCancel: 'purchaseOrder.cancel',
  purchaseOrderCreateBill: 'purchaseOrder.createBill',
  purchaseOrderReceive: 'purchaseOrder.receive',
  purchaseOrderReverseReceipt: 'purchaseOrder.reverseReceipt',
  purchaseOrderCorrectReceipt: 'purchaseOrder.correctReceipt',
  purchaseOrderQuickAdd: 'purchaseOrder.quickAdd',
  purchaseOrderEdit: 'purchaseOrder.edit',
  purchaseOrderDeleteItem: 'purchaseOrder.deleteItem',
  purchaseOrderReplacePart: 'purchaseOrder.replacePart',
  purchaseOrderUndoReplacement: 'purchaseOrder.undoReplacement',
  purchaseOrderDelete: 'purchaseOrder.delete',
  purchaseOrderOrderFileDownload: 'purchaseOrder.orderFileDownload',
  purchaseOrderOrderFileConfirm: 'purchaseOrder.orderFileConfirm',
  purchaseOrderOrderFileCopy: 'purchaseOrder.orderFileCopy',
  vendorOrderSetup: 'vendor.orderSetup',
  vendorOrderSettingAdd: 'vendor.orderSettingAdd',
  vendorOrderSettingEdit: 'vendor.orderSettingEdit',
  vendorOrderSettingRemove: 'vendor.orderSettingRemove',
  vendorOrderFormatAdd: 'vendor.orderFormatAdd',
  vendorOrderFormatEdit: 'vendor.orderFormatEdit',
  vendorOrderFormatRemove: 'vendor.orderFormatRemove',
  purchaseBillQuickCostFreight: 'purchaseBill.quickCostFreight',
  purchaseBillQuickCostPackaging: 'purchaseBill.quickCostPackaging',
  purchaseBillQuickCostDeposit: 'purchaseBill.quickCostDeposit',
  purchaseBillQuickCostDepositReturn: 'purchaseBill.quickCostDepositReturn',
  purchaseBillQuickCostDiscount: 'purchaseBill.quickCostDiscount',
  vendorCreate: 'vendor.create',
  vendorDelete: 'vendor.delete',
  vendorImportPriceList: 'vendor.importPriceList',
  vendorNewPurchaseOrder: 'vendor.newPurchaseOrder',
  vendorNewPurchaseBill: 'vendor.newPurchaseBill',
  vendorToggleActive: 'vendor.toggleActive',
  legacyDocumentDownloadPdf: 'legacyDocument.downloadPdf',
  legacyDocumentCreateCorrection: 'legacyDocument.createCorrection',
  dashboardAddWidget: 'dashboard.addWidget',
  dashboardToggleCards: 'dashboard.toggleCards',
  dashboardResetWidgets: 'dashboard.resetWidgets',
  plannerToday: 'planner.today',
  plannerPrevious: 'planner.previous',
  plannerNext: 'planner.next',
  workOrderCreate: 'workOrder.create',
  workOrderCompleteCheckIn: 'workOrder.completeCheckIn',
  workOrderRetryCheckInCreate: 'workOrder.retryCheckInCreate',
  workOrderConfirmCheckInOdometer: 'workOrder.confirmCheckInOdometer',
  workOrderRetryCheckInUploads: 'workOrder.retryCheckInUploads',
  workOrderPrintCheckInProtocol: 'workOrder.printCheckInProtocol',
  workOrderEmailCheckInProtocol: 'workOrder.emailCheckInProtocol',
  workOrderRemoveRejectedCheckInPhotos: 'workOrder.removeRejectedCheckInPhotos',
  workOrderRemoveCheckInPhoto: 'workOrder.removeCheckInPhoto',
  purchaseBillCreateDraft: 'purchaseBill.createDraft',
  purchaseBillCreateAndPost: 'purchaseBill.createAndPost',
  purchaseBillAddLine: 'purchaseBill.addLine',
  purchaseBillRemoveLine: 'purchaseBill.removeLine',
  purchaseBillApplyPaymentTerm: 'purchaseBill.applyPaymentTerm',
  salesOrderChangeCustomer: 'salesOrder.changeCustomer',
  salesOrderFinishCreate: 'salesOrder.finishCreate',
  salesOrderRemoveLine: 'salesOrder.removeLine',
  salesOrderRetrySave: 'salesOrder.retrySave',
  salesOrderDiscountAll: 'salesOrder.discountAllLines',
  salesOrderSaveOwnChanges: 'salesOrder.saveOwnChanges',
  agentProposalApprove: 'agentProposal.approve',
  agentProposalReject: 'agentProposal.reject',
  agentProposalResubmit: 'agentProposal.resubmit',
  agentProposalComplete: 'agentProposal.complete',
  dashboardAddCurrentList: 'dashboard.addCurrentList',
  dashboardWidgetRemove: 'dashboardWidget.remove',
  savedViewSaveCurrent: 'savedView.saveCurrent',
  legalEntityCopyAccountingMappings: 'legalEntity.copyAccountingMappings',
  supplierReturnCreate: 'supplierReturn.create',
  supplierReturnApprove: 'supplierReturn.approve',
  supplierReturnSend: 'supplierReturn.send',
  supplierReturnCredit: 'supplierReturn.credit',
  supplierReturnPdf: 'supplierReturn.viewPdf',
  supplierReturnOrderFile: 'supplierReturn.orderFile',
  supplierReturnCancel: 'supplierReturn.cancel',
  supplierReturnResolve: 'supplierReturn.resolve',
  supplierReturnCloseLine: 'supplierReturn.closeLine',
  vendorReturnRuleAdd: 'vendor.returnRuleAdd',
  vendorReturnRuleEdit: 'vendor.returnRuleEdit',
  vendorReturnRuleRemove: 'vendor.returnRuleRemove',
} as const

export const REGISTERED_ENTITY_ACTION_IDS: readonly string[] = Object.values(ENTITY_ACTION_IDS)

export function isValidEntityActionId(id: string): boolean {
  return ENTITY_ACTION_ID_PATTERN.test(id)
}

export function isRegisteredEntityActionId(id: string): boolean {
  return isValidEntityActionId(id) && REGISTERED_ENTITY_ACTION_IDS.includes(id)
}

export type EntityActionKind = 'run' | 'navigate' | 'dialog'

/** Optional free-text field of a confirm dialog; its trimmed value reaches `run` as `input.reason`. */
export type EntityActionConfirmReason = {
  label: string
  placeholder?: string
  maxLength: number
  /** The confirm button stays disabled until the field has text. */
  required?: boolean
}

export type EntityActionRunInput = { reason?: string }

export type EntityActionConfirmPrompt = {
  title: string
  description: string
  reason?: EntityActionConfirmReason
  /** Extra content under the description, e.g. a hint with links. */
  details?: ReactNode
  confirmLabel?: string
  cancelLabel?: string
}

export type EntityActionConfirm<TRecord> =
  | EntityActionConfirmPrompt
  | ((record: TRecord) => EntityActionConfirmPrompt | null)

type EntityActionConfirmationVariant<TRecord> =
  | {
      destructive?: false | undefined
      confirm?: EntityActionConfirm<TRecord>
    }
  | {
      destructive: true
      confirm: EntityActionConfirm<TRecord>
    }

export type EntityActionChild<TRecord, TRunContext> = {
  id: string
  label: string
  description?: string
  icon?: LucideIcon
  isAllowed?: (access: Access) => boolean
  isEnabled?: (record: TRecord) => boolean
  children?: EntityActionChildren<TRecord, TRunContext>
  run?: (record: TRecord, context: TRunContext, input?: EntityActionRunInput) => void | Promise<void>
} & EntityActionConfirmationVariant<TRecord>

export type EntityActionChildren<TRecord, TRunContext> =
  | EntityActionChild<TRecord, TRunContext>[]
  | ((record: TRecord, context: TRunContext) => EntityActionChild<TRecord, TRunContext>[])

export type EntityActionDefinition<TRecord, TRunContext> = {
  id: string
  label: string
  /** Palette label when it depends on the record. The page button should use the same text. */
  labelFor?: (record: TRecord) => string
  /** Cmd+K label when the page button is shorter than the search term users type (e.g. "Fahrzeug" vs "Fahrzeug anlegen"). */
  paletteLabel?: string
  /** Extra Cmd+K search terms (verbs, synonyms), space separated; they match but are not displayed. */
  searchKeywords?: string
  kind?: EntityActionKind
  icon?: LucideIcon
  /** Single-letter shortcut when a list row is focused (AUT-694). */
  shortcutKey?: string
  isAllowed: (access: Access) => boolean
  isEnabled: (record: TRecord) => boolean
  /** `disable` keeps a permitted action visible but not runnable (page button and Cmd+K). */
  whenUnavailable?: 'hide' | 'disable' | ((record: TRecord) => 'hide' | 'disable')
  /** Why a disabled action cannot run; the page shows it as visible text (not yet used by the shared button or Cmd+K). */
  unavailableReason?: (record: TRecord) => string | undefined
  children?: EntityActionChildren<TRecord, TRunContext>
  run: (record: TRecord, context: TRunContext, input?: EntityActionRunInput) => void | Promise<void>
} & EntityActionConfirmationVariant<TRecord>

export function resolveEntityActionChildren<TRecord, TRunContext>(
  children: EntityActionChildren<TRecord, TRunContext> | undefined,
  record: TRecord,
  runContext: TRunContext,
): EntityActionChild<TRecord, TRunContext>[] | undefined {
  if (!children) return undefined
  return typeof children === 'function' ? children(record, runContext) : children
}

/**
 * A child action as a standalone definition, for a page button that runs one child (one task, one claim).
 * It keeps the parent's permission and status gate, so the page and the palette gate it the same way.
 */
export function childActionDefinition<TRecord, TRunContext>(
  parent: Pick<
    EntityActionDefinition<TRecord, TRunContext>,
    'kind' | 'icon' | 'isAllowed' | 'isEnabled'
  >,
  child: EntityActionChild<TRecord, TRunContext>,
): EntityActionDefinition<TRecord, TRunContext> {
  return {
    id: child.id,
    label: child.label,
    kind: parent.kind,
    icon: child.icon ?? parent.icon,
    destructive: child.destructive,
    confirm: child.confirm,
    isAllowed: (access) =>
      parent.isAllowed(access) && (child.isAllowed?.(access) ?? true),
    isEnabled: (record) => parent.isEnabled(record) && (child.isEnabled?.(record) ?? true),
    run: child.run ?? (() => undefined),
  } as EntityActionDefinition<TRecord, TRunContext>
}

/**
 * The definition or (nested) child with this id, as a runnable definition. A `?action=<id>` link uses it
 * to run the same action, with the same gate, as the page button.
 */
export function findEntityActionById<TRecord, TRunContext>(
  definitions: EntityActionDefinition<TRecord, TRunContext>[],
  actionId: string,
  record: TRecord,
  runContext: TRunContext,
): EntityActionDefinition<TRecord, TRunContext> | null {
  for (const definition of definitions) {
    if (definition.id === actionId) return definition
    if (!actionId.startsWith(`${definition.id}.`)) continue
    const children = resolveEntityActionChildren(definition.children, record, runContext) ?? []
    for (const child of children) {
      const asDefinition = { ...childActionDefinition(definition, child), children: child.children }
      const found = findEntityActionById([asDefinition], actionId, record, runContext)
      if (found) return found
    }
  }
  return null
}

export function executeEntityAction<TRecord, TRunContext>(
  definition: Pick<
    EntityActionDefinition<TRecord, TRunContext>,
    'confirm' | 'destructive'
  > & {
    run?: (record: TRecord, context: TRunContext, input?: EntityActionRunInput) => void | Promise<void>
  },
  record: TRecord,
  runContext: TRunContext,
): void {
  const runner = definition.run
  if (!runner) return

  if (definition.confirm) {
    const prompt =
      typeof definition.confirm === 'function'
        ? definition.confirm(record)
        : definition.confirm
    if (prompt === null) {
      void runner(record, runContext)
      return
    }
    requestEntityActionConfirm({
      ...prompt,
      destructive: definition.destructive,
      onConfirm: (reason) => {
        void runner(record, runContext, reason ? { reason } : undefined)
      },
    })
    return
  }

  void runner(record, runContext)
}

export function filterEntityActions<TRecord extends object, TRunContext>(
  definitions: EntityActionDefinition<TRecord, TRunContext>[],
  access: Access,
  record: TRecord,
): EntityActionDefinition<TRecord, TRunContext>[] {
  return definitions.filter(
    (definition) => definition.isAllowed(access) && definition.isEnabled(record),
  )
}

export function toDataTableContextActions<TRecord extends object, TRunContext>(
  definitions: EntityActionDefinition<TRecord, TRunContext>[],
  access: Access,
  record: TRecord,
  runContext: TRunContext,
): DataTableRowContextAction<TRecord>[] {
  return filterEntityActions(definitions, access, record)
    .filter((definition) => !definition.children)
    .map((definition) => ({
      id: definition.id,
      label: definition.labelFor?.(record) ?? definition.label,
      destructive: definition.destructive,
      onClick: () => {
        executeEntityAction(definition, record, runContext)
      },
    }))
}
