import { useCallback, useRef } from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { PurchaseOrder, PurchaseOrderItem } from "@/api/types";

/**
 * What must be saved before the order may go out: the running line saves, and the lines whose last save
 * failed until the user opens their quantity again.
 */
export function useLineSaveGate(po: PurchaseOrder | undefined) {
  const { t } = useTranslation("finance");
  const runningRef = useRef<Promise<unknown> | undefined>(undefined);
  const failedRef = useRef(new Set<string>());

  /** Runs one line save and remembers whether it failed. */
  const record = useCallback(async (itemId: string, save: () => Promise<unknown>) => {
    failedRef.current.delete(itemId);
    try {
      await save();
    } catch (error: unknown) {
      failedRef.current.add(itemId);
      throw error;
    }
  }, []);

  /** Makes `settle` wait for this save as well as for the earlier ones. */
  const track = (save: Promise<unknown>) => {
    const running = Promise.all([runningRef.current, save]);
    runningRef.current = running;
    void running.finally(() => {
      if (runningRef.current === running) runningRef.current = undefined;
    });
  };

  const acknowledge = (itemId: string) => {
    failedRef.current.delete(itemId);
  };

  const hasFailed = () => po?.items.some((item: PurchaseOrderItem) => failedRef.current.has(item.id)) ?? false;

  const confirmSaved = async () => {
    await runningRef.current;
    if (!hasFailed()) return true;
    toast.error(t("purchaseOrders.detail.toast.quantityNotSaved"));
    return false;
  };

  /**
   * Resolves `false` when a quantity was not saved, so nothing must be sent.
   * Returns undefined when there is nothing to wait for, so callers can skip awaiting.
   */
  const settle = () => {
    if (runningRef.current || hasFailed()) return confirmSaved();
  };

  return { record, track, acknowledge, settle };
}
