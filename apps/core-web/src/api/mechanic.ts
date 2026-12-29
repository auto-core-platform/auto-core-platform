import { useCallback } from "react";
import { i18n } from '@/lib/i18n'
import { keepPreviousData, useMutation, useQuery, useQueryClient, type QueryClient } from "@tanstack/react-query";
import { DETAIL_PREFETCH_GC_MS } from "@/lib/intent-prefetch";
import {
  applyChecklistEdits,
  revertChecklistEdits,
  type ChecklistItemEdit,
} from "@/api/inspection-checklist-patch";
import { optimisticMutationOptions } from "@/lib/optimistic-mutation";
import type { components } from "./generated/openapi";
import { fetchWithAuth } from "./client";
import { isNetworkError } from "./network-error";
import { OfflineWriteError } from "./offline-write-error";
import { createHttpError, throwHttpError } from "@/lib/error-utils";

export type MechanicQueueItem = components["schemas"]["MechanicQueueItemDto"];
export type MechanicQueueResponse =
  components["schemas"]["MechanicQueueResponseDto"];
export type MechanicTaskDetail = components["schemas"]["MechanicTaskDetailDto"];
export type SwitchTaskPayload = components["schemas"]["SwitchTaskDto"];
export type PauseTaskPayload = components["schemas"]["PauseTaskDto"];
export type SaveDiagnosticsPayload =
  components["schemas"]["SaveDiagnosticsDto"];
export type SaveDiagnosticsResponse =
  components["schemas"]["SaveDiagnosticsResponseDto"];
export type RequestPartPayload = components["schemas"]["RequestPartDto"];
export type MechanicPartSuggestion =
  components["schemas"]["MechanicPartSuggestionDto"];
export type RequestPartResponse =
  components["schemas"]["RequestPartResponseDto"];
export type RequestMediaUploadPayload =
  components["schemas"]["RequestMediaUploadDto"];
export type MediaUploadPolicy = components["schemas"]["MediaUploadPolicyDto"];
export type CreateMediaPayload = components["schemas"]["CreateMediaDto"];
export type WorkshopMedia = components["schemas"]["WorkshopMediaDto"];
export type MechanicTaskMedia = components["schemas"]["MechanicTaskMediaDto"];
export type VoiceNoteDraftResponse =
  components["schemas"]["VoiceNoteDraftResponseDto"];
export type MechanicTaskChecklist =
  components["schemas"]["WorkshopInspectionResponseDto"];

const voiceNoteExtensionByMimeType: Record<string, string> = {
  "audio/webm": "webm",
  "audio/mp4": "m4a",
  "audio/mpeg": "mp3",
  "audio/wav": "wav",
  "audio/ogg": "ogg",
};

function getVoiceNoteFilename(audio: File | Blob): string {
  if (
    typeof File !== "undefined" &&
    audio instanceof File &&
    audio.name &&
    audio.name !== "blob"
  ) {
    return audio.name;
  }

  const extension = voiceNoteExtensionByMimeType[audio.type] ?? "bin";
  return `voice-note.${extension}`;
}

export const mechanicQueueKeys = {
  all: ["mechanic"] as const,
  queue: () => [...mechanicQueueKeys.all, "queue"] as const,
  taskDetail: (taskId: string) =>
    [...mechanicQueueKeys.all, "task", taskId] as const,
  partSuggestions: (taskId: string, query: string) =>
    [...mechanicQueueKeys.all, "task", taskId, "part-suggestions", query] as const,
  taskMedia: (taskId: string, mediaIds: string[]) =>
    [...mechanicQueueKeys.all, "task", taskId, "media", mediaIds] as const,
  taskChecklist: (taskId: string) =>
    [...mechanicQueueKeys.all, "task", taskId, "checklist"] as const,
  vehicleFile: (taskId: string) =>
    [...mechanicQueueKeys.all, "task", taskId, "vehicle-file"] as const,
  checkIn: (taskId: string) =>
    [...mechanicQueueKeys.all, "task", taskId, "check-in"] as const,
};

type MechanicTaskStatus = MechanicQueueItem["taskStatus"];

const mechanicQueueLifecycleMutationKey = [
  ...mechanicQueueKeys.queue(),
  "lifecycle",
] as const;

