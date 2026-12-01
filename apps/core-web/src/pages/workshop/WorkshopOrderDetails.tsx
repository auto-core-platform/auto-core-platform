import { useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useNavigate, useParams } from "react-router-dom";
import { motion } from "framer-motion";
import { FitmentSearchModal } from "@/components/workshop/FitmentSearchModal";
import { VehicleIdentityBanner } from "@/components/workshop/VehicleIdentityBanner";
import { InvoiceOverrunWarning } from "@/components/workshop/InvoiceOverrunWarning";
import { LazyNamespaceContentGate } from "@/features/i18n/LazyNamespaceContentGate";
import { TyreSetsSummary } from "@/features/tyre-storage/TyreSetsSummary";
import { WorkshopOrderMeasurementsSection } from "@/components/workshop/WorkshopOrderMeasurementsSection";
import { TyreMeasurementSection } from "@/features/tyre-report/TyreMeasurementSection";
import { useWorkshopOrder } from "@/api/workshop";
import { useAuthSession } from "@/api/auth-session";
import type { WorkshopOrder } from "@/api/types";
import {
  canManageWorkshopTasks,
  isWorkshopCheckInOpenStatus,
  isWorkshopOrderLockedStatus,
} from "@/features/actions/action-role-predicates";
import { OrderTopBar, CustomerVehicleInfo } from "./components/OrderHeader";
import { OrderAdvisorPanels } from "./components/OrderAdvisorPanels";
import { OrderLoading, OrderNotFound } from "./components/OrderLoadStates";
import { TaskList } from "./components/TaskList";
import { WorkshopOrderSaveFailures } from "./components/WorkshopOrderSaveFailures";
import { WorkshopOrderUndoNotesAction } from "./components/WorkshopOrderUndoNotesAction";
import { CheckoutFooter } from "./components/CheckoutFooter";
import { DeleteTaskDialog } from "./components/DeleteTaskDialog";
import { useWorkshopCheckout } from "./hooks/useWorkshopCheckout";
import { useWorkshopFitmentSearch } from "./hooks/useWorkshopFitmentSearch";
import { useWorkshopOrderActions } from "./hooks/useWorkshopOrderActions";
import { useWorkshopPickerlPrompt } from "./hooks/useWorkshopPickerlPrompt";
import { useWorkshopTaskActions } from "./hooks/useWorkshopTaskActions";
import { useWorkshopTaskLineItems } from "./hooks/useWorkshopTaskLineItems";
import { useWorkshopTechAssignment } from "./hooks/useWorkshopTechAssignment";
import { useWorkshopOrderSchedule } from "./hooks/useWorkshopOrderSchedule";
import { APP_ROUTE_PATHS } from "@/lib/app-route-paths";
import { RecordPickerlDialog } from "@/components/vehicles/RecordPickerlDialog";
import { useDocumentTitle } from "@/hooks/useDocumentTitle";
import { useRegistryActionParam } from "@/features/actions/use-action-dialog-param";
import {
  createWorkOrderDetailActions,
  type WorkOrderDetailActionContext,
  type WorkOrderDetailRecord,
} from "@/features/actions/work-order-detail-actions";
import type { WorkOrderDetailActionBinding } from "./components/WorkOrderDetailActionButton";

export function WorkshopOrderTyreSetsEmbed({ vehicleId }: { vehicleId: string }) {
  return (
    <LazyNamespaceContentGate namespaces={['inventory']}>
      <TyreSetsSummary vehicleId={vehicleId} readOnly as="h2" />
    </LazyNamespaceContentGate>
  )
}

export function WorkshopOrderDetails() {
  const { id = "" } = useParams<{ id: string }>();
  const { data: order, isLoading } = useWorkshopOrder(id);
  useDocumentTitle(order?.order_number);

  if (isLoading) return <OrderLoading />;
  if (!order) return <OrderNotFound />;
  return <WorkshopOrderView order={order} />;
}

