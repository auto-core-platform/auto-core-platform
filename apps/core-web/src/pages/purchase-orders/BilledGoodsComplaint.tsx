import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { getErrorCode, getErrorMessage } from "@/lib/error-utils";

/** AUT-4594: the order change would drop goods a posted bill already charges. */
export function isBilledNotReceivedError(error: unknown): boolean {
  return getErrorCode(error) === "PURCHASE_ORDER_BILLED_NOT_RECEIVED";
}

type Pending = { message: string; retry: () => void };

/** Holds the refused line change until the user opens a complaint for the billed goods, or leaves it. */
export function useBilledGoodsComplaint() {
  const [pending, setPending] = useState<Pending | null>(null);
  // What to tidy up when the dialog is left without a complaint.
  const dismissRef = useRef<(() => void) | undefined>(undefined);
  return {
    pending,
    /** True when the error was this refusal and the dialog now asks. */
    offer: (error: unknown, retry: () => void, dismiss?: () => void) => {
      if (!isBilledNotReceivedError(error)) return false;
      dismissRef.current = dismiss;
      setPending({ message: getErrorMessage(error), retry });
      return true;
    },
    accept: () => {
      dismissRef.current = undefined;
      pending?.retry();
      setPending(null);
    },
    close: () => {
      dismissRef.current?.();
      dismissRef.current = undefined;
      setPending(null);
    },
  };
}

type AfterRefusal = {
  /** The repeated save with the complaint succeeded. */
  retried: () => void;
  retryFailed: (error: unknown) => void;
  /** The user left the change as it was. */
  dismissed: () => void;
};

/** Runs a line save; refused for billed goods, the complaint is offered and repeats it with the flag. */
export async function saveOfferingComplaint(
  save: (complaintForBilledGoods?: boolean) => Promise<void>,
  offer: ReturnType<typeof useBilledGoodsComplaint>["offer"],
  after: AfterRefusal,
): Promise<void> {
  try {
    await save();
  } catch (error: unknown) {
    offer(error, () => void save(true).then(after.retried, after.retryFailed), after.dismissed);
    throw error;
  }
}

export function BilledGoodsComplaintDialog({
  complaint,
}: {
  complaint: ReturnType<typeof useBilledGoodsComplaint>;
}) {
  const { t } = useTranslation("finance");
  return (
    <AlertDialog
      open={complaint.pending !== null}
      onOpenChange={(open) => {
        if (!open) complaint.close();
      }}
    >
      <AlertDialogContent data-testid="billed-goods-complaint">
        <AlertDialogHeader>
          <AlertDialogTitle>{t("purchaseBills.differences.complaintTitle")}</AlertDialogTitle>
          <AlertDialogDescription>{complaint.pending?.message}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter className="gap-2">
          <AlertDialogCancel className="min-h-11 sm:min-h-10">{t("actions.cancel")}</AlertDialogCancel>
          <AlertDialogAction className="min-h-11 sm:min-h-10" onClick={complaint.accept}>
            {t("purchaseBills.differences.openComplaint")}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