function patchMechanicQueueStatus(
  response: MechanicQueueResponse,
  taskId: string,
  taskStatus: MechanicTaskStatus,
): MechanicQueueResponse {
  return {
    ...response,
    data: response.data.map((item) =>
      item.taskId === taskId ? { ...item, taskStatus } : item,
    ),
  };
}

function patchMechanicTaskDetailStatus(
  detail: MechanicTaskDetail,
  taskStatus: MechanicTaskStatus,
): MechanicTaskDetail {
  return { ...detail, taskStatus };
}

function pauseReasonToTaskStatus(
  reason: PauseTaskPayload["pauseReason"],
): MechanicTaskStatus {
  if (reason === "WAITING_PARTS") return "WAITING_PARTS";
  if (reason === "WAITING_CUSTOMER") return "WAITING_CUSTOMER";
  return "PAUSED";
}

function mechanicTaskDetailExtraCache<TVariables extends { taskId: string }>(
  resolveStatus: (variables: TVariables) => MechanicTaskStatus,
) {
  return {
    queryKey: ({ taskId }: TVariables) => mechanicQueueKeys.taskDetail(taskId),
    apply: (cache: unknown, variables: TVariables) =>
      cache === undefined
        ? cache
        : patchMechanicTaskDetailStatus(
            cache as MechanicTaskDetail,
            resolveStatus(variables),
          ),
    // Restore the status only: a notes edit on the same detail may still be pending.
    revert: (cache: unknown, _variables: unknown, snapshot: unknown) =>
      patchMechanicTaskDetailStatus(
        cache as MechanicTaskDetail,
        (snapshot as MechanicTaskDetail).taskStatus,
      ),
  };
}

function revertMechanicQueueTaskStatus(
  cache: MechanicQueueResponse,
  taskId: string,
  snapshot: MechanicQueueResponse,
) {
  const previous = snapshot.data.find((item) => item.taskId === taskId);
  return previous ? patchMechanicQueueStatus(cache, taskId, previous.taskStatus) : cache;
}

function mechanicQueueLifecycleOptimistic<TVariables extends { taskId: string }>(
  resolveStatus: (variables: TVariables) => MechanicTaskStatus,
) {
  return optimisticMutationOptions<MechanicQueueResponse, TVariables>({
    queryKey: mechanicQueueKeys.queue(),
    mutationKey: mechanicQueueLifecycleMutationKey,
    entityId: ({ taskId }) => taskId,
    apply: (cache, variables) =>
      patchMechanicQueueStatus(cache, variables.taskId, resolveStatus(variables)),
    revert: (cache, { taskId }, snapshot) => revertMechanicQueueTaskStatus(cache, taskId, snapshot),
    extraCaches: [mechanicTaskDetailExtraCache(resolveStatus)],
  });
}

export function useMechanicTaskChecklist(taskId: string) {
  return useQuery<MechanicTaskChecklist>({
    queryKey: mechanicQueueKeys.taskChecklist(taskId),
    queryFn: async () => {
      const response = await fetchWithAuth(
        `/api/mechanic/tasks/${encodeURIComponent(taskId)}/checklist`,
      );
      if (!response.ok)
        await throwHttpError(response, i18n.t('common:apiErrors.workshop.mechanic.loadChecklistFailed'));
      return response.json() as Promise<MechanicTaskChecklist>;
    },
    enabled: Boolean(taskId),
  });
}

/** AUT-3204: adds the §57a checklist to a task that has none. */
export function useAddMechanicTaskChecklist() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...mechanicQueueKeys.all, "task", "checklist", "add"],
    mutationFn: async (taskId: string) => {
      const response = await fetchWithAuth(
        `/api/mechanic/tasks/${encodeURIComponent(taskId)}/checklist`,
        { method: "POST" },
      );
      if (!response.ok)
        await throwHttpError(response, i18n.t('common:apiErrors.workshop.mechanic.saveChecklistFailed'));
    },
    // Covers the task detail and the checklist below it.
    onSuccess: (_result, taskId) =>
      queryClient.invalidateQueries({ queryKey: mechanicQueueKeys.taskDetail(taskId) }),
  });
}

type UpdateMechanicTaskChecklistVariables = {
  taskId: string;
  items: ChecklistItemEdit[];
};