function WorkshopOrderView({ order }: { order: WorkshopOrder }) {
  const isLocked = isWorkshopOrderLockedStatus(order.status);
  const activeRole = useAuthSession()?.data?.activeRole;
  const taskWriteBlocked = isLocked || !canManageWorkshopTasks(activeRole);
  const checkInHref = isWorkshopCheckInOpenStatus(order.status)
    ? APP_ROUTE_PATHS.workshopOrderCheckIn.replace(":id", order.id)
    : null;
  const [expandedTaskId, setExpandedTaskId] = useState<string | null>(null);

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
    onReopenTask: setExpandedTaskId,
  });
  const pickerl = useWorkshopPickerlPrompt(order, checkout.tasks);
  const orderActions = useWorkshopOrderActions(order, isLocked);
  const tech = useWorkshopTechAssignment(order);
  const schedule = useWorkshopOrderSchedule(order);
  const fitment = useWorkshopFitmentSearch(order);
  const taskActions = useWorkshopTaskActions({
    order,
    isLocked: taskWriteBlocked,
    tasks: checkout.tasks,
    hasLinkedInvoice: checkout.hasLinkedInvoice,
    expandedTaskId,
    onExpandedTaskIdChange: setExpandedTaskId,
    clearTaskLineItemOverrides,
    pickerl,
  });

  const { t } = useTranslation("workshop");
  const navigate = useNavigate();
  const newTaskInputRef = useRef<HTMLInputElement>(null);
  const detailActions = useMemo(() => createWorkOrderDetailActions(t), [t]);
  const actionRecord: WorkOrderDetailRecord = {
    id: order.id,
    status: order.status,
    invoice: order.invoice,
    tasks: checkout.tasks,
    invoiceStatus: checkout.fetchedInvoice ? checkout.fetchedInvoice.status : undefined,
    checkoutInvoiceId: checkout.activeInvoiceId,
    isCheckoutOpen: checkout.isCheckoutOpen,
  };
  const actionBinding: WorkOrderDetailActionBinding = {
    definitions: detailActions,
    record: actionRecord,
    role: activeRole,
  };
  // `?action=<id>` from Cmd+K runs the same registry action as the page button: the checkout opens
  // (it does not toggle), and add-task focuses the new-task field so the title can be typed.
  const { setIsCheckoutOpen, handleCreateDraftInCheckout, handleIssueInvoiceInCheckout, handleReopenTask } = checkout;
  const linkRunContext = useMemo<WorkOrderDetailActionContext>(
    () => ({
      navigate,
      page: {
        toggleCheckout: () => setIsCheckoutOpen(true),
        createDraftInvoice: () => {
          setIsCheckoutOpen(true);
          void handleCreateDraftInCheckout();
        },
        issueInvoice: () => {
          setIsCheckoutOpen(true);
          void handleIssueInvoiceInCheckout();
        },
        reopenTask: handleReopenTask,
        addTask: () => newTaskInputRef.current?.focus(),
        openFitmentSearch: fitment.openFitmentSearch,
        requestDeleteTask: taskActions.requestDeleteTask,
      },
    }),
    [
      fitment.openFitmentSearch,
      handleCreateDraftInCheckout,
      handleIssueInvoiceInCheckout,
      handleReopenTask,
      navigate,
      setIsCheckoutOpen,
      taskActions.requestDeleteTask,
    ],
  );
  useRegistryActionParam(detailActions, actionRecord, linkRunContext, activeRole);

  return (
    <div className="space-y-6">
      <motion.div className="w-full min-w-0 space-y-6">
        <OrderTopBar
          order={order}
          assignedTechName={tech.assignedTechName}
          bayName={tech.assignedBayName}
          catalogSearchSession={fitment.catalogSearchSession}
          oemConcernCode={fitment.oemConcernCode}
          checkInHref={checkInHref}
          promisedLabel={schedule.label}
        />

        <VehicleIdentityBanner vehicleId={order.vehicle.id} />
        <WorkshopOrderTyreSetsEmbed vehicleId={order.vehicle.id} />
        <TyreMeasurementSection parent={{ kind: 'order', id: order.id }} orderId={order.id} />
        <div className="min-w-0">
          <WorkshopOrderMeasurementsSection orderId={order.id} />
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6 items-start">
          <motion.div
            className="space-y-6 lg:col-span-1"
            initial={{ opacity: 0, x: -8 }}
            animate={{
              opacity: 1,
              x: 0,
              transition: { duration: 0.22, ease: "easeOut" },
            }}
          >
            <CustomerVehicleInfo
              order={order}
              assignedTechName={tech.assignedTechName}
              assignedTechId={tech.assignedTechId}
              mechanics={tech.activeMechanics}
              bayName={tech.assignedBayName}
              canAssignTech={tech.canAssignTech}
              isAssigningTech={tech.isAssigningTech}
              onAssignedTechChange={(mechanicId) =>
                void tech.handleAssignedTechChange(mechanicId)
              }
              schedule={schedule}
            />
            <OrderAdvisorPanels order={order} isLocked={isLocked} />
          </motion.div>

          <motion.div
            className="space-y-6 lg:col-span-2"
            initial={{ opacity: 0, x: 8 }}
            animate={{
              opacity: 1,
              x: 0,
              transition: { duration: 0.22, ease: "easeOut", delay: 0.04 },
            }}
          >
            <WorkshopOrderSaveFailures order={order} actions={orderActions} />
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
              onToggleTask={(taskId, checked) =>
                void taskActions.toggleTask(taskId, checked)
              }
              onTaskStatusChange={(taskId, status) =>
                void taskActions.changeTaskStatus(taskId, status)
              }
              onExpandedTaskIdChange={setExpandedTaskId}
              onTaskLineItemsChange={(taskId, items) =>
                void handleTaskLineItemsChange(taskId, items)
              }
              onTaskMechanicNotesChange={(taskId, notes) =>
                void taskActions.changeMechanicNotes(taskId, notes)
              }
              onTaskDelete={taskActions.requestDeleteTask}
              canDeleteTask={taskActions.canDeleteTasks}
              isDeletingTask={taskActions.isDeletingTask}
              onSaveReportedIssue={(value) =>
                void orderActions.saveReportedIssue(value)
              }
              onSaveNotes={(value) => void orderActions.saveNotes(value)}
              undoNotesAction={
                <WorkshopOrderUndoNotesAction
                  order={order}
                  runNotesUndo={orderActions.runNotesUndo}
                />
              }
              onOpenFitmentSearch={
                taskWriteBlocked ? undefined : fitment.openFitmentSearch
              }
              actionBinding={actionBinding}
              newTaskInputRef={newTaskInputRef}
            />
          </motion.div>
        </div>

        <CheckoutFooter
          {...checkout.footerProps}
          actionBinding={actionBinding}
          isLocked={isLocked}
          invoiceWarning={<InvoiceOverrunWarning orderId={order.id} canIssueInvoice={checkout.canIssueInvoiceInCheckout} />}
        />
      </motion.div>

      {fitment.modalProps && <FitmentSearchModal {...fitment.modalProps} />}

      <RecordPickerlDialog vehicleId={order.vehicle.id} {...pickerl.dialogProps} />

      <DeleteTaskDialog
        task={taskActions.taskPendingDelete}
        canDelete={taskActions.canDeleteTasks}
        isDeleting={taskActions.isDeletingTask}
        onClose={taskActions.cancelDeleteTask}
        onConfirm={() => void taskActions.confirmDeleteTask()}
      />
    </div>
  );
}

export default WorkshopOrderDetails;
