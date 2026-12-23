import { useEffect, useRef, type Dispatch, type SetStateAction } from "react";
import { fetchResolvedLaborOperation, useLaborOperation } from "@/api/labor";
import {
  applyResolvedLabor,
  type LaborResolveContext,
  type ResolvableLaborDraft,
} from "./labor-resolution";
import { formatLineNumberText } from "./line-number-input";

type ResolvableDraft = ResolvableLaborDraft & {
  laborOperationId?: string;
  isResolving?: boolean;
};

interface LaborOperationRef {
  id: string;
  standardHours: number;
}

/**
 * Resolves the time and rate of a staged labor operation for the order's vehicle and
 * customer, and applies them to the staged draft and quantity. Without both, it does nothing.
 */
function useStagedLaborResolution<T extends ResolvableDraft>(
  context: LaborResolveContext | undefined,
  stagedOperationId: string,
  setStaged: Dispatch<SetStateAction<T | null>>,
  setQty: Dispatch<SetStateAction<string>>,
) {
  const stagedIdRef = useRef(stagedOperationId);
  useEffect(() => {
    stagedIdRef.current = stagedOperationId;
  }, [stagedOperationId]);
  return async function resolveStagedLabor(operation: LaborOperationRef) {
    const { vehicleId, customerId, date } = context ?? {};
    if (!vehicleId || !customerId) return;
    setStaged((draft) => (draft ? { ...draft, isResolving: true } : draft));
    const resolved = await fetchResolvedLaborOperation(
      operation.id,
      vehicleId,
      customerId,
      date,
    );
    setStaged((draft) => {
      if (draft?.laborOperationId !== operation.id) return draft;
      return {
        ...(resolved ? applyResolvedLabor(draft, resolved) : draft),
        isResolving: false,
      };
    });
    if (!resolved || stagedIdRef.current !== operation.id) return;
    setQty((qty) =>
      qty === formatLineNumberText(operation.standardHours)
        ? formatLineNumberText(resolved.standardHours)
        : qty,
    );
  };
}

interface StagedLaborDraft extends ResolvableDraft {
  type: string;
}

/**
 * Everything a staged labor operation needs: its internal cost rate, the loading state of
 * its details and the resolver for the order's vehicle and customer.
 */
export function useStagedLabor<T extends StagedLaborDraft>(
  context: LaborResolveContext | undefined,
  staged: T | null,
  setStaged: Dispatch<SetStateAction<T | null>>,
  setQty: Dispatch<SetStateAction<string>>,
) {
  const operationId =
    staged?.type === "LABOR" ? (staged.laborOperationId ?? "") : "";
  const { data: operation, isFetching } = useLaborOperation(operationId);
  const resolveStagedLabor = useStagedLaborResolution(
    context,
    operationId,
    setStaged,
    setQty,
  );
  const internalCost = operation?.internalCost;
  return {
    resolveStagedLabor,
    internalCostRate: typeof internalCost === "number" ? internalCost : null,
    isFetchingOperation: isFetching,
  };
}