export const mechanicChecklistUpdateKey = [...mechanicQueueKeys.all, "task", "checklist", "update"] as const;

const updateMechanicTaskChecklistOptimistic = optimisticMutationOptions<
  MechanicTaskChecklist,
  UpdateMechanicTaskChecklistVariables
>({
  // Starts with [mechanic] rather than the query key: realtime invalidates that root, so echo deferral still works.
  mutationKey: mechanicChecklistUpdateKey,
  queryKey: ({ taskId }) => mechanicQueueKeys.taskChecklist(taskId),
  entityId: ({ items }) => items.map((item) => item.id).join(","),
  apply: (checklist, { items }) => applyChecklistEdits(checklist, items),
  revert: (checklist, { items }, snapshot) =>
    revertChecklistEdits(checklist, items, snapshot),
});

export function useUpdateMechanicTaskChecklist() {
  return useMutation({
    ...updateMechanicTaskChecklistOptimistic,
    mutationFn: async (payload: UpdateMechanicTaskChecklistVariables) => {
      const response = await fetchWithAuth(
        `/api/mechanic/tasks/${encodeURIComponent(payload.taskId)}/checklist`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ items: payload.items }),
        },
      );
      if (!response.ok)
        await throwHttpError(response, i18n.t('common:apiErrors.workshop.mechanic.saveChecklistFailed'));
      return response.json() as Promise<MechanicTaskChecklist>;
    },
  });
}


export function useMechanicQueue(options?: { enabled?: boolean }) {
  return useQuery<MechanicQueueResponse>({
    enabled: options?.enabled ?? true,
    queryKey: mechanicQueueKeys.queue(),
    queryFn: async () => {
      const response = await fetchWithAuth("/api/mechanic/queue");
      if (!response.ok) {
        await throwHttpError(response, i18n.t('common:apiErrors.workshop.mechanic.loadQueueFailed'));
      }
      return response.json() as Promise<MechanicQueueResponse>;
    },
  });
}

export const MECHANIC_TASK_DETAIL_STALE_MS = 30_000;

export function mechanicTaskDetailQueryOptions(taskId: string) {
  return {
    queryKey: mechanicQueueKeys.taskDetail(taskId),
    queryFn: async () => {
      const response = await fetchWithAuth(
        `/api/mechanic/tasks/${encodeURIComponent(taskId)}`,
      );
      if (!response.ok) {
        // With the status: a 404 means the task was moved or cancelled while the page was open (AUT-3186).
        await throwHttpError(response, i18n.t('common:apiErrors.workshop.mechanic.taskDetailLoadFailed'));
      }
      return response.json() as Promise<MechanicTaskDetail>;
    },
    staleTime: MECHANIC_TASK_DETAIL_STALE_MS,
    gcTime: DETAIL_PREFETCH_GC_MS,
  };
}

export type MechanicVehicleFile = components["schemas"]["MechanicVehicleFileDto"];

/** AUT-3641: technical data and last visits; loaded once the mechanic opens the section. */
export function useMechanicVehicleFile(taskId: string) {
  return useQuery<MechanicVehicleFile>({
    queryKey: mechanicQueueKeys.vehicleFile(taskId),
    queryFn: async () => {
      const response = await fetchWithAuth(
        `/api/mechanic/tasks/${encodeURIComponent(taskId)}/vehicle-file`,
      );
      if (!response.ok) {
        await throwHttpError(response, i18n.t("workshop:mechanic.taskDetail.vehicleFile.loadFailed"));
      }
      return response.json() as Promise<MechanicVehicleFile>;
    },
  });
}

export type MechanicCheckIn = components["schemas"]["MechanicCheckInDto"];

/** AUT-3936: the vehicle state recorded at check-in; null until it is completed. */
export function useMechanicCheckIn(taskId: string) {
  return useQuery<MechanicCheckIn | null>({
    queryKey: mechanicQueueKeys.checkIn(taskId),
    queryFn: async () => {
      const response = await fetchWithAuth(
        `/api/mechanic/tasks/${encodeURIComponent(taskId)}/check-in`,
      );
      if (!response.ok) {
        await throwHttpError(response, i18n.t("workshop:mechanic.taskDetail.checkIn.loadFailed"));
      }
      const body = (await response.json()) as components["schemas"]["MechanicCheckInResponseDto"];
      return body.checkIn ?? null;
    },
  });
}

