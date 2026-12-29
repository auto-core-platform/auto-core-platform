import { VehicleNoticeBanner } from "@/components/vehicles/VehicleNoticeBanner";
import { RefreshCw } from "lucide-react";
import { useTranslation } from "react-i18next";
import { useNavigate } from "react-router-dom";
import { guardedNavigation } from "@/lib/navigation-guard";
import { Button } from "@/components/ui/button";
import { TooltipHint } from "@/components/ui/tooltip";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { MechanicTaskDetail } from "@/api/mechanic";
import { CheckInSection } from "./components/CheckInSection";
import { DiagnosticsSection } from "./components/DiagnosticsSection";
import { LaborItemsCard } from "./components/LaborItemsCard";
import { MediaSection } from "./components/MediaSection";
import { NotesConflictDialog } from "./components/NotesConflictDialog";
import { PartsSection } from "./components/PartsSection";
import { TaskCompleteDialog } from "./components/ChecklistCompleteTaskDialog";
import { hasInspectionChecklist } from "./completion-gate";
import { PauseTaskDialog } from "./components/PauseTaskDialog";
import { RequestPartDialog } from "./components/RequestPartDialog";
import { SwitchTaskDialog } from "./components/SwitchTaskDialog";
import { TaskFollowUp } from "./components/TaskFollowUp";
import { TaskHeader } from "./components/TaskHeader";
import { TaskStickyBar } from "./components/TaskStickyBar";
import { TaskTyreLink } from "./components/TaskTyreLink";
import { WorkshopNote } from "./components/WorkshopNote";
import { VehicleInfoCard } from "./components/VehicleInfoCard";
import { GuardedInspectionChecklist } from "./components/GuardedInspectionChecklist";
import { AddPickerlChecklistCard } from "./components/AddPickerlChecklistCard";
import { useDiagnosticsAutosave } from "./hooks/useDiagnosticsAutosave";
import { useMechanicNotesDraft } from "./hooks/useMechanicNotesDraft";
import { useMediaUpload } from "./hooks/useMediaUpload";
import { useReceivePartAction } from "./hooks/useReceivePartAction";
import { useRequestPartForm } from "./hooks/useRequestPartForm";
import { ClockInStartDialog } from "./components/ClockInStartDialog";
import { useTaskLifecycle } from "./hooks/useTaskLifecycle";
import { useVoiceNote } from "./hooks/useVoiceNote";
import { useSubmitMechanicFinding } from "./hooks/useSubmitMechanicFinding";
import { useFindingSendSequence } from "./hooks/useFindingSendSequence";
import { buildTaskHeaderActionState, hasStagedBlocker, getTaskCapabilities } from "./task-capabilities";

type MechanicTaskDetailViewProps = {
  task: MechanicTaskDetail;
  refetch: () => Promise<unknown>;
};

