import { useState } from "react";
import { Loader2 } from "lucide-react";
import { useTranslation } from "react-i18next";
import type { PublicWithdrawal } from "@/api/public-estimate-approvals";
import { Button } from "@/components/ui/button";
import { formatDateTimeInLanguage } from "@/lib/format";
import {
  useEstimateWithdrawal,
  type EstimateWithdrawalState,
  type WithdrawalFailure,
} from "./use-estimate-withdrawal";

function Failure({ failure }: { failure: WithdrawalFailure | null }) {
  const { t } = useTranslation("workshop");
  if (!failure) return null;
  const messages = {
    ended: t(
      "publicEstimateApproval.errors.codes.ESTIMATE_WITHDRAWAL_PERIOD_ENDED",
    ),
    rateLimited: t("publicEstimateApproval.errors.429"),
    failed: t("publicEstimateApproval.withdrawal.failed"),
    unknown: t("publicEstimateApproval.withdrawal.unknown"),
  };
  return (
    <p className="text-destructive" role="alert">
      {messages[failure]}
    </p>
  );
}

function OrderLine({ withdrawal }: { withdrawal: PublicWithdrawal }) {
  const { t } = useTranslation("workshop");
  return (
    <p className="break-words">
      {t("publicEstimateApproval.withdrawal.order", {
        number: withdrawal.order_number,
      })}
      {withdrawal.plate &&
        ` · ${t("publicEstimateApproval.plate", { plate: withdrawal.plate })}`}
    </p>
  );
}

function Receipt({
  withdrawal,
  withdrawnAt,
}: {
  withdrawal: PublicWithdrawal;
  withdrawnAt: string;
}) {
  const { t, i18n } = useTranslation("workshop");
  return (
    <div className="space-y-1" role="status" data-testid="withdrawal-receipt">
      <p className="font-semibold">
        {t("publicEstimateApproval.withdrawal.received", {
          date: formatDateTimeInLanguage(withdrawnAt, i18n.language),
        })}
      </p>
      <OrderLine withdrawal={withdrawal} />
      <p>
        {withdrawal.receipt_email
          ? t("publicEstimateApproval.withdrawal.receiptMailed")
          : t("publicEstimateApproval.withdrawal.receiptPageOnly")}
      </p>
    </div>
  );
}

/** What the confirmation sends: who withdraws and where the receipt goes. */
function ConfirmDetails({ withdrawal }: { withdrawal: PublicWithdrawal }) {
  const { t } = useTranslation("workshop");
  return (
    <div className="break-words" data-testid="withdrawal-confirm-details">
      <p>
        {t("publicEstimateApproval.withdrawal.name", {
          name: withdrawal.customer_name,
        })}
      </p>
      <p>
        {withdrawal.receipt_address
          ? t("publicEstimateApproval.withdrawal.receiptTo", {
              address: withdrawal.receipt_address,
            })
          : t("publicEstimateApproval.withdrawal.receiptOnPage")}
      </p>
    </div>
  );
}

/** Two steps: "Vertrag widerrufen", then "Widerruf bestätigen". */
function OpenWithdrawal({
  withdrawal,
  state,
}: {
  withdrawal: PublicWithdrawal;
  state: EstimateWithdrawalState;
}) {
  const { t, i18n } = useTranslation("workshop");
  const [confirming, setConfirming] = useState(false);
  // The end is the first instant after the period; the minute before it names the last day.
  const lastMinute = new Date(Date.parse(withdrawal.ends_at) - 60_000);
  return (
    <>
      <OrderLine withdrawal={withdrawal} />
      <p>
        {t("publicEstimateApproval.withdrawal.until", {
          date: formatDateTimeInLanguage(lastMinute, i18n.language),
        })}
      </p>
      {confirming && <ConfirmDetails withdrawal={withdrawal} />}
      {confirming ? (
        <div className="flex flex-col gap-2 sm:flex-row">
          <Button
            variant="destructive"
            className="min-h-11"
            disabled={state.submitting}
            onClick={state.withdraw}
          >
            {state.submitting && (
              <Loader2 className="mr-2 h-4 w-4 animate-spin" />
            )}
            {t("publicEstimateApproval.withdrawal.confirm")}
          </Button>
          <Button
            variant="outline"
            className="min-h-11"
            disabled={state.submitting}
            onClick={() => setConfirming(false)}
          >
            {t("publicEstimateApproval.back")}
          </Button>
        </div>
      ) : (
        <Button
          variant="outline"
          className="min-h-11 w-full"
          onClick={() => setConfirming(true)}
        >
          {t("publicEstimateApproval.withdrawal.start")}
        </Button>
      )}
    </>
  );
}

function Content({ state }: { state: EstimateWithdrawalState }) {
  const { t } = useTranslation("workshop");
  const { withdrawal, unreadable, failure } = state;
  if (unreadable) {
    return (
      <>
        <p role="alert">{t("publicEstimateApproval.withdrawal.unreadable")}</p>
        <Button
          variant="outline"
          className="min-h-11 w-full"
          data-action-exempt="ui-state"
          onClick={state.reload}
        >
          {t("publicEstimateApproval.withdrawal.retry")}
        </Button>
      </>
    );
  }
  if (withdrawal?.withdrawn_at)
    return (
      <Receipt withdrawal={withdrawal} withdrawnAt={withdrawal.withdrawn_at} />
    );
  return (
    <>
      {withdrawal?.open && (
        <OpenWithdrawal withdrawal={withdrawal} state={state} />
      )}
      <Failure failure={failure} />
    </>
  );
}

/** The withdrawal section (AUT-4239); renders nothing without a withdrawable or withdrawn order. */
export function PublicEstimateWithdraw({
  state,
}: {
  state: EstimateWithdrawalState;
}) {
  const { withdrawal, unreadable, failure } = state;
  if (!unreadable && !failure && !withdrawal?.open && !withdrawal?.withdrawn_at)
    return null;
  return (
    <div
      className="space-y-2 rounded-md border bg-white p-3 text-sm"
      data-testid="withdrawal"
    >
      <Content state={state} />
    </div>
  );
}

/**
 * For a link that shows no estimate any more (expired, replaced, order closed). Nothing says whether such a link
 * ever concluded a distance contract, so a failed status read shows nothing; reloading the page asks again.
 */
export function PublicEstimateLinkWithdraw({ token }: { token: string }) {
  const state = useEstimateWithdrawal(token);
  return <PublicEstimateWithdraw state={{ ...state, unreadable: false }} />;
}