export function useMechanicTaskDetail(taskId: string) {
  return useQuery<MechanicTaskDetail>({
    ...mechanicTaskDetailQueryOptions(taskId),
    enabled: !!taskId,
  });
}

/** AUT-2999: offline fails at once with a plain "not saved" text; nothing is queued for the reconnect. */
async function fetchMechanicWrite(input: string, init: Parameters<typeof fetchWithAuth>[1]): Promise<Response> {
  try {
    return await fetchWithAuth(input, init);
  } catch (error) {
    if (isNetworkError(error)) throw new OfflineWriteError(i18n.t("errors:generic.offline"));
    throw error;
  }
}

const startTaskOptimistic = mechanicQueueLifecycleOptimistic(() => "IN_PROGRESS");

export function useStartTask() {
  return useMutation({
    networkMode: "always",
    retry: false,
    ...startTaskOptimistic,
    mutationFn: async ({ taskId, clockIn }: { taskId: string; clockIn?: boolean }) => {
      // AUT-1492: clockIn also books "Kommen" in the same request when the mechanic is not clocked in.
      const response = await fetchMechanicWrite(
        `/api/mechanic/tasks/${encodeURIComponent(taskId)}/start`,
        clockIn
          ? {
              method: "POST",
              headers: { "Content-Type": "application/json" },
              body: JSON.stringify({ clockIn: true }),
            }
          : { method: "POST" },
      );
      if (!response.ok) {
        return throwHttpError(response, i18n.t('common:apiErrors.workshop.mechanic.startTaskFailed'));
      }
      return response.json() as Promise<MechanicTaskDetail>;
    },
  });
}

const switchTaskOptimistic = mechanicQueueLifecycleOptimistic<{
  taskId: string;
  payload: SwitchTaskPayload;
}>(() => "IN_PROGRESS");

export function useSwitchTask() {
  return useMutation({
    networkMode: "always",
    retry: false,
    ...switchTaskOptimistic,
    mutationFn: async ({
      taskId,
      payload,
    }: {
      taskId: string;
      payload: SwitchTaskPayload;
    }) => {
      const response = await fetchMechanicWrite(
        `/api/mechanic/tasks/${encodeURIComponent(taskId)}/switch`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      if (!response.ok) {
        // Expose HTTP status so callers can implement 409 → start fallback
        return throwHttpError(response, i18n.t('common:apiErrors.workshop.mechanic.switchTaskFailed'));
      }
      return response.json() as Promise<MechanicTaskDetail>;
    },
  });
}

const pauseTaskOptimistic = mechanicQueueLifecycleOptimistic<
  { taskId: string; payload: PauseTaskPayload }
>(({ payload }) => pauseReasonToTaskStatus(payload.pauseReason));

export function usePauseTask() {
  return useMutation({
    networkMode: "always",
    retry: false,
    ...pauseTaskOptimistic,
    mutationFn: async ({
      taskId,
      payload,
    }: {
      taskId: string;
      payload: PauseTaskPayload;
    }) => {
      const response = await fetchMechanicWrite(
        `/api/mechanic/tasks/${encodeURIComponent(taskId)}/pause`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      if (!response.ok) {
        return throwHttpError(response, i18n.t('common:apiErrors.workshop.mechanic.pauseTaskFailed'));
      }
      return response.json() as Promise<MechanicTaskDetail>;
    },
  });
}

const completeTaskOptimistic = mechanicQueueLifecycleOptimistic(() => "DONE");

export function useCompleteTask() {
  return useMutation({
    networkMode: "always",
    retry: false,
    ...completeTaskOptimistic,
    mutationFn: async ({ taskId }: { taskId: string }) => {
      const response = await fetchMechanicWrite(
        `/api/mechanic/tasks/${encodeURIComponent(taskId)}/complete`,
        { method: "POST" },
      );
      if (!response.ok) {
        return throwHttpError(response, i18n.t('common:apiErrors.workshop.mechanic.completeTaskFailed'));
      }
      return response.json() as Promise<MechanicTaskDetail>;
    },
  });
}

export type MechanicUndoAction = components["schemas"]["UndoTaskActionDto"]["action"];

/** AUT-3209: takes back the last start (or switch) or completion of a task. */
export async function undoMechanicTaskAction(taskId: string, action: MechanicUndoAction): Promise<void> {
  const response = await fetchMechanicWrite(`/api/mechanic/tasks/${encodeURIComponent(taskId)}/undo`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action }),
  });
  if (!response.ok) {
    await throwHttpError(response, i18n.t("workshop:mechanic.taskDetail.lifecycle.toast.undoFailed"));
  }
}

