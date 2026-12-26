import { createContext } from "react";

/** What the order page offers on a line; without a provider (or permission) the lines only show their notes. */
export type ReplacementLineActions = {
  status: string;
  onReplace: (itemId: string) => void;
  onUndo: (replacementId: string) => void;
};

export const ReplacementLineActionsContext = createContext<ReplacementLineActions | null>(null);
