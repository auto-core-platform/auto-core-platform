import { OrderPartLinePalette } from "@/features/workshop/OrderPartLinePalette";
import { PartSupplyProvider } from '@/features/part-supply/PartSupplyProvider';
import { partLinesRevision } from '@/features/part-supply/part-lines-revision';
import { PartSupplyLoadError } from '@/features/part-supply/PartSupplyLoadError';
import { revealTaskRow } from "./hooks/revealTaskRow";
import { useExpandedTaskId } from "./hooks/useRevealLinkedLine";
import { requestPackagePicker } from '@/components/workshop/package-picker-request';
import { requestDeductionDialog } from '@/components/workshop/deduction-request';
import { type ReactNode } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { FitmentSearchModal } from "@/components/workshop/FitmentSearchModal";
import { VehicleNoticeBanner } from "@/components/vehicles/VehicleNoticeBanner";
import { VehicleIdentityBanner } from "@/components/workshop/VehicleIdentityBanner";
import { InvoiceOverrunWarning } from "@/components/workshop/InvoiceOverrunWarning";
import { LazyNamespaceContentGate } from "@/features/i18n/LazyNamespaceContentGate";
import { TyreSetsSummary } from "@/features/tyre-storage/TyreSetsSummary";
import type { SwapOrder } from "@/features/tyre-storage/use-tyre-swap";
import { useWorkshopOrder } from "@/api/workshop";
import { useAccess } from "@/access/use-access";
import { can, type Access } from "@/access/access";
import type { WorkshopOrder } from "@/api/types";
import {
  canAcceptWorkshopOrder,
  canManageWorkshopTasks,
  isWorkshopAcceptOpenStatus,
  isWorkshopCheckInOpenStatus,
  isWorkshopOrderLockedStatus,
} from "@/features/actions/action-role-predicates";
import { DocumentPageLayout } from "@/components/document/DocumentPageLayout";
import { OrderTopBar, OrderFactsBar, CustomerVehicleInfo } from "./components/OrderHeader";
import { CheckInProtocolCard } from "@/features/workshop/check-in/CheckInProtocolCard";
import { OrderAdvisorSidePanels, OrderEstimatePanel, OrderOpenFindings, OrderWaitingTasksPanel } from "./components/OrderAdvisorPanels";
import { OrderMeasurementsGroup } from "./components/OrderMeasurementsGroup";
import { OrderBillingNotice } from "./components/OrderBillingNotice";
import { OrderPayerSummary } from "./components/OrderPayerSummary";
import { OrderOpenLoanerNotice } from "./components/OrderOpenLoanerNotice";
import { OrderStockTransfers } from "./components/OrderStockTransfers";
import { OrderLoading, OrderUnavailable } from "./components/OrderLoadStates";
import { InternalNotesCard, TaskList } from "./components/TaskList";
import { WorkshopNoteCard } from "./components/WorkshopNoteCard";
import { WorkshopOrderSaveFailures } from "./components/WorkshopOrderSaveFailures";
import { WorkshopOrderUndoNotesAction } from "./components/WorkshopOrderUndoNotesAction";
import { CheckoutFooter } from "./components/CheckoutFooter";
import { OrderInvoices } from "./components/OrderInvoices";
import { OrderAcceptAction } from "./components/OrderAcceptAction";
import { DeleteTaskDialog } from "./components/DeleteTaskDialog";
import { AbortOrderDialog } from "./components/AbortOrderDialog";
import { OrderCancelDialog } from "./components/OrderCancelDialog";
import { IntakeSlotDialog } from "./components/IntakeSlotDialog";
import { OrderAbortNotice } from "./components/OrderAbortNotice";
import { IssueInvoiceConfirmDialog } from "./components/IssueInvoiceConfirmDialog";
import { useWorkshopCheckout } from "./hooks/useWorkshopCheckout";
import { InvoicePreviewDialog } from "@/pages/sales/InvoicePreviewDialog";
import { TaxCaseCard } from "@/components/tax-case/TaxCaseCard";
import { mayNeedTaxCase } from "@/components/tax-case/tax-case-state";
import { BillingOpenFindingsHint } from "@/features/workshop/OpenFindingsHint";
import { SafetyDefectWarning } from "@/features/workshop/safety-defect/SafetyDefectWarning";
import { ApprovalOrderNotice } from "@/features/workshop/warranty-approvals/ApprovalOrderNotice";
import { ClaimBillingWarning } from "@/features/workshop/warranty-claims/ClaimBillingWarning";
import { ClaimMissingHint } from "@/features/workshop/warranty-claims/ClaimMissingHint";
import { WarrantyReadinessNotice } from "@/components/warranty/WarrantyReadinessNotice";
import { CheckoutDiscountLeaveDialog } from "./components/CheckoutDiscountLeaveDialog";
import { useWorkshopFitmentSearch } from "./hooks/useWorkshopFitmentSearch";
import type { useWorkshopOrderCancel } from "./hooks/useWorkshopOrderCancel";
import type { useIntakeUndo } from "./hooks/useIntakeUndo";
import { useWorkshopOrderEnd } from "./hooks/useWorkshopOrderEnd";
import { useWorkshopOrderActions } from "./hooks/useWorkshopOrderActions";
import { useWorkshopPickerlPrompt } from "./hooks/useWorkshopPickerlPrompt";
import { useWorkshopTaskActions } from "./hooks/useWorkshopTaskActions";
import { useWorkshopTaskLineItems } from "./hooks/useWorkshopTaskLineItems";
import { useWorkshopTechAssignment } from "./hooks/useWorkshopTechAssignment";
import { useWorkshopOrderSchedule } from "./hooks/useWorkshopOrderSchedule";
import { APP_ROUTE_PATHS } from "@/lib/app-route-paths";
import { RecordPickerlDialog } from "@/components/vehicles/RecordPickerlDialog";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useWorkOrderDetailActionBinding } from "./hooks/useWorkOrderDetailActionBinding";
import { DownPaymentsCard } from '@/components/down-payments/DownPaymentsCard'
import { RecordTasksCard } from '@/components/tasks/RecordTasksCard'