/** AUT-4382: the notes on the server now, also written into the cached task. */
export function useFetchLatestMechanicNotes() {
  const queryClient = useQueryClient();
  return useCallback(
    async (taskId: string): Promise<string> => {
      const detail = await queryClient.fetchQuery({ ...mechanicTaskDetailQueryOptions(taskId), staleTime: 0 });
      return detail.mechanicNotes ?? "";
    },
    [queryClient],
  );
}

const DIAGNOSTICS_SAVE_TIMEOUT_MS = 15_000;

type SaveDiagnosticsVariables = {
  taskId: string;
  payload: SaveDiagnosticsPayload;
};

function patchMechanicNotes(detail: MechanicTaskDetail, mechanicNotes: string | null) {
  return { ...detail, mechanicNotes };
}

const saveDiagnosticsOptimistic = optimisticMutationOptions<
  MechanicTaskDetail,
  SaveDiagnosticsVariables
>({
  // Starts with [mechanic] rather than the query key (see the checklist hook above).
  mutationKey: [...mechanicQueueKeys.all, "task", "diagnostics"],
  queryKey: ({ taskId }) => mechanicQueueKeys.taskDetail(taskId),
  entityId: ({ taskId }) => taskId,
  // Only the notes are predictable; voice-note acceptance and inspection items settle through the refetch.
  apply: (detail, { payload }) =>
    payload.mechanicNotes === undefined
      ? detail
      : patchMechanicNotes(detail, payload.mechanicNotes),
  revert: (detail, { payload }, snapshot) =>
    payload.mechanicNotes === undefined
      ? detail
      : patchMechanicNotes(detail, snapshot.mechanicNotes ?? null),
});

export function useSaveDiagnostics() {
  return useMutation({
    networkMode: "always",
    retry: false,
    ...saveDiagnosticsOptimistic,
    mutationFn: async ({ taskId, payload }: SaveDiagnosticsVariables) => {
      const response = await fetchMechanicWrite(
        `/api/mechanic/tasks/${encodeURIComponent(taskId)}/diagnostics`,
        {
          method: "PATCH",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
          // Writing the same notes again is harmless, so a hung request may end and be retried (AUT-3187).
          timeoutMs: DIAGNOSTICS_SAVE_TIMEOUT_MS,
        },
      );
      if (!response.ok) {
        return throwHttpError(response, i18n.t('common:apiErrors.workshop.mechanic.saveDiagnosticsFailed'));
      }
      return response.json() as Promise<SaveDiagnosticsResponse>;
    },
  });
}

export type SubmitMechanicFindingPayload = {
  command_id?: string;
  media_ids?: string[];
  voice_note_draft_id?: string;
  summary?: string;
  /** AUT-3197: the mechanic marked the finding as a safety defect. */
  safety_defect?: boolean;
};

export type SubmitMechanicFindingResponse = {
  proposalId: string;
  traceId: string;
  actionType: string;
  status: string;
  createdAt: string;
};

