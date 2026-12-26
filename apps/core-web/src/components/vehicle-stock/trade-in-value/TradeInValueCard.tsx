import { useId } from "react";
import { useTranslation } from "react-i18next";

import {
  useTradeInValueState,
  type TradeInValueState,
} from "@/api/vehicle-sale-trade-in-value";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { InfoHint } from "@/components/ui/info-hint";
import { useActionAccess } from "@/features/actions/use-action-access";
import { can, type Access } from "@/access/access";
import { TradeInArrivalForm } from "./TradeInArrivalForm";
import { TradeInContractFacts } from "./TradeInContractFacts";
import { TradeInPendingProposal } from "./TradeInPendingProposal";
import { TradeInProposalForm } from "./TradeInProposalForm";
import { TradeInRevaluationEntry } from "./TradeInRevaluationEntry";
import type { TradeInApplyHooks } from "./TradeInSignature";
import { TradeInStatement } from "./TradeInStatement";
import { TradeInTakeOut } from "./TradeInTakeOut";

/** What this member may still do with the trade-in of this sale. */
export function tradeInControls(state: TradeInValueState, access: Access) {
  const open =
    state.sale_status === "DRAFT" || state.sale_status === "INVOICED";
  const changeable =
    open && state.trade_in !== null && state.blocked_code === null;
  return {
    change: changeable && can(access, "vehicle_sale.trade_in.update"),
    // Before the invoice the trade-in form of the draft removes it.
    takeOut:
      changeable &&
      state.sale_status === "INVOICED" &&
      can(access, "vehicle_sale.trade_in.remove"),
  };
}

const BLOCKED_TEXT_KEYS = {
  VEHICLE_TRADE_IN_CAR_SOLD: "tradeInValue.blocked.carSold",
  VEHICLE_TRADE_IN_VALUE_IN_MARGIN_VAT: "tradeInValue.blocked.inMarginVat",
} as const;

function BlockedNotice({ code }: { code: string | null }) {
  const { t } = useTranslation("vehicleStock");
  if (!code) return null;
  return (
    <Alert data-testid="trade-in-value-blocked">
      <AlertDescription>
        {t(
          BLOCKED_TEXT_KEYS[code as keyof typeof BLOCKED_TEXT_KEYS] ??
            "tradeInValue.blocked.notChangeable",
        )}
      </AlertDescription>
    </Alert>
  );
}

function History({
  saleId,
  state,
}: {
  saleId: string;
  state: TradeInValueState;
}) {
  const { t } = useTranslation("vehicleStock");
  const applied = state.revaluations.filter(
    (entry) => entry.status === "APPLIED",
  );
  if (applied.length === 0) return null;
  return (
    <section
      className="space-y-2 border-t pt-3"
      aria-label={t("tradeInValue.history.title")}
    >
      <h3 className="text-sm font-medium">{t("tradeInValue.history.title")}</h3>
      <ul className="space-y-3">
        {applied.map((entry) => (
          <TradeInRevaluationEntry
            key={entry.id}
            saleId={saleId}
            revaluation={entry}
          />
        ))}
      </ul>
    </section>
  );
}

/** The facts of the trade-in on the sale, the open proposal and the forms to change its value. */
function CurrentTradeIn({
  saleId,
  state,
  ...apply
}: { saleId: string; state: TradeInValueState } & TradeInApplyHooks) {
  const access = useActionAccess();
  const { change } = tradeInControls(state, access);
  const tradeIn = state.trade_in;
  if (!tradeIn) return null;
  const proposal = state.revaluations.find(
    (entry) => entry.status === "PROPOSED",
  );
  return (
    <>
      <TradeInContractFacts tradeIn={tradeIn} />
      <BlockedNotice code={state.blocked_code} />
      {change ? (
        <TradeInArrivalForm
          key={tradeIn.purchase_id}
          saleId={saleId}
          tradeIn={tradeIn}
        />
      ) : null}
      {proposal ? (
        <TradeInPendingProposal
          saleId={saleId}
          revaluation={proposal}
          signable={change}
          {...apply}
        />
      ) : null}
      {change ? (
        <TradeInProposalForm saleId={saleId} tradeIn={tradeIn} />
      ) : null}
    </>
  );
}

function Statement({
  saleId,
  state,
}: {
  saleId: string;
  state: TradeInValueState;
}) {
  // A value agreed before the invoice is already printed on it: there is nothing to state.
  const booked = state.revaluations.some(
    (entry) => entry.status === "APPLIED" && entry.invoiced,
  );
  if (
    state.sale_status !== "INVOICED" ||
    state.invoice_number === null ||
    !booked
  )
    return null;
  return (
    <TradeInStatement
      saleId={saleId}
      invoiceNumber={state.invoice_number}
      openAmount={state.open_amount}
    />
  );
}

function CardBody({
  saleId,
  state,
  ...apply
}: { saleId: string; state: TradeInValueState } & TradeInApplyHooks) {
  const access = useActionAccess();
  return (
    <>
      <CurrentTradeIn saleId={saleId} state={state} {...apply} />
      <Statement saleId={saleId} state={state} />
      <History saleId={saleId} state={state} />
      {tradeInControls(state, access).takeOut ? (
        <TradeInTakeOut saleId={saleId} {...apply} />
      ) : null}
    </>
  );
}

/** AUT-4602: the trade-in at the handover, when it is worse than the contract describes. */
export function TradeInValueCard({
  saleId,
  ...apply
}: { saleId: string } & TradeInApplyHooks) {
  const { t } = useTranslation("vehicleStock");
  const titleId = useId();
  const { data: state, isError, refetch } = useTradeInValueState(saleId);

  // A sale that never had a trade-in has nothing to show.
  if (state && !state.trade_in && state.revaluations.length === 0) return null;

  return (
    <section
      aria-labelledby={titleId}
      className="space-y-3 rounded-lg border p-4"
      data-testid="trade-in-value"
    >
      <div className="flex items-center gap-1.5">
        <h2 id={titleId} className="font-medium">
          {t("tradeInValue.title")}
        </h2>
        <InfoHint label={t("tradeInValue.infoAria")}>
          {t("tradeInValue.info")}
        </InfoHint>
      </div>
      {state ? <CardBody saleId={saleId} state={state} {...apply} /> : null}
      {isError ? (
        <div className="flex flex-wrap items-center gap-2 text-sm text-destructive">
          <span>{t("tradeInValue.loadFailed")}</span>
          <Button
            data-action-exempt="ui-state"
            type="button"
            variant="outline"
            className="min-h-11"
            onClick={() => void refetch()}
          >
            {t("tradeInValue.retry")}
          </Button>
        </div>
      ) : null}
    </section>
  );
}
