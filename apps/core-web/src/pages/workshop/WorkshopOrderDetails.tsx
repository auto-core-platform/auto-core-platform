import { OrderPartLinePalette } from "@/features/workshop/OrderPartLinePalette";
import { RefusedLineDraftsProvider } from "@/components/workshop/refused-line-drafts";
import { revealTaskRow } from "./hooks/revealTaskRow";
import { requestPackagePicker } from '@/components/workshop/package-picker-request';
import { useState } from "react";
import { useParams } from "react-router-dom";
import { motion } from "framer-motion";
import { FitmentSearchModal } from "@/components/workshop/FitmentSearchModal";
import { VehicleNoticeBanner } from "@/components/vehicles/VehicleNoticeBanner";
import { VehicleIdentityBanner } from "@/components/workshop/VehicleIdentityBanner";
import { InvoiceOverrunWarning } from "@/components/workshop/InvoiceOverrunWarning";
import { LazyNamespaceContentGate } from "@/features/i18n/LazyNamespaceContentGate";
import { TyreSetsSummary } from "@/features/tyre-storage/TyreSetsSummary";
import type { SwapOrder } from "@/features/tyre-storage/use-tyre-swap";
import { useWorkshopOrder } from "@/api/workshop";
import { useAccess } from "@/access/use-access";
import type { WorkshopOrder } from "@/api/types";
import {
  canManageWorkshopTasks,
  isWorkshopCheckInOpenStatus,
  isWorkshopOrderLockedStatus,
} from "@/features/actions/action-role-predicates";
import { OrderTopBar, CustomerVehicleInfo } from "./components/OrderHeader";
import { OrderAdvisorPanels } from "./components/OrderAdvisorPanels";
import { OrderMeasurementsGroup } from "./components/OrderMeasurementsGroup";
import { OrderOpenLoanerNotice } from "./components/OrderOpenLoanerNotice";
import { OrderLoading, OrderNotFound } from "./components/OrderLoadStates";
import { TaskList } from "./components/TaskList";
import { WorkshopOrderSaveFailures } from "./components/WorkshopOrderSaveFailures";
import { WorkshopOrderUndoNotesAction } from "./components/WorkshopOrderUndoNotesAction";
import { CheckoutFooter } from "./components/CheckoutFooter";
import { DeleteTaskDialog } from "./components/DeleteTaskDialog";
import { IssueInvoiceConfirmDialog } from "./components/IssueInvoiceConfirmDialog";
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
import { useWorkOrderDetailActionBinding } from "./hooks/useWorkOrderDetailActionBinding";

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
  const { data: order, isLoading } = useWorkshopOrder(id);
  useDocumentTitle(order?.order_number);

  if (isLoading) return <OrderLoading />;
  if (!order) return <OrderNotFound />;
  return <WorkshopOrderView order={order} />;
}

function WorkshopOrderView({ order }: { order: WorkshopOrder }) {
  const isLocked = isWorkshopOrderLockedStatus(order.status);
  const access = useAccess();
  const taskWriteBlocked = isLocked || !canManageWorkshopTasks(access);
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
    onReopenTask: (taskId) => {
      setExpandedTaskId(taskId);
      revealTaskRow(taskId);
    },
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

  const { actionBinding, newTaskInputRef } = useWorkOrderDetailActionBinding({
    order,
    access,
    checkout,
    openFitmentSearch: fitment.openFitmentSearch,
    openPackagePicker: (taskId: string) => {
      setExpandedTaskId(taskId);
      requestPackagePicker(taskId);
    },
    requestDeleteTask: taskActions.requestDeleteTask,
  });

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

        <OrderOpenLoanerNotice order={order} />
        <OrderPartLinePalette order={order} isLocked={isLocked} />

        <VehicleNoticeBanner vehicleId={order.vehicle.id} orderId={order.id} />

        <div className="grid grid-cols-1 lg:grid-cols-[minmax(18rem,1fr)_2fr] gap-6 items-start">
          <motion.div
            className="order-2 space-y-6 lg:order-none"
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
              onAssignedTechChange={tech.onAssignedTechChange}
              schedule={schedule}
            />
            <OrderAdvisorPanels order={order} isLocked={isLocked} />
          </motion.div>

          <motion.div
            className="order-1 min-w-0 space-y-6 lg:order-none"
            initial={{ opacity: 0, x: 8 }}
            animate={{
              opacity: 1,
              x: 0,
              transition: { duration: 0.22, ease: "easeOut", delay: 0.04 },
            }}
          >
            <WorkshopOrderSaveFailures order={order} actions={orderActions} />
            <RefusedLineDraftsProvider>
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
              onTaskLineItemsChange={handleTaskLineItemsChange}
              onTaskMechanicNotesChange={(taskId, notes) =>
                void taskActions.changeMechanicNotes(taskId, notes)
              }
              onTaskDelete={taskActions.requestDeleteTask}
              canDeleteTask={taskActions.canDeleteTasks}
              isDeletingTask={taskActions.isDeletingTask}
              onSaveReportedIssue={(value) =>
                void orderActions.saveReportedIssue(value)
              }
              onSavePriority={(value) => void orderActions.savePriority(value)}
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
            </RefusedLineDraftsProvider>
          </motion.div>
        </div>

        <VehicleIdentityBanner vehicleId={order.vehicle.id} />
        <OrderMeasurementsGroup
          orderId={order.id}
          vehicleId={order.vehicle.id}
          tyreSets={<WorkshopOrderTyreSetsEmbed vehicleId={order.vehicle.id} swapOrder={swapOrderOf(order, isLocked)} />}
        />

        <CheckoutFooter
          {...checkout.footerProps}
          actionBinding={actionBinding}
          isLocked={isLocked}
          invoiceWarning={<InvoiceOverrunWarning orderId={order.id} canIssueInvoice={checkout.canIssueInvoiceInCheckout} />}
        />
      </motion.div>

      {fitment.modalProps && <FitmentSearchModal {...fitment.modalProps} />}

      <RecordPickerlDialog vehicleId={order.vehicle.id} {...pickerl.dialogProps} />

      <IssueInvoiceConfirmDialog {...checkout.issueDialogProps} />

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