export function useSubmitMechanicFinding() {
  return useMutation({
    // AUT-3198: offline fails at once, so the dialog does not sit there until the network is back.
    networkMode: "always",
    retry: false,
    mutationFn: async ({
      taskId,
      payload,
    }: {
      taskId: string;
      payload: SubmitMechanicFindingPayload;
    }) => {
      const response = await fetchMechanicWrite(
        `/api/mechanic/tasks/${encodeURIComponent(taskId)}/findings`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      if (!response.ok) {
        return throwHttpError(response, i18n.t('common:apiErrors.workshop.mechanic.submitFindingFailed'));
      }
      return response.json() as Promise<SubmitMechanicFindingResponse>;
    },
  });
}

export function useMechanicPartSuggestions(taskId: string, query: string) {
  const trimmed = query.trim();
  return useQuery({
    queryKey: mechanicQueueKeys.partSuggestions(taskId, trimmed),
    queryFn: async () => {
      const response = await fetchWithAuth(
        `/api/mechanic/tasks/${encodeURIComponent(taskId)}/part-suggestions?q=${encodeURIComponent(trimmed)}`,
      );
      if (!response.ok) {
        return throwHttpError(response, i18n.t('common:apiErrors.workshop.mechanic.requestPartFailed'));
      }
      const body = (await response.json()) as { data: MechanicPartSuggestion[] };
      return body.data;
    },
    enabled: !!taskId && trimmed.length >= 2,
    staleTime: 30_000,
  });
}

export function useRequestPart() {
  const queryClient = useQueryClient();
  return useMutation({
    // AUT-3198: offline fails at once, so the dialog does not sit there until the network is back.
    networkMode: "always",
    retry: false,
    mutationFn: async ({
      taskId,
      payload,
    }: {
      taskId: string;
      payload: RequestPartPayload;
    }) => {
      const response = await fetchMechanicWrite(
        `/api/mechanic/tasks/${encodeURIComponent(taskId)}/parts`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      if (!response.ok) {
        return throwHttpError(response, i18n.t('common:apiErrors.workshop.mechanic.requestPartFailed'));
      }
      return response.json() as Promise<RequestPartResponse>;
    },
    onSuccess: (_data, { taskId }) => {
      void queryClient.invalidateQueries({
        queryKey: mechanicQueueKeys.taskDetail(taskId),
      });
    },
  });
}

type PartLineActionInput = { taskId: string; lineItemId: string };

/** POST to a part-line action of the task (`receive`, `cancel`); the answer is the refreshed task detail. */
async function postPartLineAction(
  action: "receive" | "cancel",
  { taskId, lineItemId }: PartLineActionInput,
  failedMessage: string,
) {
  return postPartAction(
    `/api/mechanic/tasks/${encodeURIComponent(taskId)}/parts/${encodeURIComponent(lineItemId)}/${action}`,
    failedMessage,
  );
}

async function postPartAction(path: string, failedMessage: string) {
  const response = await fetchWithAuth(path, { method: "POST" });
  if (!response.ok) {
    return throwHttpError(response, failedMessage);
  }
  return response.json() as Promise<MechanicTaskDetail>;
}

function applyPartLineDetail(queryClient: QueryClient, taskId: string, detail: MechanicTaskDetail) {
  queryClient.setQueryData(mechanicQueueKeys.taskDetail(taskId), detail);
  void queryClient.invalidateQueries({ queryKey: mechanicQueueKeys.queue() });
}

export function useCancelPartRequest() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...mechanicQueueKeys.all, "task", "part", "cancel"],
    mutationFn: (input: PartLineActionInput) =>
      postPartLineAction("cancel", input, i18n.t('workshop:partBlockers.cancelFailed')),
    onSuccess: (detail, { taskId }) => applyPartLineDetail(queryClient, taskId, detail),
  });
}

export function useReceivePart() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...mechanicQueueKeys.all, "task", "part", "receive"],
    mutationFn: (input: PartLineActionInput) =>
      postPartLineAction(
        "receive",
        input,
        i18n.t('common:apiErrors.workshop.mechanic.receivePartFailed'),
      ),
    onSuccess: (detail, { taskId }) => applyPartLineDetail(queryClient, taskId, detail),
  });
}

/** AUT-2308: one request books every staged part line of the task ("Alle Teile erhalten"). */
export function useReceiveAllParts() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...mechanicQueueKeys.all, "task", "part", "receive-all"],
    mutationFn: ({ taskId }: { taskId: string }) =>
      postPartAction(
        `/api/mechanic/tasks/${encodeURIComponent(taskId)}/parts-receive-all`,
        i18n.t('common:apiErrors.workshop.mechanic.receivePartFailed'),
      ),
    onSuccess: (detail, { taskId }) => applyPartLineDetail(queryClient, taskId, detail),
  });
}