export function MechanicTaskDetailView({
  task,
  refetch,
}: MechanicTaskDetailViewProps) {
  const { t } = useTranslation("workshop");
  const navigate = useNavigate();
  const capabilities = getTaskCapabilities({
    taskStatus: task.taskStatus,
    hasOpenLaborEntry: task.hasOpenLaborEntry,
  });
  // A finished task is read-only: no restoring of old text into it.
  const notesDraft = useMechanicNotesDraft(task.taskId, !capabilities.isDone);
  const diagnostics = useDiagnosticsAutosave({
    taskId: task.taskId,
    initialNotes: task.mechanicNotes,
    draft: notesDraft,
  });
  const voiceNote = useVoiceNote({
    taskId: task.taskId,
    notesValue: diagnostics.notesValue,
    onAcceptDraft: diagnostics.handleNotesChange,
  });
  const mediaUpload = useMediaUpload(task.taskId, task.mediaIds, task.sentMediaIds);
  const lifecycle = useTaskLifecycle({
    taskId: task.taskId,
    refetch,
    runningTask: task.runningTask,
    flushPendingNotes: diagnostics.flushPendingNotes,
    onCompleted: notesDraft.clear,
  });
  const partRequest = useRequestPartForm(task.taskId);
  const partReceive = useReceivePartAction(task.taskId);
  const submitFinding = useSubmitMechanicFinding({
    taskId: task.taskId,
    disabled: capabilities.isDone,
    hasNotes: diagnostics.notesValue.trim().length > 0,
    notesValue: diagnostics.notesValue,
    serverFinding: task.latestFinding
      ? {
          text: task.latestFinding.text,
          sentAt: task.latestFinding.createdAt,
          status: task.latestFinding.status,
          reason: task.latestFinding.reason,
          customerApproved: task.latestFinding.customerApproved,
        }
      : null,
    refetchTask: refetch,
    mediaIds: mediaUpload.findingMediaIds,
    attachedIds: mediaUpload.attachedMediaIds,
    uploading: mediaUpload.unfinished,
    onSent: mediaUpload.markSent,
    flushAndSaveNotes: diagnostics.flushAndSaveNotes,
  });

  const dialogSend = useFindingSendSequence({
    reportText: submitFinding.reportText,
    sendPending: submitFinding.submitFindingPending,
    finishTask: lifecycle.handleComplete,
  });

  const actionState = buildTaskHeaderActionState(capabilities, lifecycle, task.blockedByParts, hasStagedBlocker(task.lineItems));
  const actionHandlers = {
    onStart: () => void lifecycle.handleStart(),
    onOpenPause: () => lifecycle.setPauseDialogOpen(true),
    onComplete: () => lifecycle.setCompleteDialogOpen(true),
  };

  const hasChecklist = hasInspectionChecklist(task);

  const laborItems = task.lineItems.filter(
    (lineItem) => lineItem.type === "LABOR",
  );
  const partItems = task.lineItems.filter(
    (lineItem) => lineItem.type === "PART",
  );

  return (
    // The bottom padding keeps the last controls clear of the sticky task bar (AUT-3211).
    <div className="w-full max-w-3xl mx-auto p-4 pb-20 sm:p-6 sm:pb-20 space-y-6">
      <TaskHeader
        task={task}
        isDone={capabilities.isDone}
        onBack={() => guardedNavigation(() => navigate("/mechanic/queue"))}
        actionState={actionState}
        actionHandlers={actionHandlers}
      />

      <TaskFollowUp
        taskId={task.taskId}
        orderId={task.orderId}
        justCompleted={lifecycle.justCompleted}
      />

      <TaskTyreLink orderId={task.orderId} taskId={task.taskId} />

      <VehicleInfoCard task={task} />

      <VehicleNoticeBanner vehicleId={task.vehicle.id} />

      <CheckInSection taskId={task.taskId} />

      <AddPickerlChecklistCard task={task} readOnly={capabilities.isDone} />

      <GuardedInspectionChecklist
        taskId={task.taskId}
        hasChecklist={hasChecklist}
        readOnly={capabilities.isDone}
        fileCount={mediaUpload.waitingCount}
        noteState={diagnostics.saveState}
      />

      <WorkshopNote note={task.workshopNote} />

      {task.reportedComplaint && (
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">{t("mechanic.taskDetail.complaint.title")}</CardTitle>
          </CardHeader>
          <CardContent>
            <p className="text-sm leading-relaxed">{task.reportedComplaint}</p>
          </CardContent>
        </Card>
      )}

      <DiagnosticsSection
        mediaSlot={
          capabilities.isDone ? null : (
            <MediaSection
          tiles={mediaUpload.tiles}
          locked={submitFinding.submitFindingPending || mediaUpload.removing}
          loadFailed={mediaUpload.loadFailed}
          onReload={mediaUpload.reloadMedia}
          onRemove={(key) => void mediaUpload.removeMedia(key)}
          onRetry={mediaUpload.retryUpload}
          attachedCount={mediaUpload.attachedMediaIds.length}
          sentCount={mediaUpload.sentCount}
          waitingCount={mediaUpload.waitingCount}
          uploadState={mediaUpload.uploadState}
          fileInputRef={mediaUpload.fileInputRef}
          photoInputRef={mediaUpload.photoInputRef}
          onPickFile={() => mediaUpload.fileInputRef.current?.click()}
          onPickPhoto={() => mediaUpload.photoInputRef.current?.click()}
          onFilesSelected={(files) => void mediaUpload.handleFilesSelected(files)}
        />
          )
        }
        notesValue={diagnostics.notesValue}
        saveState={diagnostics.saveState}
        disabled={capabilities.isDone}
        onNotesChange={diagnostics.handleNotesChange}
        onRetrySave={() => void diagnostics.flushPendingNotes()}
        voiceNoteState={voiceNote.voiceNoteState}
        voiceDraftValue={voiceNote.voiceDraftValue}
        voiceNoteError={voiceNote.voiceNoteError}
        onStartVoiceNote={() => void voiceNote.startVoiceNoteRecording()}
        onStopVoiceNote={voiceNote.stopVoiceNoteRecording}
        onVoiceDraftChange={voiceNote.setVoiceDraftValue}
        onAcceptVoiceDraft={voiceNote.handleAcceptVoiceDraft}
        onDiscardVoiceDraft={voiceNote.handleDiscardVoiceDraft}
        finding={{
          canSubmit: submitFinding.canSubmitFinding,
          blockedReason: submitFinding.blockedReason,
          pending: submitFinding.submitFindingPending,
          sent: submitFinding.sentFinding,
          onSubmit: () => void submitFinding.submitFinding(),
          safety: submitFinding.safety,
        }}
      />

      <NotesConflictDialog
        conflict={diagnostics.notesConflict}
        mine={diagnostics.notesValue}
        onResolve={diagnostics.resolveConflict}
      />

      <LaborItemsCard laborItems={laborItems} />

      <PartsSection
        partItems={partItems}
        stagingToteCode={task.stagingToteCode}
        isDone={capabilities.isDone}
        blockedByParts={task.blockedByParts}
        onRequestPart={partRequest.openRequestPart}
        onReceivePart={(lineItemId) => void partReceive.handleReceive(lineItemId)}
        receivingLineId={partReceive.receivingLineId}
        onReceiveAll={() => void partReceive.handleReceiveAll()}
        receivingAll={partReceive.receivingAll}
        onCancelRequest={(lineItemId) => void partReceive.handleCancelRequest(lineItemId)}
        cancelingLineId={partReceive.cancelingLineId}
      />

      <div className="flex justify-center">
        <TooltipHint hint={t("mechanic.taskDetail.refreshTask")}>
          <Button
            variant="ghost"
            onClick={() => void refetch()}
            aria-label={t("mechanic.taskDetail.refreshTask")}
            className="min-h-11 min-w-11 px-0 text-muted-foreground"
          >
            <RefreshCw className="h-4 w-4" aria-hidden="true" />
          </Button>
        </TooltipHint>
      </div>

      <SwitchTaskDialog
        open={lifecycle.switchDialogOpen}
        selectedReason={lifecycle.selectedSwitchReason}
        runningTask={task.runningTask}
        retrying={lifecycle.switchRetrying}
        pending={lifecycle.pending.switch}
        onOpenChange={lifecycle.setSwitchDialogOpen}
        onSelectReason={lifecycle.setSelectedSwitchReason}
        onConfirm={() => void lifecycle.handleSwitchConfirm()}
      />

      <ClockInStartDialog
        open={lifecycle.clockInStartOpen}
        pending={lifecycle.pending.start}
        savingNotes={lifecycle.savingNotes}
        onOpenChange={lifecycle.setClockInStartOpen}
        onConfirm={() => void lifecycle.handleClockInStart()}
      />

      <TaskCompleteDialog
        hasChecklist={hasChecklist}
        open={lifecycle.completeDialogOpen}
        pending={lifecycle.pending.complete}
        savingNotes={lifecycle.savingNotes}
        onOpenChange={lifecycle.setCompleteDialogOpen}
        onConfirm={() => void lifecycle.handleComplete()}
        taskId={task.taskId}
        notesValue={diagnostics.notesValue}
        sentText={submitFinding.sentText}
        reportPending={dialogSend.busy}
        uploading={mediaUpload.unfinished}
        onReport={dialogSend.report}
        unsentFileCount={mediaUpload.attachedMediaIds.length}
        onSendAndFinish={dialogSend.sendAndFinish}
      />

      <PauseTaskDialog
        open={lifecycle.pauseDialogOpen}
        pending={lifecycle.pending.pause}
        savingNotes={lifecycle.savingNotes}
        onOpenChange={lifecycle.setPauseDialogOpen}
        onConfirm={(reason, note) => void lifecycle.handlePauseConfirm(reason, note)}
      />

      <TaskStickyBar
        task={task}
        isDone={capabilities.isDone}
        actionState={actionState}
        actionHandlers={actionHandlers}
      />

      <RequestPartDialog
        open={partRequest.requestPartOpen}
        partForm={partRequest.partForm}
        partFormErrors={partRequest.partFormErrors}
        pending={partRequest.requestPart.isPending}
        onOpenChange={partRequest.setRequestPartOpen}
        taskId={task.taskId}
        onFormChange={partRequest.updatePartForm}
        onSubmit={() => void partRequest.handleRequestPartSubmit()}
      />
    </div>
  );
}
