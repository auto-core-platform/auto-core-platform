import { OrderPartLinePalette } from "@/features/workshop/OrderPartLinePalette";
import { PartSupplyProvider } from '@/features/part-supply/PartSupplyProvider';
import { partLinesRevision } from '@/features/part-supply/part-lines-revision';
import { PartSupplyLoadError } from '@/features/part-supply/PartSupplyLoadError';
import { OrderToteSlipLink } from '@/features/workshop/components/OrderToteSlipLink';
import { revealTaskRow } from "./hooks/revealTaskRow";
import { useExpandedTaskId } from "./hooks/useRevealLinkedLine";
import { requestPackagePicker } from '@/components/workshop/package-picker-request';
import { requestDeductionDialog } from '@/components/workshop/deduction-request';
import { useEffect } from "react";
import { useParams } from "react-router-dom";
import { useTranslation } from "react-i18next";
import { FitmentSearchModal } from "@/components/workshop/FitmentSearchModal";
import { VehicleDataDifferencesDialog } from "@/components/vehicles/VehicleDataDifferencesDialog";
import { InvoiceOverrunWarning } from "@/components/workshop/InvoiceOverrunWarning";
import { LazyNamespaceContentGate } from "@/features/i18n/LazyNamespaceContentGate";
import { TyreSetsSummary } from "@/features/tyre-storage/TyreSetsSummary";
import type { SwapOrder } from "@/features/tyre-storage/use-tyre-swap";
import { useWorkshopOrder } from "@/api/workshop";
import { useAccess } from "@/access/use-access";
import { can, type Access } from "@/access/access";
import type { WorkshopOrder } from "@/api/types";
import {
  canManageWorkshopTasks,
  isWorkshopCheckInOpenStatus,
  isTyreStorableOrder,
  isWorkshopOrderLockedStatus,
} from "@/features/actions/action-role-predicates";
import { DocumentPageLayout } from "@/components/document/DocumentPageLayout";
import { OrderWaitingTasksPanel } from "./components/OrderAdvisorPanels";
import { WorkshopOrderFacts } from "./components/WorkshopOrderFacts";
import { WorkshopOrderHeader } from "./components/WorkshopOrderHeader";
import { workshopOrderMainButton } from "./components/WorkshopOrderMainArea";
import { WorkshopCheckoutButtons } from "./components/WorkshopCheckoutButtons";
import { WorkshopCheckoutDialog } from "./components/WorkshopCheckoutDialog";
import { useWorkshopOrderCheckout } from "./hooks/useWorkshopOrderCheckout";
import { WorkshopOrderNotices } from "./components/WorkshopOrderNotices";
import { WorkshopOrderSide } from "./components/WorkshopOrderSide";
import { OrderVehicleRows } from "./components/OrderVehicleRows";
import { OrderHistory } from "./components/OrderHistory";
import { OrderDocumentsCard } from "./components/OrderDocumentsCard";
import { RepairOrderCard } from "@/features/workshop/repair-order/RepairOrderCard";
import { RepairOrderDialogHost } from "@/features/workshop/repair-order/RepairOrderDialogHost";
import { OrderBillingNotice } from "./components/OrderBillingNotice";
import { OrderPayerSummary } from "./components/OrderPayerSummary";
import { isInvoiceCreditEligible } from "@/features/actions/invoice-actions";
import { hasInvoiceBalance } from "@/pages/sales/invoice-balance-display";
import type { Outstanding } from "@/pages/sales-orders/sales-order-main-action";
import { OrderLoading, OrderUnavailable } from "./components/OrderLoadStates";
import { TaskList, toTaskLineItems } from "./components/TaskList";
import { OrderDiscountAllLines } from "./components/OrderDiscountAllLines";
import { WorkshopOrderSaveFailures } from "./components/WorkshopOrderSaveFailures";
import { CheckoutFooter } from "./components/CheckoutFooter";
import { CheckoutMissingWork } from "./components/CheckoutMissingWork";
import { DeleteTaskDialog } from "./components/DeleteTaskDialog";
import { AbortOrderDialog } from "./components/AbortOrderDialog";
import { OrderCancelDialog } from "./components/OrderCancelDialog";
import { IntakeSlotDialog } from "./components/IntakeSlotDialog";
import { IssueInvoiceConfirmDialog } from "./components/IssueInvoiceConfirmDialog";
import { IssuePreviewButton } from "./components/IssuePreviewButton";
import { IssuedInvoiceActions } from "./components/IssuedInvoiceActions";
import { useWorkshopCheckout } from "./hooks/useWorkshopCheckout";
import { InvoicePreviewDialog } from "@/pages/sales/InvoicePreviewDialog";
import { TaxCaseCard } from "@/components/tax-case/TaxCaseCard";
import { mayNeedTaxCase } from "@/components/tax-case/tax-case-state";
import { BillingOpenFindingsHint } from "@/features/workshop/OpenFindingsHint";
import { ApprovalOrderNotice } from "@/features/workshop/warranty-approvals/ApprovalOrderNotice";
import { ClaimBillingWarning } from "@/features/workshop/warranty-claims/ClaimBillingWarning";
import { ClaimMissingHint } from "@/features/workshop/warranty-claims/ClaimMissingHint";
import { CheckoutDiscountLeaveDialog } from "./components/CheckoutDiscountLeaveDialog";
import { useFinishWorkshopOrder } from "./hooks/useFinishWorkshopOrder";
import { useWorkshopOrderStep } from "./hooks/useWorkshopOrderStep";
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
import { ensureNamespaceLoaded } from "@/lib/i18n";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useWorkOrderDetailActionBinding } from "./hooks/useWorkOrderDetailActionBinding";

