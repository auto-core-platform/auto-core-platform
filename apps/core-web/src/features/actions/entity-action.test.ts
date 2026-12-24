import { createTyreDisposalActions } from "./tyre-disposal-actions";
import { createVehiclePhotoActions } from "./vehicle-photo-actions";
import { createAttendanceConfirmReviewAction } from "./hr-attendance-review-actions";
import { createAttendanceAddBreakAction } from "./hr-attendance-break-actions";
import { createTaskLaborCorrectAction } from "./task-labor-correct-actions";
import {
  createCreditNoteReversalPdfAction,
  createCreditNoteReverseAction,
} from "./credit-note-reversal-actions";
import { createPlatformTenantMemberActions } from "./platform-tenant-member-actions";
import { createVehicleSaleReverseAction } from "./vehicle-sale-reversal-actions";
import { createVehiclePurchaseReverseAction } from "./vehicle-purchase-reversal-actions";
import {
  createVehiclePurchaseConfirmTaxAction,
  createVehicleSaleMarginWaiverAction,
} from "./vehicle-tax-actions";
import { createMechanicFindingAdoptAction } from "./mechanic-finding-actions";
import { createToteSlipPrintAction } from "@/features/workshop/tote-slip";
import {
  createInvoiceBacklogCreateAction,
  createInvoiceBacklogRetryAction,
} from "./invoice-backlog-actions";
import { createPurchaseBillQuickCostActions } from "./purchase-bill-actions";
import { createTaskCostBearerAction } from "./task-cost-bearer-actions";
import {
  createPartsShortageOrderAction,
  createPartsShortageReserveAction,
  createPartsShortageTransferAction,
} from "./parts-shortage-actions";
import {
  createWorkshopPartRequestAssignAction,
  createWorkshopPartRequestCancelAction,
  createWorkshopPartLineIssueAction,
  createWorkshopPartLineReturnStagedAction,
  createWorkshopPartLineTakeFromStockAction,
  createWorkshopPartLineUndoIssueAction,
} from "./workshop-part-request-actions";
import { createWorkshopPickBoxReturnedAction } from "./workshop-pick-box-actions";
import {
  createAgentProposalBatchActions,
  createAgentProposalSwitchSiteAction,
} from "./agent-proposal-actions";
import { createTriageSeenAction } from "./agent-supervision-actions";
import {
  createLegacyOpenItemsCloseAction,
  createLegacyOpenItemsExportAction,
} from "./legacy-open-item-actions";
import {
  createAccountingAllocationBackfillAction,
  createAccountingExportCloseMonthAction,
  createAccountingExportCreateAction,
  createAccountingExportReadinessEmptyActions,
  createSetCreditorAccountAction,
} from "./accounting-export-readiness-actions";
import { createReceivablesExportAction } from "./receivables-actions";
import { createPaymentJournalExportAction } from "./payment-journal-actions";
import { createRevenueExportAction } from "./revenue-actions";
import {
  createDashboardAddWidgetAction,
  createDashboardResetWidgetsAction,
  createDashboardToggleCardsAction,
} from "./dashboard-actions";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
} from "@testing-library/react";
import type { TFunction } from "i18next";
import { createElement, type ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { can } from "@/access/access";
import { accessForRole } from "@/access/test-access";
import deCommon from "../../../../../locales/de/common.json";
import { EntityActionConfirmHost } from "./action-confirm-host";
import {
  createCustomerBillToAction,
  createOrderBillToAction,
} from "./bill-to-actions";
import { createPurchaseInvoiceCancelActions } from "./purchase-invoice-cancel-actions";
import { createPurchaseInvoiceDeleteDraftAction } from "./purchase-invoice-delete-actions";
import { createPurchaseInvoicePostActions } from "./purchase-invoice-post-actions";
import { createPurchaseInvoicePaymentActions } from "./purchase-invoice-payment-actions";
import {
  createCustomerPageActions,
  createPickerlExportAction,
  createVehiclePageActions,
  createVehicleInspectionActions,
  createVehiclePartyEndAction,
  useLiftCustomerLegacyRestrictionAction,
} from "./customer-vehicle-page-actions";
import { createCustomerNoteActions } from "./customer-note-actions";
import { createLegacyDocumentActions } from "@/features/legacy-history/legacy-document-actions";
import { createAuditHistoryAction } from "./audit-history-action";
import { createCustomerRowActions } from "./customer-row-actions";
import {
  createSalesOrderLineReleasePicksAction,
  createSalesOrderRowActions,
} from "./sales-order-row-actions";
import {
  createEstimateListActions,
  createEstimateRowActions,
} from "./estimate-row-actions";
import {
  ENTITY_ACTION_IDS,
  executeEntityAction,
  filterEntityActions,
  findEntityActionById,
  isRegisteredEntityActionId,
  isValidEntityActionId,
  REGISTERED_ENTITY_ACTION_IDS,
  resolveEntityActionChildren,
  toDataTableContextActions,
  type EntityActionDefinition,
} from "./entity-action";
import { createInventoryBulkActions } from "./inventory-bulk-actions";
import { createInventoryLedgerActions } from "./inventory-ledger-actions";
import { createImportJobRowActions } from "./import-job-row-actions";
import { createWorkshopHolidayRowActions } from "./workshop-holiday-row-actions";
import {
  createOpenCampaignsBulkActions,
  createOpenCampaignsPagerActions,
  createOpenCampaignsResetAction,
  createOpenCampaignsPlanningActions,
  createVehicleNoticeActions,
} from "./vehicle-notice-actions";
import {
  createGewaehrleistungFollowUpAction,
  createVehiclePickerlContactAction,
  createVehiclePickerlHideAction,
  createVehiclePickerlUnhideAction,
  createVehicleRowActions,
} from "./vehicle-row-actions";
import { createWorkshopOrderRowActions } from "./work-order-row-actions";
import { createWorkshopOrderUndoNotesAction } from "./work-order-undo-notes-action";
import {
  createTyreOutboundAssignAction,
  createTyreOutboundRemoveAction,
  createTyreSendReminderAction,
  createTyreSetBillFeeAction,
  createTyreSetDetailActions,
  createTyreSetTyreMeasurementAction,
  createTyreStorageListActions,
  createTyreSwapAction,
} from "./tyre-set-row-actions";
import {
  createInventoryCountAddLineAction,
  createInventoryCountCreateAction,
  createInventoryCountDetailActions,
  createInventoryCountDiscardUnsavedAction,
  createInventoryCountFinishAction,
  createInventoryCountLineRecountAction,
  createInventoryCountRecountSelectionActions,
} from "./inventory-count-actions";
import {
  createStockTransferClarificationActions,
  createStockTransferCreateAction,
  createStockTransferDetailActions,
  createStockTransferDocumentActions,
  createStockTransferSwitchSiteAction,
} from "./stock-transfer-actions";
import {
  createTyrePrepareActions,
  createTyreReceiptActions,
  createWorkshopCommandActions,
  createWorkshopScanLabelAction,
} from "./workshop-command-actions";
import {
  createInvoiceListActions,
  invoiceDetailActions,
  invoiceDiscardDraftAction,
  invoiceFinalizeAction,
  invoiceOpenWorkshopOrderAction,
} from "./invoice-actions";
import { createWorkOrderSwitchSiteAction } from "./work-order-switch-site-action";
import { createInvoiceSettlementActions } from "./invoice-settlement-actions";
import {
  createCreditNoteDraftActions,
  createCreditNoteListActions,
  createCreditNotePrintAction,
} from "./credit-note-row-actions";
import { createCreditNoteRequestActions } from "./credit-note-request-actions";
import { createSavedViewActions } from "./saved-view-actions";
import { createBankReconciliationActions } from "./bank-reconciliation-actions";
import { createWorkOrderDetailActions } from "./work-order-detail-actions";
import { createWorkOrderEstimateActions } from "./work-order-estimate-actions";
import { createWorkOrderRescheduleNoticeActions } from "./work-order-reschedule-notice-actions";
import { createWorkOrderHandoverActions } from "./work-order-handover-actions";
import { createWorkOrderReadyEmailActions } from "./work-order-ready-email-actions";
import { createWorkOrderMeasurementActions } from "./work-order-measurement-actions";
import { createWarrantyClaimActions } from "./warranty-claim-actions";
import { createBookingRequestActions } from "./booking-request-actions";
import { createWorkOrderLoanerBookAction } from "./work-order-loaner-actions";
import {
  createLoanerBookingActions,
  createLoanerBookingPrintAction,
  createLoanerFleetActions,
} from "./loaner-actions";
import { createLoanerFeeActions } from "./loaner-fee-actions";
import { createLoanerHistoryActions } from "./loaner-history-actions";
import {
  createHrEmployeeActions,
  createHrEmployeeDeactivateAction,
  createHrEmployeeLeaveActions,
  createHrLeaveCancelAction,
  createHrLeaveEditAction,
  createHrLeavePageActions,
  createHrMonthExportActions,
} from "./hr-actions";
import {
  createAttendanceRequestAction,
  createAttendanceRequestDecisionActions,
} from "./hr-attendance-request-actions";
import {
  createHrLeaveApproveAction,
  createHrLeaveNoticeDismissAction,
  createHrLeaveRejectAction,
} from "./hr-leave-decision-actions";
import {
  createPurchaseOrderDetailActions,
  createPurchaseOrderListActions,
  createVendorDetailActions,
  createVendorListActions,
} from "./purchasing-vendor-actions";
import {
  createVehiclePurchaseActions,
  createVehicleSaleActions,
  createVehicleStockDeleteDraftAction,
  createVehicleCostActions,
  createVehicleStockDetailActions,
  createVehicleStockReservationActions,
  createVehicleStockListActions,
} from "./vehicle-stock-actions";
import {
  createEmailCheckInProtocolAction,
  createPrintCheckInProtocolAction,
  createAddCurrentListToDashboardAction,
  createAgentProposalDecisionActions,
  createCompleteCheckInAction,
  createRetryCheckInCreateAction,
  createConfirmCheckInOdometerAction,
  createRetryCheckInUploadsAction,
  createRemoveRejectedCheckInPhotosAction,
  createCheckInPhotoRemoveAction,
  createDashboardWidgetRemoveAction,
  createPurchaseBillFormActions,
  createPurchaseBillRemoveLineAction,
  createSalesOrderFinishAction,
  createSalesOrderSaveOwnChangesAction,
  createSalesOrderRemoveLineAction,
  createSalesOrderRetrySaveAction,
  createSaveCurrentViewAction,
  createWorkOrderCreateAction,
} from "./page-control-actions";
import { createPlannerNavActions } from "./planner-nav-actions";
import { listVehicleListingActions } from "./vehicle-listing-actions";
import { createWorkshopKpiExportActions } from "./workshop-kpi-actions";
import { createEstimateSignatureActions } from "./estimate-signature-actions";
import { createCustomerPrivacyActions } from "./customer-privacy-actions";
import { createCustomerGdprActions } from "./customer-gdpr-actions";
import {
  createAutosignPrivacyPageActions,
  createAutosignPrivacyVersionActions,
} from "./autosign-privacy-actions";
import {
  createAutosignConnectionActions,
  createAutosignFailedRequestActions,
  createAutosignPageActions,
} from "./autosign-connection-actions";
import { createFinancePeriodUnlockAction } from "./finance-period-unlock-actions";
import { listVehicleStockReportsActions } from "./vehicle-stock-reports-actions";

type RecordItem = { id: string; status: string };
type Context = { navigate: (path: string) => void };

const definitions: EntityActionDefinition<RecordItem, Context>[] = [
  {
    id: "item.open",
    kind: "navigate",
    label: "Open",
    isAllowed: (access) => can(access, "workshop.order.create"),
    isEnabled: () => true,
    run: (record, { navigate }) => navigate(`/items/${record.id}`),
  },
  {
    id: "item.archive",
    kind: "run",
    label: "Archive",
    isAllowed: () => true,
    isEnabled: (record) => record.status === "OPEN",
    run: vi.fn(),
  },
];

const passthroughT = (key: string) => key;

describe("entity action registry helpers", () => {
  afterEach(cleanup);

  it("filters actions by permission and enabled state", () => {
    const allowed = filterEntityActions(definitions, accessForRole("ADMIN"), {
      id: "1",
      status: "OPEN",
    });
    expect(allowed.map((action) => action.id)).toEqual([
      "item.open",
      "item.archive",
    ]);

    const mechanic = filterEntityActions(definitions, accessForRole("TECH"), {
      id: "1",
      status: "OPEN",
    });
    expect(mechanic.map((action) => action.id)).toEqual(["item.archive"]);

    const closed = filterEntityActions(definitions, accessForRole("ADMIN"), {
      id: "1",
      status: "DONE",
    });
    expect(closed.map((action) => action.id)).toEqual(["item.open"]);
  });

  it("maps registry actions to DataTable context menu actions and runs handlers", () => {
    const navigate = vi.fn();
    const record = { id: "order-1", status: "OPEN" };
    const menuActions = toDataTableContextActions(
      definitions,
      accessForRole("ADMIN"),
      record,
      { navigate },
    );

    expect(menuActions.map((action) => action.label)).toEqual([
      "Open",
      "Archive",
    ]);
    menuActions[0].onClick(record);
    expect(navigate).toHaveBeenCalledWith("/items/order-1");
  });

  it("validates <entity>.<action> ids (including multi-segment child ids) and enforces confirm on every destructive registry action", () => {
    expect(isValidEntityActionId(ENTITY_ACTION_IDS.customerDelete)).toBe(true);
    expect(isValidEntityActionId("workOrder.taskState.t1.done")).toBe(true);
    expect(isValidEntityActionId("delete")).toBe(false);
    expect(isValidEntityActionId("Customer.delete")).toBe(false);
    expect(isValidEntityActionId("customer.")).toBe(false);
    expect(isValidEntityActionId("customer..delete")).toBe(false);
    expect(isValidEntityActionId(".delete")).toBe(false);
    expect(
      isRegisteredEntityActionId(ENTITY_ACTION_IDS.workOrderJobCardPdf),
    ).toBe(true);
    expect(isRegisteredEntityActionId("unknown.action")).toBe(false);

    const note = { id: "note1", pinned: false } as Parameters<
      ReturnType<typeof createCustomerNoteActions>["pin"]
    >[0];
    const notes = createCustomerNoteActions(
      passthroughT as TFunction<"customers">,
      "customer1",
    );
    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const { result: liftRestriction } = renderHook(
      () => useLiftCustomerLegacyRestrictionAction(),
      {
        wrapper: ({ children }: { children: ReactNode }) =>
          createElement(QueryClientProvider, { client: queryClient }, children),
      },
    );
    const allRegistered = [
      notes.create,
      notes.edit(note),
      notes.pin(note),
      notes.remove,
      liftRestriction.current,
      createCustomerBillToAction(passthroughT as TFunction<"customers">),
      createOrderBillToAction(passthroughT as TFunction<"workshop">),
      ...Object.values(
        createCustomerPageActions(passthroughT as TFunction<"customers">),
      ),
      ...Object.values(
        createVehiclePageActions(passthroughT as TFunction<"vehicles">),
      ),
      ...Object.values(
        createVehicleInspectionActions(passthroughT as TFunction<"vehicles">),
      ),
      createVehiclePartyEndAction(passthroughT as TFunction<"vehicles">),
      ...Object.values(
        createVehicleNoticeActions(passthroughT as TFunction<"vehicles">),
      ),
      ...Object.values(
        createOpenCampaignsPagerActions(passthroughT as TFunction<"vehicles">),
      ),
      createOpenCampaignsResetAction(passthroughT as TFunction<"vehicles">),
      ...Object.values(
        createOpenCampaignsBulkActions(passthroughT as TFunction<"vehicles">),
      ),
      ...Object.values(
        createOpenCampaignsPlanningActions(
          passthroughT as TFunction<"vehicles">,
        ),
      ),
      createPickerlExportAction(passthroughT as TFunction<"vehicles">),
      ...createCustomerRowActions(passthroughT as TFunction<"customers">),
      ...createWorkshopOrderRowActions(passthroughT as TFunction<"workshop">),
      createWorkshopOrderUndoNotesAction(passthroughT as TFunction<"workshop">),
      ...createWorkOrderDetailActions(passthroughT as TFunction<"workshop">),
      ...createWorkOrderMeasurementActions(
        passthroughT as TFunction<"workshop">,
      ),
      ...createWorkOrderEstimateActions(passthroughT as TFunction<"workshop">),
      ...createWorkOrderReadyEmailActions(
        passthroughT as TFunction<"workshop">,
      ),
      ...createWorkOrderHandoverActions(passthroughT as TFunction<"workshop">),
      ...createWorkOrderRescheduleNoticeActions(
        passthroughT as TFunction<"workshop">,
      ),
      ...createWarrantyClaimActions(passthroughT as TFunction<"workshop">),
      ...createBookingRequestActions(passthroughT as TFunction<"workshop">),
      ...createLoanerFleetActions(passthroughT as TFunction<"workshop">),
      ...createLoanerBookingActions(passthroughT as TFunction<"workshop">),
      createLoanerBookingPrintAction(passthroughT as TFunction<"workshop">),
      ...createLoanerHistoryActions(passthroughT as TFunction<"workshop">),
      createToteSlipPrintAction("Print"),
      createWorkOrderLoanerBookAction(passthroughT as TFunction<"workshop">),
      createWorkOrderSwitchSiteAction(
        passthroughT as TFunction<"workshop">,
        "Wien",
      ),
      ...createVehicleRowActions(passthroughT as TFunction<"vehicles">),
      ...(["customer", "vehicle", "invoice", "workshop_order"] as const).map(
        (record) => createAuditHistoryAction(record, "History"),
      ),
      createVehiclePickerlContactAction(passthroughT as TFunction<"vehicles">),
      createGewaehrleistungFollowUpAction(
        passthroughT as TFunction<"vehicles">,
      ),
      createVehiclePickerlHideAction(passthroughT as TFunction<"vehicles">),
      createVehiclePickerlUnhideAction(passthroughT as TFunction<"vehicles">),
      ...createEstimateRowActions(passthroughT as TFunction<"workshop">),
      ...Object.values(
        createEstimateListActions(passthroughT as TFunction<"workshop">),
      ),
      createTyreSetTyreMeasurementAction(passthroughT as TFunction<"workshop">),
      ...createTyreSetDetailActions(passthroughT as TFunction<"inventory">),
      ...Object.values(
        createTyreDisposalActions(
          passthroughT as TFunction<"inventory">,
          false,
        ),
      ),
      ...createTyreStorageListActions(passthroughT as TFunction<"inventory">),
      createTyreSendReminderAction(passthroughT as TFunction<"inventory">),
      createTyreSetBillFeeAction(
        passthroughT as TFunction<"inventory">,
        "2026-W",
      ),
      createTyreSwapAction(passthroughT as TFunction<"inventory">),
      createTyreOutboundAssignAction("Assign"),
      createTyreOutboundRemoveAction("Remove"),
      createInventoryCountCreateAction(passthroughT as TFunction<"inventory">),
      ...createInventoryCountDetailActions(
        passthroughT as TFunction<"inventory">,
      ),
      createInventoryCountLineRecountAction(
        passthroughT as TFunction<"inventory">,
      ),
      ...Object.values(
        createInventoryCountRecountSelectionActions(
          passthroughT as TFunction<"inventory">,
        ),
      ),
      createInventoryCountAddLineAction(passthroughT as TFunction<"inventory">),
      createInventoryCountFinishAction(passthroughT as TFunction<"inventory">),
      createInventoryCountDiscardUnsavedAction(
        passthroughT as TFunction<"inventory">,
      ),
      createStockTransferCreateAction(passthroughT as TFunction<"inventory">),
      createStockTransferSwitchSiteAction(
        passthroughT as TFunction<"inventory">,
        null,
      ),
      ...createStockTransferDetailActions(
        passthroughT as TFunction<["inventory", "common"]>,
      ),
      ...createStockTransferDocumentActions(
        passthroughT as TFunction<["inventory", "common"]>,
      ),
      ...createStockTransferClarificationActions(
        passthroughT as TFunction<["inventory", "common"]>,
      ),
      ...createImportJobRowActions(passthroughT as TFunction<"settings">),
      ...createWorkshopHolidayRowActions(passthroughT as TFunction<"settings">),
      ...createWorkshopCommandActions(passthroughT as TFunction<"workshop">),
      ...createPlannerNavActions(passthroughT as TFunction<"workshop">),
      createWorkOrderCreateAction(passthroughT as TFunction<"workshop">),
      createCompleteCheckInAction(passthroughT as TFunction<"workshop">),
      createRetryCheckInCreateAction(passthroughT as TFunction<"workshop">),
      createRetryCheckInUploadsAction(passthroughT as TFunction<"workshop">),
      createRemoveRejectedCheckInPhotosAction(
        passthroughT as TFunction<"workshop">,
      ),
      createConfirmCheckInOdometerAction(passthroughT as TFunction<"workshop">),
      ...Object.values(
        createPurchaseBillFormActions(passthroughT as TFunction<"finance">),
      ),
      createPurchaseBillRemoveLineAction(passthroughT as TFunction<"finance">),
      createSalesOrderFinishAction(passthroughT as TFunction<"sales">),
      createSalesOrderSaveOwnChangesAction(passthroughT as TFunction<"sales">),
      createSalesOrderRemoveLineAction(passthroughT as TFunction<"sales">),
      createSalesOrderRetrySaveAction(passthroughT as TFunction<"sales">),
      ...Object.values(
        createAgentProposalDecisionActions(passthroughT as TFunction<"agent">),
      ),
      createAddCurrentListToDashboardAction(
        passthroughT as TFunction<"common">,
      ),
      createDashboardWidgetRemoveAction(passthroughT as TFunction<"common">),
      createCheckInPhotoRemoveAction(passthroughT as TFunction<"workshop">),
      createSaveCurrentViewAction(passthroughT as TFunction<"common">),
      createWorkshopScanLabelAction(passthroughT as TFunction<"inventory">),
      createCreditNotePrintAction(passthroughT as TFunction<"finance">),
      ...Object.values(
        createCreditNoteDraftActions(passthroughT as TFunction<"finance">),
      ),
      ...Object.values(
        createCreditNoteListActions(passthroughT as TFunction<"finance">),
      ),
      ...Object.values(
        createCreditNoteRequestActions(passthroughT as TFunction<"finance">),
      ),
      ...Object.values(
        invoiceDetailActions(passthroughT as TFunction<"sales">),
      ),
      ...Object.values(
        createInvoiceListActions(passthroughT as TFunction<"sales">),
      ),
      invoiceFinalizeAction(passthroughT as TFunction<"sales">),
      invoiceDiscardDraftAction(passthroughT as TFunction<"sales">),
      createInvoiceBacklogCreateAction(
        passthroughT as TFunction<"sales">,
        "sales",
      ),
      createInvoiceBacklogCreateAction(
        passthroughT as TFunction<"sales">,
        "workshop",
      ),
      createInvoiceBacklogRetryAction(passthroughT as TFunction<"sales">),
      invoiceOpenWorkshopOrderAction(passthroughT as TFunction<"sales">),
      ...Object.values(
        createInvoiceSettlementActions(passthroughT as TFunction<"finance">),
      ),
      ...createSavedViewActions(passthroughT as TFunction<"common">),
      ...createInventoryBulkActions(passthroughT as TFunction<"inventory">),
      ...createInventoryLedgerActions(passthroughT as TFunction<"inventory">),
      ...createSalesOrderRowActions(passthroughT as TFunction<"sales">),
      createSalesOrderLineReleasePicksAction(
        passthroughT as TFunction<"sales">,
      ),
      ...createBankReconciliationActions(passthroughT as TFunction<"finance">),
      ...Object.values(
        createHrEmployeeActions(passthroughT as TFunction<"hr">),
      ),
      ...Object.values(
        createHrLeavePageActions(passthroughT as TFunction<"hr">),
      ),
      ...Object.values(
        createHrMonthExportActions(passthroughT as TFunction<"hr">),
      ),
      createHrLeaveEditAction(passthroughT as TFunction<"hr">),
      createHrLeaveCancelAction(passthroughT as TFunction<"hr">),
      createAttendanceRequestAction(passthroughT as TFunction<"hr">),
      // Decision actions carry the request id as a child segment; without one they have the registry ids.
      ...Object.values(
        createAttendanceRequestDecisionActions(
          passthroughT as TFunction<"hr">,
          { id: "", summary: "" },
        ),
      ),
      createHrLeaveApproveAction(passthroughT as TFunction<"hr">),
      createHrLeaveRejectAction(passthroughT as TFunction<"hr">),
      createHrLeaveNoticeDismissAction(passthroughT as TFunction<"hr">),
      createHrEmployeeDeactivateAction(passthroughT as TFunction<"hr">),
      ...Object.values(
        createVehiclePhotoActions(passthroughT as TFunction<"vehicleStock">),
      ),
      ...Object.values(
        createHrEmployeeLeaveActions(passthroughT as TFunction<"hr">),
      ),
      ...Object.values(
        createVehicleStockListActions(
          passthroughT as TFunction<"vehicleStock">,
        ),
      ),
      createVehicleStockDeleteDraftAction(
        passthroughT as TFunction<"vehicleStock">,
      ),
      ...Object.values(
        createVehicleStockDetailActions(
          passthroughT as TFunction<"vehicleStock">,
        ),
      ),
      ...Object.values(
        createVehicleStockReservationActions(
          passthroughT as TFunction<"vehicleStock">,
        ),
      ),
      ...Object.values(
        createVehicleCostActions(passthroughT as TFunction<"vehicleStock">),
      ),
      ...Object.values(
        createVehiclePurchaseActions(passthroughT as TFunction<"vehicleStock">),
      ),
      ...Object.values(
        createVehicleSaleActions(passthroughT as TFunction<"vehicleStock">),
      ),
      ...listVehicleListingActions(passthroughT as TFunction<"vehicleStock">),
      ...listVehicleStockReportsActions(
        passthroughT as TFunction<"vehicleStock">,
      ),
      createPurchaseOrderListActions(passthroughT as TFunction<"finance">)
        .create,
      createPurchaseOrderListActions(passthroughT as TFunction<"finance">)
        .remove,
      createPurchaseOrderListActions(passthroughT as TFunction<"finance">)
        .filterOverdue,
      createPurchaseOrderDetailActions(passthroughT as TFunction<"finance">)
        .markAsSent,
      createPurchaseOrderDetailActions(passthroughT as TFunction<"finance">)
        .send,
      createPurchaseOrderDetailActions(passthroughT as TFunction<"finance">)
        .viewPdf,
      createPurchaseOrderDetailActions(passthroughT as TFunction<"finance">)
        .cancel,
      createPurchaseOrderDetailActions(passthroughT as TFunction<"finance">)
        .createBill,
      createPurchaseOrderDetailActions(passthroughT as TFunction<"finance">)
        .receive,
      createPurchaseOrderDetailActions(passthroughT as TFunction<"finance">)
        .reverseReceipt,
      createPurchaseOrderDetailActions(passthroughT as TFunction<"finance">)
        .correctReceipt,
      createPurchaseOrderDetailActions(passthroughT as TFunction<"finance">)
        .quickAdd,
      createPurchaseOrderDetailActions(passthroughT as TFunction<"finance">)
        .edit,
      createPurchaseOrderDetailActions(passthroughT as TFunction<"finance">)
        .deleteItem,
      ...Object.values(
        createPurchaseInvoicePaymentActions(
          passthroughT as TFunction<"finance">,
        ),
      ),
      ...Object.values(
        createPurchaseInvoiceCancelActions(
          passthroughT as TFunction<"finance">,
        ),
      ),
      createPurchaseInvoiceDeleteDraftAction(
        passthroughT as TFunction<"finance">,
      ),
      ...Object.values(
        createPurchaseInvoicePostActions(passthroughT as TFunction<"finance">),
      ),
      ...createPurchaseBillQuickCostActions(
        passthroughT as TFunction<"finance">,
      ),
      ...Object.values(
        createVendorListActions(passthroughT as TFunction<"finance">),
      ),
      ...Object.values(
        createVendorDetailActions(passthroughT as TFunction<"finance">),
      ),
      ...Object.values(
        createLegacyDocumentActions(passthroughT as TFunction<"common">),
      ),
      createLegacyOpenItemsExportAction(passthroughT as TFunction<"finance">),
      createLegacyOpenItemsCloseAction(passthroughT as TFunction<"finance">),
      createReceivablesExportAction(passthroughT as TFunction<"finance">),
      createRevenueExportAction(passthroughT as TFunction<"finance">),
      createPaymentJournalExportAction(passthroughT as TFunction<"finance">),
      ...Object.values(
        createWorkshopKpiExportActions(passthroughT as TFunction<"reports">),
      ),
      createFinancePeriodUnlockAction(passthroughT as TFunction<"settings">),
      ...createAutosignPageActions(passthroughT as TFunction<"settings">),
      ...createAutosignConnectionActions(passthroughT as TFunction<"settings">),
      ...createAutosignPrivacyPageActions(
        passthroughT as TFunction<"settings">,
      ),
      ...createAutosignPrivacyVersionActions(
        passthroughT as TFunction<"settings">,
      ),
      ...createAutosignFailedRequestActions(
        passthroughT as TFunction<"settings">,
      ),
      ...createEstimateSignatureActions(
        passthroughT as TFunction<"workshop">,
        (orderId) => `/workshop/${orderId}`,
      ),
      ...createCustomerPrivacyActions(passthroughT as TFunction<"customers">),
      ...createCustomerGdprActions(passthroughT as TFunction<"customers">),
      ...Object.values(
        createAccountingExportReadinessEmptyActions(
          passthroughT as TFunction<"finance">,
        ),
      ),
      createAccountingAllocationBackfillAction(
        passthroughT as TFunction<"finance">,
      ),
      createAccountingExportCreateAction(passthroughT as TFunction<"finance">),
      createSetCreditorAccountAction(passthroughT as TFunction<"finance">),
      createAccountingExportCloseMonthAction(
        passthroughT as TFunction<"finance">,
      ),
      createDashboardAddWidgetAction(passthroughT as TFunction<"workshop">),
      createDashboardToggleCardsAction(
        passthroughT as TFunction<"workshop">,
        true,
      ),
      createDashboardResetWidgetsAction(passthroughT as TFunction<"workshop">),
      ...createAgentProposalBatchActions(passthroughT as TFunction<"agent">),
      createAgentProposalSwitchSiteAction(
        passthroughT as TFunction<"agent">,
        null,
      ),
      createTriageSeenAction(passthroughT as TFunction<"agent">),
      createMechanicFindingAdoptAction("Adopt"),
      ...createTyrePrepareActions(passthroughT as TFunction<"inventory">),
      ...createTyreReceiptActions(passthroughT as TFunction<"inventory">),
      createTaskCostBearerAction([], false, {
        action: "Cost bearer",
        bearers: { CUSTOMER: "c", WARRANTY: "w", GOODWILL: "g", INTERNAL: "i" },
      }),
      createTaskLaborCorrectAction([], {
        action: "Correct task time",
        entry: () => "",
      }),
      createWorkshopPartRequestAssignAction({ label: "Assign", entries: [] }),
      createWorkshopPartRequestCancelAction({ label: "Cancel", entries: [] }),
      createWorkshopPartLineIssueAction({ label: "Issue", entries: [] }),
      createWorkshopPartLineTakeFromStockAction({
        label: "Take from stock",
        entries: [],
      }),
      createWorkshopPartLineReturnStagedAction({
        label: "Return to stock",
        entries: [],
      }),
      createWorkshopPartLineUndoIssueAction({
        label: "Undo issue",
        entries: [],
      }),
      createWorkshopPickBoxReturnedAction({ label: "Put back", entries: [] }),
      createPartsShortageOrderAction({ label: "Order", entries: [] }),
      createPartsShortageReserveAction({ label: "Reserve", entries: [] }),
      createPartsShortageTransferAction({ label: "Transfer", entries: [] }),
      createVehicleSaleReverseAction(
        passthroughT as TFunction<"finance">,
        true,
      ),
      ...createLoanerFeeActions(passthroughT as TFunction<"workshop">),
      createCreditNoteReverseAction(passthroughT as TFunction<"finance">, {
        eligible: true,
        warnings: [],
      }),
      createCreditNoteReversalPdfAction(
        passthroughT as TFunction<"finance">,
        true,
      ),
      createPrintCheckInProtocolAction(passthroughT as TFunction<"workshop">),
      createEmailCheckInProtocolAction(passthroughT as TFunction<"workshop">),
      createVehiclePurchaseReverseAction(
        passthroughT as TFunction<"vehicleStock">,
        true,
      ),
      createVehiclePurchaseConfirmTaxAction(
        passthroughT as TFunction<"vehicleStock">,
      ),
      createVehicleSaleMarginWaiverAction(
        passthroughT as TFunction<"vehicleStock">,
      ),
      createAttendanceConfirmReviewAction(passthroughT as TFunction<"hr">),
      createAttendanceAddBreakAction(passthroughT as TFunction<"hr">),
      ...Object.values(
        createPlatformTenantMemberActions(
          passthroughT as TFunction<"platform">,
        ),
      ),
    ];

    expect(allRegistered.map((action) => action.id).sort()).toEqual(
      [...REGISTERED_ENTITY_ACTION_IDS].sort(),
    );
    for (const action of allRegistered) {
      expect(isRegisteredEntityActionId(action.id)).toBe(true);
      if ("destructive" in action && action.destructive) {
        expect(action.confirm).toBeDefined();
      }
    }
  });

  // Catches a `?action=<child id>` link that runs a child without the parent's permission or status gate.
  it("finds a nested child by id and keeps the parent gate on it", () => {
    const run = vi.fn();
    const parent: EntityActionDefinition<RecordItem, Context> = {
      id: "item.state",
      kind: "run",
      label: "State",
      isAllowed: (access) => can(access, "stock.item.update"),
      isEnabled: (record) => record.status === "OPEN",
      children: (record) => [
        {
          id: `item.state.${record.id}`,
          label: "Row",
          children: [
            { id: `item.state.${record.id}.done`, label: "Done", run },
          ],
        },
      ],
      run: vi.fn(),
    };
    const context = { navigate: vi.fn() };
    const open = { id: "r1", status: "OPEN" };

    const leaf = findEntityActionById(
      [parent],
      "item.state.r1.done",
      open,
      context,
    );
    expect(leaf?.id).toBe("item.state.r1.done");
    expect(leaf?.isAllowed(accessForRole("ADMIN"))).toBe(true);
    expect(leaf?.isAllowed(accessForRole("SALES"))).toBe(false);
    expect(leaf?.isEnabled({ id: "r1", status: "DONE" })).toBe(false);
    leaf?.run(open, context);
    expect(run).toHaveBeenCalledWith(open, context);

    expect(findEntityActionById([parent], "item.state", open, context)).toBe(
      parent,
    );
    expect(
      findEntityActionById([parent], "item.state.r2.done", open, context),
    ).toBeNull();
    expect(
      findEntityActionById([parent], "other.action", open, context),
    ).toBeNull();
  });

  it("resolves static and function children definitions", () => {
    const record = { id: "1", status: "OPEN" };
    const context = { navigate: vi.fn() };
    const child = { id: "item.child", label: "Child", run: vi.fn() };

    expect(resolveEntityActionChildren([child], record, context)).toEqual([
      child,
    ]);
    expect(resolveEntityActionChildren(() => [child], record, context)).toEqual(
      [child],
    );
    expect(
      resolveEntityActionChildren(undefined, record, context),
    ).toBeUndefined();
  });

  it("opens the shared confirm host for actions with confirm; Cancel skips run and Confirm calls run once", () => {
    const windowConfirm = vi.spyOn(window, "confirm");
    const run = vi.fn();
    const destructiveAction: EntityActionDefinition<RecordItem, Context> = {
      id: "item.delete",
      kind: "run",
      label: "Delete item",
      destructive: true,
      confirm: {
        title: "Eintrag löschen",
        description: "Diesen Eintrag wirklich löschen?",
      },
      isAllowed: () => true,
      isEnabled: () => true,
      run,
    };

    render(createElement(EntityActionConfirmHost));

    act(() => {
      executeEntityAction(
        destructiveAction,
        { id: "1", status: "OPEN" },
        { navigate: vi.fn() },
      );
    });
    expect(run).not.toHaveBeenCalled();
    expect(windowConfirm).not.toHaveBeenCalled();
    expect(screen.getByRole("alertdialog")).toHaveTextContent(
      "Diesen Eintrag wirklich löschen?",
    );

    fireEvent.click(
      screen.getByRole("button", { name: deCommon.actions.cancel }),
    );
    expect(run).not.toHaveBeenCalled();
    expect(screen.queryByRole("alertdialog")).not.toBeInTheDocument();

    act(() => {
      executeEntityAction(
        destructiveAction,
        { id: "1", status: "OPEN" },
        { navigate: vi.fn() },
      );
    });
    fireEvent.click(
      screen.getByRole("button", { name: deCommon.actions.confirm }),
    );
    expect(run).toHaveBeenCalledTimes(1);
    expect(windowConfirm).not.toHaveBeenCalled();
    windowConfirm.mockRestore();
  });
});