export function WorkshopOrderTyreSetsEmbed({ vehicleId, swapOrder }: { vehicleId: string; swapOrder?: SwapOrder }) {
  return (
    <LazyNamespaceContentGate namespaces={['inventory']}>
      <TyreSetsSummary vehicleId={vehicleId} readOnly as="h2" swapOrder={swapOrder} />
    </LazyNamespaceContentGate>
  )
}

function swapOrderOf(order: WorkshopOrder, isLocked: boolean): SwapOrder | undefined {
  if (isLocked || !order.customer_id) return undefined;
  const bookable = order.purpose !== 'STOCK_PREP' && (order.status === 'SCHEDULED' || order.status === 'INTAKE') && Boolean(order.scheduled_start_at);
  return { id: order.id, customerId: order.customer_id, vehicleId: order.vehicle.id, odometer: order.odometer, plate: order.vehicle.plate, bookable };
}

export function WorkshopOrderDetails() {
  const { id = "" } = useParams<{ id: string }>();
  const { data: order, isLoading, error, refetch } = useWorkshopOrder(id);
  useDocumentTitle(order?.order_number);

  if (isLoading) return <OrderLoading />;
  if (!order) return <OrderUnavailable orderId={id} error={error} onRetry={() => void refetch()} />;
  return (
    <PartSupplyProvider kind="workshop" orderId={order.id} revision={partLinesRevision(order.tasks)} promisedAt={order.pickup_promised_at ? String(order.pickup_promised_at) : null}>
      <WorkshopOrderView key={order.id} order={order} />
    </PartSupplyProvider>
  );
}

/** The vehicle check-in page while the check-in can still be done (Annahme, In Bearbeitung); null otherwise. */
function orderCheckInHref(order: WorkshopOrder): string | null {
  return isWorkshopCheckInOpenStatus(order.status) ? APP_ROUTE_PATHS.workshopOrderCheckIn.replace(":id", order.id) : null;
}

/** The check-in read is back office only (AUT-2748): without it no check-in request is sent. */
function orderCheckInHrefFor(order: WorkshopOrder, access: Access): string | null {
  return can(access, "workshop.check_in.read") ? orderCheckInHref(order) : null;
}