export function WorkshopOrderTyreSetsEmbed({ vehicleId, swapOrder }: { vehicleId: string; swapOrder?: SwapOrder }) {
  return (
    <LazyNamespaceContentGate namespaces={['inventory']}>
      <TyreSetsSummary vehicleId={vehicleId} readOnly asRow swapOrder={swapOrder} />
    </LazyNamespaceContentGate>
  )
}

function swapOrderOf(order: WorkshopOrder, isLocked: boolean): SwapOrder | undefined {
  if (isLocked || !order.customer_id) return undefined;
  const bookable = order.purpose !== 'STOCK_PREP' && (order.status === 'SCHEDULED' || order.status === 'INTAKE') && Boolean(order.scheduled_start_at);
  return { id: order.id, customerId: order.customer_id, vehicleId: order.vehicle.id, odometer: order.odometer, plate: order.vehicle.plate, bookable,
    storable: isTyreStorableOrder(order, order.customer_id) };
}

export function WorkshopOrderDetails() {
  const { id = "" } = useParams<{ id: string }>();
  const { data: order, isLoading, error, refetch } = useWorkshopOrder(id);
  useDocumentTitle(order?.order_number);
  useEffect(() => {
    // The labels of the amounts; loaded beside the order, not after it.
    void ensureNamespaceLoaded("sales");
  }, []);

  if (isLoading) return <OrderLoading />;
  if (!order) return <OrderUnavailable orderId={id} error={error} onRetry={() => void refetch()} />;
  return (
    <PartSupplyProvider kind="workshop" orderId={order.id} revision={partLinesRevision(order.tasks)} promisedAt={order.pickup_promised_at ? String(order.pickup_promised_at) : null}>
      <WorkshopOrderView key={order.id} order={order} />
    </PartSupplyProvider>
  );
}

/** What is open on the issued invoice; it knows down payments and payments better than the order. */
function invoiceOutstanding(invoice: ReturnType<typeof useWorkshopCheckout>["fetchedInvoice"]): Outstanding {
  if (!invoice || !isInvoiceCreditEligible(invoice)) return "none";
  return hasInvoiceBalance(invoice) ? Number(invoice.outstanding_amount) : "unknown";
}

/** The vehicle check-in page while the check-in can still be done (Annahme, In Bearbeitung); null otherwise. */
function orderCheckInHref(order: WorkshopOrder): string | null {
  return isWorkshopCheckInOpenStatus(order.status) ? APP_ROUTE_PATHS.workshopOrderCheckIn.replace(":id", order.id) : null;
}

/** The check-in read is back office only (AUT-2748): without it no check-in request is sent. */
function orderCheckInHrefFor(order: WorkshopOrder, access: Access): string | null {
  return can(access, "workshop.check_in.read") ? orderCheckInHref(order) : null;
}

