import { createElement, Fragment, type ReactElement } from "react";
import type { WorkshopEstimateVersionSummary } from "@/api/workshop-estimates";
import { requestEntityActionConfirm } from "@/features/actions/action-confirm-host";

export interface EstimateApprovalPrompt {
  orderId: string;
  estimateNumber: string;
  /** Status of the newest version, or null when the estimate could not be read. */
  status: string | null;
  /** The newest version when it is SENT, i.e. the one whose decision can be recorded now. */
  recordableVersion: WorkshopEstimateVersionSummary | null;
  /** Repeats the blocked step: with the advisor's reason, or without one once the approval is recorded. */
  resume: (reason?: string) => Promise<void>;
}

export interface EstimateApprovalState {
  prompt: EstimateApprovalPrompt | null;
  /** The warning, loaded on demand before the first question is shown. */
  dialog: ReactElement | null;
  recording: boolean;
  busy: boolean;
}

export interface EstimateApprovalRequest {
  orderId: string;
  estimateNumber: string;
  resume: EstimateApprovalPrompt["resume"];
}

/** What a step that completes or invoices an order calls to ask about an unapproved estimate (AUT-2023). */
export interface EstimateApprovalGate {
  /**
   * Asks before the request is sent, from the estimate of the order. Resolves true when the question is shown (the
   * caller stops and waits for `resume`).
   */
  intercept: (
    orderId: string,
    resume: EstimateApprovalPrompt["resume"],
  ) => Promise<boolean>;
  /** The server refused with 409: show the question for that order. */
  request: (input: EstimateApprovalRequest) => Promise<void>;
}

// The state lives outside React; the app shell's confirm host shows the dialog while a question is open.
let state: EstimateApprovalState = {
  prompt: null,
  dialog: null,
  recording: false,
  busy: false,
};
const listeners = new Set<() => void>();

export function getEstimateApprovalState(): EstimateApprovalState {
  return state;
}

export function subscribeEstimateApproval(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The confirm host of the app shell renders the dialog; an empty fragment takes it away again. */
function showInShell(dialog: ReactElement | null): void {
  requestEntityActionConfirm({
    title: "",
    description: "",
    onConfirm: () => undefined,
    element: dialog ?? createElement(Fragment),
  });
}

export function setEstimateApprovalState(
  patch: Partial<EstimateApprovalState>,
): void {
  const wasOpen = state.prompt !== null;
  state = Object.assign({}, state, patch);
  if (state.prompt || wasOpen) showInShell(state.prompt ? state.dialog : null);
  listeners.forEach((listener) => listener());
}
