import {
  fetchWorkshopOrderEstimate,
  type WorkshopEstimate,
} from "@/api/workshop-estimates";
import { fetchLatestWorkshopOrder } from "@/api/workshop/orders";
import {
  getEstimateApprovalState,
  setEstimateApprovalState,
  type EstimateApprovalPrompt,
  type EstimateApprovalRequest,
} from "./estimate-approval-store";

/** Orders the advisor already continued for with a reason; the backend does not ask again for them. */
const acknowledgedOrders = new Set<string>();

/** The estimate that stands in the way: one that exists and has no approved version. */
export function unapprovedEstimate(
  estimate: WorkshopEstimate | null,
): WorkshopEstimate | null {
  const versions = estimate?.versions ?? [];
  if (!estimate || versions.length === 0) return null;
  return versions.some((version) => version.status === "APPROVED")
    ? null
    : estimate;
}

function promptFor(
  orderId: string,
  estimateNumber: string,
  estimate: WorkshopEstimate | null,
  resume: EstimateApprovalPrompt["resume"],
): EstimateApprovalPrompt {
  const latest = estimate?.versions?.at(-1) ?? null;
  return {
    orderId,
    estimateNumber: estimate?.estimate_number ?? estimateNumber,
    status: latest?.status ?? null,
    recordableVersion: latest?.status === "SENT" ? latest : null,
    resume,
  };
}

async function loadEstimate(orderId: string): Promise<WorkshopEstimate | null> {
  try {
    return await fetchWorkshopOrderEstimate(orderId);
  } catch {
    return null;
  }
}

/** AUT-3894: the server takes the intake approval limit as approval, so there is nothing to ask. */
async function isCoveredByLimit(orderId: string): Promise<boolean> {
  try {
    const order = await fetchLatestWorkshopOrder(orderId);
    return order.approvalLimitCheck?.covers_approval === true;
  } catch {
    return false;
  }
}

export async function requestEstimate(
  input: EstimateApprovalRequest,
): Promise<void> {
  const estimate = await loadEstimate(input.orderId);
  setEstimateApprovalState({
    prompt: promptFor(
      input.orderId,
      input.estimateNumber,
      estimate,
      input.resume,
    ),
  });
}

export async function interceptEstimate(
  orderId: string,
  resume: EstimateApprovalPrompt["resume"],
): Promise<boolean> {
  if (acknowledgedOrders.has(orderId)) return false;
  const estimate = unapprovedEstimate(await loadEstimate(orderId));
  if (!estimate || (await isCoveredByLimit(orderId))) return false;
  setEstimateApprovalState({
    prompt: promptFor(orderId, estimate.estimate_number, estimate, resume),
  });
  return true;
}

export function dismissEstimateApproval(): void {
  setEstimateApprovalState({ prompt: null, recording: false });
}

export async function proceedWithoutApproval(reason: string): Promise<void> {
  const { prompt } = getEstimateApprovalState();
  if (!prompt) return;
  setEstimateApprovalState({ busy: true });
  try {
    await prompt.resume(reason);
    acknowledgedOrders.add(prompt.orderId);
    setEstimateApprovalState({ prompt: null });
  } finally {
    setEstimateApprovalState({ busy: false });
  }
}

/** The approval was recorded in the decision dialog: the blocked step runs again, now without a reason. */
export async function approvalRecorded(): Promise<void> {
  const { prompt } = getEstimateApprovalState();
  setEstimateApprovalState({ prompt: null, recording: false });
  await prompt?.resume();
}

export function startRecordingApproval(): void {
  setEstimateApprovalState({ recording: true });
}

export function cancelRecordingApproval(): void {
  setEstimateApprovalState({ recording: false });
}