/** Data, rights and steps of the order page; the view below only lays them out. */
function useWorkshopOrderPage(order: WorkshopOrder) {
  const isLocked = isWorkshopOrderLockedStatus(order.status);
  const access = useAccess();
  const taskWriteBlocked = isLocked || !canManageWorkshopTasks(access);
  const checkInHref = orderCheckInHrefFor(order, access);
  const [expandedTaskId, setExpandedTaskId] = useExpandedTaskId();

  const {
    taskLineItemOverrides,
    handleTaskLineItemsChange,
    updateTaskLineItems,
    reduceIssuedQuantity,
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
  const { cancel, abort, intakeUndo, reopenCancelled } = useWorkshopOrderEnd(order);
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

  const step = useWorkshopOrderStep(order, checkInHref);
  const finish = useFinishWorkshopOrder({ order, tasks: checkout.tasks, taskActions });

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
    requestReopenCancelled: reopenCancelled,
    requestAbort: abort.request,
    finishOrder: finish.run,
  });

  return {
    isLocked, taskWriteBlocked, checkInHref, expandedTaskId, setExpandedTaskId, handleTaskLineItemsChange, updateTaskLineItems, reduceIssuedQuantity, checkout, pickerl, orderActions,
    cancel, abort, intakeUndo, reopenCancelled, tech, schedule, fitment, taskActions, step, finish, actionBinding, newTaskInputRef, supplementary, internalClose,
  };
}

function WorkshopOrderView({ order }: { order: WorkshopOrder }) {
  const { t } = useTranslation("workshop");
  const {
    isLocked, taskWriteBlocked, checkInHref, expandedTaskId, setExpandedTaskId, handleTaskLineItemsChange, updateTaskLineItems, reduceIssuedQuantity, checkout, pickerl, orderActions,
    cancel, abort, intakeUndo, reopenCancelled, tech, schedule, fitment, taskActions, step, finish, actionBinding, newTaskInputRef, supplementary, internalClose,
  } = useWorkshopOrderPage(order);
  const payStep = useWorkshopOrderCheckout(order, checkout.createDraftInvoice, checkout.invalidDiscount);

  return (
    <>
      <DocumentPageLayout
        wideMain
        // The bar stands at the end of the window, also below a short order.
        className="-mb-4 md:-mb-6 md:min-h-[calc(100svh-6.75rem)] md:gap-3"
        header={
          <WorkshopOrderHeader
            order={order}
            catalogSearchSession={fitment.catalogSearchSession}
            oemConcernCode={fitment.oemConcernCode}
            checkInHref={checkInHref}
            onRequestCancel={cancel.request}
            onRequestAbort={abort.request}
            onRequestIntakeUndo={() => void intakeUndo.undo()}
            onRequestReopenCancelled={reopenCancelled}
          />
        }
        facts={<WorkshopOrderFacts order={order} tech={tech} />}
        notices={<WorkshopOrderNotices order={order} checkInHref={checkInHref} />}
        asideLabel={t("orderDetail.contextLabel")}
        aside={
          <WorkshopOrderSide
            order={order}
            taskWriteBlocked={taskWriteBlocked}
            isLocked={isLocked}
            schedule={schedule}
            orderActions={orderActions}
            discount={
              taskWriteBlocked ? null : (
                <OrderDiscountAllLines
                  tasks={checkout.tasks.map((task) => ({ id: task.id, costBearer: task.cost_bearer, lines: toTaskLineItems(task) }))}
                  onTaskLineItemsChange={(taskId, items) => void handleTaskLineItemsChange(taskId, items)}
                />
              )
            }
            billing={
              <>
                <OrderPayerSummary order={order} actionBinding={actionBinding} close={internalClose} />
                <OrderBillingNotice order={order} actionBinding={actionBinding} supplementary={supplementary} />
              </>
            }
          />
        }
        footer={
          <CheckoutFooter
            {...checkout.footerProps}
            upcomingDiscount={payStep.upcomingDiscount}
            actionBinding={actionBinding}
            primaryAction={footerMainButton({ order, step, checkInHref, finish, actionBinding, payStep, toggleCheckout: checkout.footerProps.onPrimaryAction })}
            reason={step.text}
            overApprovalInReason={step.step?.kind === "OVER_APPROVAL" && step.text !== null}
            outstanding={invoiceOutstanding(checkout.fetchedInvoice)}
            issuedActions={
              <IssuedInvoiceActions
                orderId={order.id}
                invoice={checkout.fetchedInvoice}
                payStep={payStepBesideMain(checkout.isCheckoutOpen, step, payStep)}
              />
            }
            netStands={(order.bill_to_customer ?? order.customer)?.type === "COMPANY"}
            isLocked={isLocked}
            invoiceWarning={
              <>
                <ApprovalOrderNotice order={order} />
                <ClaimBillingWarning order={order} />
                <ClaimMissingHint order={order} />
                <BillingOpenFindingsHint order={order} hasIssuedInvoice={checkout.hasIssuedInvoice} canIssueInvoice={checkout.canIssueInvoiceInCheckout} />
                <InvoiceOverrunWarning orderId={order.id} canIssueInvoice={checkout.canIssueInvoiceInCheckout} />
                {isLocked ? null : (
                  <CheckoutMissingWork
                    orderId={order.id}
                    tasks={checkout.tasks}
                    billedLineItemIds={order.billedLineItemIds}
                    canEdit={!taskWriteBlocked}
                    onUpdateTaskLines={updateTaskLineItems}
                  />
                )}
              </>
            }
          />
        }
      >
        <OrderPartLinePalette order={order} isLocked={isLocked} />
        <WorkshopOrderSaveFailures order={order} actions={orderActions} />
        <PartSupplyLoadError />
        <OrderToteSlipLink order={order} />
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
          onTaskStatusChange={(taskId, status) => void taskActions.changeTaskStatus(taskId, status)}
          onExpandedTaskIdChange={setExpandedTaskId}
          onTaskLineItemsChange={(taskId, items, options) => void handleTaskLineItemsChange(taskId, items, options)}
          onUpdateTaskLines={updateTaskLineItems}
          onReduceIssued={reduceIssuedQuantity}
          onTaskMechanicNotesChange={orderActions.saveTaskNotes}
          onTaskDelete={taskActions.requestDeleteTask}
          canDeleteTask={taskActions.canDeleteTasks}
          isDeletingTask={taskActions.isDeletingTask}
          onSaveReportedIssue={(value, knownValue) => void orderActions.saveReportedIssue(value, knownValue)}
          onSavePriority={(value) => void orderActions.savePriority(value)}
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
        <RepairOrderCard order={order} />
        <OrderDocumentsCard order={order} />
        <OrderVehicleSection order={order} isLocked={isLocked} />
        <OrderHistory key={order.id} orderId={order.id} version={order.updatedAt ?? ""} />
      </DocumentPageLayout>

      <WorkshopCheckoutDialog step={payStep} />
      <RepairOrderDialogHost order={order} />
      <OrderDialogs order={order} actionBinding={actionBinding} fitment={fitment} pickerl={pickerl} checkout={checkout} taskActions={taskActions} cancel={cancel} intakeUndo={intakeUndo} />
      <AbortOrderDialog abort={abort} />
    </>
  );
}

