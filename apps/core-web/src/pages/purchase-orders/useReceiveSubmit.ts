import { useRef, useState } from "react";
import { useReceiveGoods } from "@/api/purchase-orders";
import { getErrorStatus } from "@/lib/error-utils";
import { generateId } from "@/lib/id";

type ReceiveRequest = Omit<
  Parameters<ReturnType<typeof useReceiveGoods>["mutate"]>[0],
  "idempotencyKey"
>;

/** No answer, or a server or gateway failure: the receipt may have been booked. */
function mayHaveBooked(error: unknown): boolean {
  const status = getErrorStatus(error);
  return status === null || status >= 500;
}

/**
 * Sends the receipt of one dialog (AUT-3289): one key per opened dialog and one request at a time. After a
 * lost answer the same input repeats the sent request, even when a refresh already shows it as booked.
 * `input` is a fingerprint of everything the member entered, `invalidReason` why it cannot be sent.
 */
export function useReceiveSubmit({
  open,
  input,
  invalidReason,
  offlineHint,
}: {
  open: boolean;
  input: string;
  invalidReason: string | null;
  offlineHint: string;
}) {
  const receiveGoods = useReceiveGoods();
  const busyRef = useRef(false);
  const [dialog, setDialog] = useState(() => ({ open, key: generateId() }));
  if (dialog.open !== open) {
    setDialog({ open, key: open ? generateId() : dialog.key });
  }
  const [lost, setLost] = useState<{
    key: string;
    input: string;
    request: ReceiveRequest;
  } | null>(null);
  const retryRequest =
    lost?.key === dialog.key && lost.input === input ? lost.request : null;
  // A repeat of a lost request is not checked again: the refreshed order may already include it.
  const blockedReason = retryRequest ? null : invalidReason;

  const submit = (
    request: ReceiveRequest,
    callbacks: { onSuccess: () => void; onError: (error: unknown) => void },
  ) => {
    if (blockedReason || busyRef.current) return;
    busyRef.current = true;
    const { key } = dialog;
    const sent = retryRequest ?? request;
    receiveGoods.mutate(
      { ...sent, idempotencyKey: key },
      {
        onSuccess: () => {
          busyRef.current = false;
          setLost(null);
          callbacks.onSuccess();
        },
        onError: (error) => {
          busyRef.current = false;
          if (mayHaveBooked(error)) setLost({ key, input, request: sent });
          callbacks.onError(error);
        },
      },
    );
  };

  return {
    submit,
    isRetry: retryRequest !== null,
    blockedReason,
    /** Line under the button: why it is blocked, or that the request waits for the network. */
    reasonLine:
      blockedReason ?? (receiveGoods.isPaused ? offlineHint : null),
    isPending: receiveGoods.isPending,
  };
}
