import { useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import { useReceiveGoods } from "@/api/purchase-orders";
import { getErrorStatus } from "@/lib/error-utils";
import { useBookedDeliveryNote } from "@/lib/booked-delivery-note";
import { generateId } from "@/lib/id";
import { useDialogKey } from "@/lib/use-dialog-key";

type ReceiveRequest = Omit<
  Parameters<ReturnType<typeof useReceiveGoods>["mutate"]>[0],
  "idempotencyKey"
>;

/** A receipt mutation: the order's one, or the delivery across several orders (AUT-3300). */
interface ReceiptMutation<TRequest> {
  mutate: (
    request: TRequest & { idempotencyKey: string },
    callbacks: { onSuccess: () => void; onError: (error: unknown) => void },
  ) => void;
  isPending: boolean;
  isPaused: boolean;
}

type ReceiptSubmitOptions = {
  open: boolean;
  input: string;
  invalidReason: string | null;
  offlineHint: string;
  deliveryNoteNumber: string;
  submitLabel: string;
};

/** No answer, or a server or gateway failure: the receipt may have been booked. */
function mayHaveBooked(error: unknown): boolean {
  const status = getErrorStatus(error);
  return status === null || status >= 500;
}

/** Sends the receipt of one order's dialog. */
export function useReceiveSubmit(options: ReceiptSubmitOptions) {
  return useReceiptSubmit<ReceiveRequest>(useReceiveGoods(), options);
}

/** One key per opened screen; `renew` replaces a key that has booked, for a screen that stays open. */
function useReceiptKey(open: boolean) {
  const dialogKey = useDialogKey(open);
  const [renewed, setRenewed] = useState<{ dialogKey: string; key: string } | null>(null);
  return {
    key: renewed?.dialogKey === dialogKey ? renewed.key : dialogKey,
    renew: () => setRenewed({ dialogKey, key: generateId() }),
  };
}

/**
 * Sends one receipt (AUT-3289): one key per receipt and one request at a time. After a
 * lost answer the same input repeats the sent request, even when a refresh already shows it as booked.
 * `input` is a fingerprint of everything the member entered, `invalidReason` why it cannot be sent.
 */
export function useReceiptSubmit<TRequest extends { deliveryNoteNumber?: string }>(
  mutation: ReceiptMutation<TRequest>,
  { open, input, invalidReason, offlineHint, deliveryNoteNumber, submitLabel }: ReceiptSubmitOptions,
) {
  const { t } = useTranslation("common");
  const duplicate = useBookedDeliveryNote(open, deliveryNoteNumber);
  const busyRef = useRef(false);
  const receiptKey = useReceiptKey(open);
  const [lost, setLost] = useState<{
    key: string;
    input: string;
    request: TRequest;
  } | null>(null);
  const retryRequest =
    lost?.key === receiptKey.key && lost.input === input ? lost.request : null;
  // A repeat of a lost request is not checked again: the refreshed order may already include it.
  const blockedReason = retryRequest ? null : invalidReason;

  const submit = (
    request: TRequest,
    callbacks: { onSuccess: () => void; onError: (error: unknown) => void },
  ) => {
    if (blockedReason || busyRef.current) return;
    busyRef.current = true;
    const { key } = receiptKey;
    const sent = retryRequest ?? { ...request, ...duplicate.confirmation };
    mutation.mutate(
      { ...sent, idempotencyKey: key },
      {
        onSuccess: () => {
          busyRef.current = false;
          setLost(null);
          receiptKey.renew();
          callbacks.onSuccess();
        },
        onError: (error) => {
          busyRef.current = false;
          if (duplicate.capture(error, sent.deliveryNoteNumber ?? "")) {
            // Refused, so nothing was booked: the next submit is the confirmed request.
            setLost(null);
            return;
          }
          if (mayHaveBooked(error)) setLost({ key, input, request: sent });
          callbacks.onError(error);
        },
      },
    );
  };

  return {
    submit,
    renewKey: receiptKey.renew,
    booked: duplicate.booked,
    submitLabel: duplicate.booked ? t("bookedDeliveryNote.confirm") : submitLabel,
    isRetry: retryRequest !== null,
    blockedReason,
    /** Line under the button: why it is blocked, or that the request waits for the network. */
    reasonLine:
      blockedReason ?? (mutation.isPaused ? offlineHint : null),
    isPending: mutation.isPending,
  };
}