/** The payment for the row of the issued invoice; null while the main button already takes it (AUT-4065). */
function payStepBesideMain(
  isCheckoutOpen: boolean,
  step: Parameters<typeof isPayMainButton>[0],
  payStep: ReturnType<typeof useWorkshopOrderCheckout>,
) {
  return isCheckoutOpen || !isPayMainButton(step, payStep) ? payStep : null;
}

/** Once the order is finished, "Abrechnen und kassieren" takes the place of the billing button (AUT-4738). */
function isPayMainButton(
  step: Parameters<typeof workshopOrderMainButton>[0]["step"],
  payStep: ReturnType<typeof useWorkshopOrderCheckout>,
) {
  return payStep.offered && (step.main === "checkout" || step.main === "openInvoice");
}

function footerMainButton({
  payStep,
  toggleCheckout,
  ...main
}: Parameters<typeof workshopOrderMainButton>[0] & {
  payStep: ReturnType<typeof useWorkshopOrderCheckout>;
  toggleCheckout: () => void;
}) {
  if (!isPayMainButton(main.step, payStep)) return workshopOrderMainButton(main);
  return <WorkshopCheckoutButtons step={payStep} actionBinding={main.actionBinding} onToggleCheckout={toggleCheckout} />;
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

/** Below the tasks: what belongs to the car, one line each. */
function OrderVehicleSection({ order, isLocked }: { order: WorkshopOrder; isLocked: boolean }) {
  return (
    <OrderVehicleRows
      order={order}
      readOnly={isLocked}
      tyreSets={<WorkshopOrderTyreSetsEmbed vehicleId={order.vehicle.id} swapOrder={swapOrderOf(order, isLocked)} />}
    />
  );
}

/** Dialogs of the order page: fitment search, Pickerl record, invoice issue confirmation and task deletion. */
function OrderDialogs({
  order,
  actionBinding,
  fitment,
  pickerl,
  checkout,
  taskActions,
  cancel,
  intakeUndo,
}: {
  order: WorkshopOrder;
  actionBinding: ReturnType<typeof useWorkOrderDetailActionBinding>["actionBinding"];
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
        <VehicleDataDifferencesDialog {...fitment.comparisonProps} />

        <RecordPickerlDialog vehicleId={order.vehicle.id} {...pickerl.dialogProps} />

        <IssueInvoiceConfirmDialog {...checkout.issueDialogProps} loanerStatus={order.loanerBooking?.status} orderTasks={order.tasks} readings={order} previewButton={<IssuePreviewButton binding={actionBinding} disabled={checkout.issueDialogProps.isIssuing} />} />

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