export function useCreateMediaUploadPolicy() {
  return useMutation({
    networkMode: "always",
    retry: false,
    mutationFn: async ({
      taskId,
      payload,
    }: {
      taskId: string;
      payload: RequestMediaUploadPayload;
    }) => {
      const response = await fetchMechanicWrite(
        `/api/mechanic/tasks/${encodeURIComponent(taskId)}/media/uploads`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      if (!response.ok) {
        return throwHttpError(response, i18n.t('common:apiErrors.workshop.mechanic.getUploadPolicyFailed'));
      }
      return response.json() as Promise<MediaUploadPolicy>;
    },
  });
}

export function useSaveMediaMetadata() {
  return useMutation({
    networkMode: "always",
    retry: false,
    mutationFn: async ({
      taskId,
      payload,
    }: {
      taskId: string;
      payload: CreateMediaPayload;
    }) => {
      const response = await fetchMechanicWrite(
        `/api/mechanic/tasks/${encodeURIComponent(taskId)}/media`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        },
      );
      if (!response.ok) {
        return throwHttpError(response, i18n.t('common:apiErrors.workshop.mechanic.saveMediaFailed'));
      }
      return response.json() as Promise<WorkshopMedia>;
    },
  });
}

/** Read URLs are signed for 15 minutes; refresh them before they expire. */
const TASK_MEDIA_REFRESH_MS = 10 * 60 * 1000;

/** AUT-3208: the task photos with read URLs. `mediaIds` are the ids the task detail reports; none means no request. */
export function useMechanicTaskMedia(taskId: string, mediaIds: string[]) {
  return useQuery({
    queryKey: mechanicQueueKeys.taskMedia(taskId, mediaIds),
    enabled: mediaIds.length > 0,
    placeholderData: keepPreviousData,
    staleTime: TASK_MEDIA_REFRESH_MS,
    refetchInterval: TASK_MEDIA_REFRESH_MS,
    queryFn: async () => {
      const response = await fetchWithAuth(`/api/mechanic/tasks/${encodeURIComponent(taskId)}/media`);
      if (!response.ok) {
        await throwHttpError(response, i18n.t('common:apiErrors.workshop.mechanic.loadMediaFailed'));
      }
      const body = (await response.json()) as components["schemas"]["MechanicTaskMediaListDto"];
      return body.data;
    },
  });
}

export function useRemoveTaskMedia() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...mechanicQueueKeys.all, "task", "media", "remove"],
    networkMode: "always",
    retry: false,
    mutationFn: async ({ taskId, mediaId }: { taskId: string; mediaId: string }) => {
      const response = await fetchMechanicWrite(
        `/api/mechanic/tasks/${encodeURIComponent(taskId)}/media/${encodeURIComponent(mediaId)}`,
        { method: "DELETE" },
      );
      if (!response.ok) {
        await throwHttpError(response, i18n.t('common:apiErrors.workshop.mechanic.removeMediaFailed'));
      }
    },
    // The cached detail must not offer the removed id to the next finding.
    onSuccess: (_result, { taskId }) =>
      queryClient.invalidateQueries({ queryKey: mechanicQueueKeys.taskDetail(taskId), exact: true }),
  });
}

/**
 * Uploads a voice-note audio file (`multipart/form-data`) and returns a
 * transcribed/translated diagnostic-note draft (`VoiceNoteDraftResponse`).
 *
 * The draft is **not** persisted automatically.  The mechanic must review it
 * and submit it via `useSaveDiagnostics` (PATCH /diagnostics), which handles
 * task-detail cache invalidation.
 *
 * ADR-0014 §5.3
 */
export function useUploadVoiceNote() {
  return useMutation({
    networkMode: "always",
    retry: false,
    mutationFn: async ({
      taskId,
      audio,
    }: {
      taskId: string;
      audio: File | Blob;
    }) => {
      if (!audio.type) {
        throw createHttpError(
          i18n.t('errors:codes.AUDIO_UNSUPPORTED_TYPE'),
          422,
          { code: 'AUDIO_UNSUPPORTED_TYPE' },
        );
      }
      const form = new FormData();
      form.append("audio", audio, getVoiceNoteFilename(audio));
      const response = await fetchMechanicWrite(
        `/api/mechanic/tasks/${encodeURIComponent(taskId)}/voice-notes`,
        { method: "POST", body: form },
      );
      if (!response.ok) {
        return throwHttpError(response, i18n.t('common:apiErrors.workshop.mechanic.uploadVoiceNoteFailed'));
      }
      return response.json() as Promise<VoiceNoteDraftResponse>;
    },
  });
}
