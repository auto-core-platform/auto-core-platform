import { createElement } from "react";
import EstimateNotApprovedDialog from "@/pages/workshop/components/EstimateNotApprovedDialog";
import { interceptEstimate, requestEstimate } from "./estimate-approval-logic";
import {
  setEstimateApprovalState,
  type EstimateApprovalGate,
} from "./estimate-approval-store";

// Only the pages and palettes that run these steps import this file, so the warning stays out of the startup bundle.
const dialog = createElement(EstimateNotApprovedDialog);

export const estimateApprovalGate: EstimateApprovalGate = {
  intercept: async (orderId, resume) => {
    const shown = await interceptEstimate(orderId, resume);
    if (shown) setEstimateApprovalState({ dialog });
    return shown;
  },
  request: async (input) => {
    await requestEstimate(input);
    setEstimateApprovalState({ dialog });
  },
};
