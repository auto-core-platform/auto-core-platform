import { createElement } from "react";
import {
  setEstimateApprovalState,
  type EstimateApprovalGate,
} from "./estimate-approval-store";

const loadLogic = () => import("./estimate-approval-logic");

/** The warning loads once a question is open, so neither it nor its logic is part of the startup bundle. */
async function loadDialog(): Promise<void> {
  const { default: Dialog } = await import(
    "@/pages/workshop/components/EstimateNotApprovedDialog"
  );
  setEstimateApprovalState({ dialog: createElement(Dialog) });
}

export const estimateApprovalGate: EstimateApprovalGate = {
  intercept: async (orderId, resume) => {
    const shown = await (await loadLogic()).interceptEstimate(orderId, resume);
    if (shown) await loadDialog();
    return shown;
  },
  request: async (input) => {
    await (await loadLogic()).requestEstimate(input);
    await loadDialog();
  },
};