/**
 * The footer offers "Fahrzeugannahme" only before work starts (Annahme). From "In Bearbeitung" on it offers billing,
 * and an open check-in stays reachable through "Check-in offen" in the header (AUT-2719).
 */
function footerCheckInHref(order: WorkshopOrder, checkInHref: string | null): string | null {
  return order.status === "INTAKE" ? checkInHref : null;
}

/** "Fahrzeug annehmen" replaces the footer's primary action on a planned order for members who may create orders (AUT-2626). */
function acceptActionOf(order: WorkshopOrder, access: Access): ReactNode {
  return isWorkshopAcceptOpenStatus(order.status) && canAcceptWorkshopOrder(access) ? <OrderAcceptAction order={order} /> : undefined;
}

function WorkshopOrderView({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation("workshop");
  const isLocked = isWorkshopOrderLockedStatus(order.status);
  const access = useAccess();
  const taskWriteBlocked = isLocked || !canManageWorkshopTasks(access);
  const checkInHref = orderCheckInHrefFor(order, access);
  const [expandedTaskId, setExpandedTaskId] = useExpandedTaskId();

  const {
    taskLineItemOverrides,
    handleTaskLineItemsChange,
    clearTaskLineItemOverrides,
  } = useWorkshopTaskLineItems({
    orderId: order.id,
    isLocked: taskWriteBlocked,
    getTasks: () => checkout.tasks,
  });
  const checkout = useWorkshopCheckout({
    order,
    taskLineItemOverrides,
    onReopenTask: (taskId) => {
      setExpandedTaskId(taskId);
      revealTaskRow(taskId);
    },
  });
  const pickerl = useWorkshopPickerlPrompt(order, checkout.tasks);
  const orderActions = useWorkshopOrderActions(order, isLocked);
  const { cancel, abort, intakeUndo } = useWorkshopOrderEnd(order);
  const tech = useWorkshopTechAssignment(order);
  const schedule = useWorkshopOrderSchedule(order);
  const fitment = useWorkshopFitmentSearch(order);
  const taskActions = useWorkshopTaskActions({
    order,
    isLocked: taskWriteBlocked,
    tasks: checkout.tasks,
    hasIssuedInvoice: checkout.hasIssuedInvoice,
    expandedTaskId,
    onExpandedTaskIdChange: setExpandedTaskId,
    clearTaskLineItemOverrides,
    pickerl,
  });

  const { actionBinding, newTaskInputRef, supplementary, internalClose } = useWorkOrderDetailActionBinding({
    order,
    access,
    checkout,
    openFitmentSearch: fitment.openFitmentSearch,
    openPackagePicker: (taskId: string) => {
      setExpandedTaskId(taskId);
      requestPackagePicker(taskId);
    },
    openDeductionDialog: (taskId: string) => {
      setExpandedTaskId(taskId);
      requestDeductionDialog(taskId);
    },
    requestDeleteTask: taskActions.requestDeleteTask,
    requestCancel: cancel.request,
    requestIntakeUndo: () => void intakeUndo.undo(),
    requestAbort: abort.request,
  });

  return (
    <div className="space-y-6">
      <div className="w-full min-w-0 space-y-6">
        <DocumentPageLayout
          header={
            <OrderTopBar
              order={order}
              catalogSearchSession={fitment.catalogSearchSession}
              oemConcernCode={fitment.oemConcernCode}
              checkInHref={checkInHref}
              onRequestCancel={cancel.request}
              onRequestAbort={abort.request}
              onRequestIntakeUndo={() => void intakeUndo.undo()}
            />
          }
          facts={<OrderFactsBar order={order} />}
          notices={
            <>
              <OrderAbortNotice order={order} />
              <SafetyDefectWarning order={order} />
              <OrderOpenFindings order={order} />
              <WarrantyReadinessNotice orderId={order.id} />
              <CheckInProtocolCard order={order} />
              <OrderBillingNotice order={order} actionBinding={actionBinding} supplementary={supplementary} />
              <OrderPayerSummary order={order} actionBinding={actionBinding} close={internalClose} />
              <OrderOpenLoanerNotice order={order} />
              <OrderStockTransfers orderId={order.id} />
              <OrderPartLinePalette order={order} isLocked={isLocked} />
              <VehicleNoticeBanner vehicleId={order.vehicle.id} orderId={order.id} />
            </>
          }
          asideLabel={t('orderDetail.contextLabel')}
          aside={<OrderContextColumn order={order} isLocked={taskWriteBlocked} tech={tech} schedule={schedule} orderActions={orderActions} />}
          below={<OrderBelowSections order={order} isLocked={isLocked} />}
        >
          <WorkshopOrderSaveFailures order={order} actions={orderActions} />
          <PartSupplyLoadError />
          <OrderInvoices order={order} />
          <TaskList
            order={order}
            tasks={checkout.tasks}
            rawTaskTotals={checkout.rawTaskTotals}
            isLocked={taskWriteBlocked}
            isAddingTask={taskActions.isAddingTask}
            newTaskTitle={taskActions.newTaskTitle}
            expandedTaskId={expandedTaskId}
            onNewTaskTitleChange={taskActions.setNewTaskTitle}
            onAddTask={() => void taskActions.addTask()}
            pickerlOption={taskActions.pickerlOption}
            onToggleTask={(taskId, checked) => void taskActions.toggleTask(taskId, checked)}
            onTaskStatusChange={(taskId, status) => void taskActions.changeTaskStatus(taskId, status)}
            onExpandedTaskIdChange={setExpandedTaskId}
            onTaskLineItemsChange={(taskId, items, options) => void handleTaskLineItemsChange(taskId, items, options)}
            onTaskMechanicNotesChange={orderActions.saveTaskNotes}
            onTaskDelete={taskActions.requestDeleteTask}
            canDeleteTask={taskActions.canDeleteTasks}
            isDeletingTask={taskActions.isDeletingTask}
            onSaveReportedIssue={(value, knownValue) => void orderActions.saveReportedIssue(value, knownValue)}
            onSavePriority={(value) => void orderActions.savePriority(value)}
            estimate={<OrderEstimatePanel order={order} isLocked={isLocked} />}
            afterTasks={
              <>
                <OrderWaitingTasksPanel order={order} />
                <OrderTaxCase invoice={checkout.fetchedInvoice} canEdit={checkout.canIssueInvoiceInCheckout} />
              </>
            }
            onOpenFitmentSearch={taskWriteBlocked ? undefined : fitment.openFitmentSearch}
            actionBinding={actionBinding}
            newTaskInputRef={newTaskInputRef}
          />
        </DocumentPageLayout>

        <CheckoutFooter
          {...checkout.footerProps}
          actionBinding={actionBinding}
          checkInHref={footerCheckInHref(order, checkInHref)}
          acceptAction={acceptActionOf(order, access)}
          isLocked={isLocked}
          invoiceWarning={
            <>
              <ApprovalOrderNotice order={order} />
              <ClaimBillingWarning order={order} />
              <ClaimMissingHint order={order} />
              <BillingOpenFindingsHint order={order} hasIssuedInvoice={checkout.hasIssuedInvoice} canIssueInvoice={checkout.canIssueInvoiceInCheckout} />
              <InvoiceOverrunWarning orderId={order.id} canIssueInvoice={checkout.canIssueInvoiceInCheckout} />
            </>
          }
        />
      </div>

      <OrderDialogs order={order} fitment={fitment} pickerl={pickerl} checkout={checkout} taskActions={taskActions} cancel={cancel} intakeUndo={intakeUndo} />
      <AbortOrderDialog abort={abort} />
    </div>
  );
}

/** AUT-3330: the Steuerfall of the order's invoice draft. */
function OrderTaxCase({ invoice, canEdit }: { invoice: ReturnType<typeof useWorkshopCheckout>["fetchedInvoice"]; canEdit: boolean }) {
  if (invoice?.status !== "DRAFT") return null;
  return (
    <TaxCaseCard
      target={{ kind: "invoice", id: invoice.id }}
      version={invoice.updatedAt}
      disabled={!canEdit}
      relevant={mayNeedTaxCase(invoice.customer, invoice.tax_case)}
    />
  );
}

/** Context column: order info, customer and vehicle, internal notes and the advisor panels. */
function OrderContextColumn({
  order,
  isLocked,
  tech,
  schedule,
  orderActions,
}: {
  order: WorkshopOrder;
  isLocked: boolean;
  tech: ReturnType<typeof useWorkshopTechAssignment>;
  schedule: ReturnType<typeof useWorkshopOrderSchedule>;
  orderActions: ReturnType<typeof useWorkshopOrderActions>;
}) {
  return (
    <>
      <CustomerVehicleInfo
        order={order}
        assignedTechName={tech.assignedTechName}
        assignedTechId={tech.assignedTechId}
        mechanics={tech.activeMechanics}
        bayName={tech.assignedBayName}
        canAssignTech={tech.canAssignTech}
        isAssigningTech={tech.isAssigningTech}
        onAssignedTechChange={tech.onAssignedTechChange}
        schedule={schedule}
      />
      <WorkshopNoteCard
        order={order}
        isLocked={isLocked}
        onSave={(value, knownValue) => void orderActions.saveWorkshopNote(value, knownValue)}
      />
      <InternalNotesCard
        order={order}
        isLocked={isLocked}
        onSave={(value, knownValue) => void orderActions.saveNotes(value, knownValue)}
        undoNotesAction={<WorkshopOrderUndoNotesAction order={order} runNotesUndo={orderActions.runNotesUndo} />}
      />
      <OrderAdvisorSidePanels order={order} />
    </>
  );
}

/** Full-width sections below both columns: vehicle identity and measurements with tyre sets. */
function OrderBelowSections({ order, isLocked }: { order: WorkshopOrder; isLocked: boolean }) {
  return (
    <>
      <DownPaymentsCard
        source={{ workshopOrderId: order.id }}
        canRequest={order.status !== 'INVOICED' && order.status !== 'CANCELLED'}
      />
      <RecordTasksCard type="workshop_order" id={order.id} />
      <VehicleIdentityBanner vehicleId={order.vehicle.id} />
      <OrderMeasurementsGroup
        orderId={order.id}
        vehicleId={order.vehicle.id}
        tyreSets={<WorkshopOrderTyreSetsEmbed vehicleId={order.vehicle.id} swapOrder={swapOrderOf(order, isLocked)} />}
      />
    </>
  );
}

/** Dialogs of the order page: fitment search, Pickerl record, invoice issue confirmation and task deletion. */
function OrderDialogs({
  order,
  fitment,
  pickerl,
  checkout,
  taskActions,
  cancel,
  intakeUndo,
}: {
  order: WorkshopOrder;
  fitment: ReturnType<typeof useWorkshopFitmentSearch>;
  pickerl: ReturnType<typeof useWorkshopPickerlPrompt>;
  checkout: ReturnType<typeof useWorkshopCheckout>;
  taskActions: ReturnType<typeof useWorkshopTaskActions>;
  cancel: ReturnType<typeof useWorkshopOrderCancel>;
  intakeUndo: ReturnType<typeof useIntakeUndo>;
}) {
  return (
    <>
        {fitment.modalProps && <FitmentSearchModal {...fitment.modalProps} />}

        <RecordPickerlDialog vehicleId={order.vehicle.id} {...pickerl.dialogProps} />

        <IssueInvoiceConfirmDialog {...checkout.issueDialogProps} loanerStatus={order.loanerBooking?.status} orderTasks={order.tasks} readings={order} />

        <InvoicePreviewDialog {...checkout.draftPreviewDialogProps} />

        <CheckoutDiscountLeaveDialog {...checkout.discountLeaveDialogProps} />

        <OrderCancelDialog cancel={cancel} />

        <IntakeSlotDialog undo={intakeUndo} start={order.scheduled_start_at} end={order.scheduled_end_at} />

        <DeleteTaskDialog
          task={taskActions.taskPendingDelete}
          canDelete={taskActions.canDeleteTasks}
          isDeleting={taskActions.isDeletingTask}
          onClose={taskActions.cancelDeleteTask}
          onConfirm={() => void taskActions.confirmDeleteTask()}
        />
    </>
  );
}

export default WorkshopOrderDetails;
