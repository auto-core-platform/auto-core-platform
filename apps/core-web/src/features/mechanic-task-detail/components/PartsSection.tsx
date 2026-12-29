import { useTranslation } from "react-i18next";
import { Plus } from "lucide-react";
import { RequestedTextNote } from "@/components/workshop/RequestedTextNote";
import { StatusBadge } from "@/components/status/StatusBadge";
import { Button } from "@/components/ui/button";
import { InfoHint } from "@/components/ui/info-hint";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { MechanicTaskDetail } from "@/api/mechanic";
import { partReadyQuantity } from "@/features/workshop/part-ready-quantity";
import { formatQuantityLocalized } from "@/lib/format";
import { useUnitLabel } from "@/lib/inventory-unit";
import { stripLeadingNoBrand } from "@/lib/part-line-text";
import { cn } from "@/lib/utils";

type PartLine = MechanicTaskDetail["lineItems"][number];

type PartsSectionProps = {
  partItems: PartLine[];
  stagingToteCode?: string | null;
  isDone: boolean;
  blockedByParts: boolean;
  onRequestPart: () => void;
  onReceivePart: (lineItemId: string) => void;
  receivingLineId: string | null;
  onReceiveAll?: () => void;
  receivingAll?: boolean;
  onCancelRequest: (lineItemId: string) => void;
  cancelingLineId: string | null;
};

type PartLineRowProps = {
  lineItem: PartLine;
  stagingToteCode?: string | null;
  isDone: boolean;
  onReceivePart: (lineItemId: string) => void;
  receivingLineId: string | null;
  onCancelRequest: (lineItemId: string) => void;
  cancelingLineId: string | null;
};

/** AUT-4106: how much lies ready and in which tote while the rest is open; a fully staged line only names the tote. */
function PartLinePlace({
  lineItem,
  toteCode,
}: {
  lineItem: PartLine;
  toteCode?: string | null;
}) {
  const { t, i18n } = useTranslation("workshop");
  const quantity = partReadyQuantity(lineItem);
  const staged = lineItem.partExecutionStatus === "STAGED";
  let text: string | null = null;
  if (quantity?.partial) {
    const counts = {
      ready: formatQuantityLocalized(quantity.ready, i18n.language),
      open: formatQuantityLocalized(quantity.open, i18n.language),
      code: toteCode,
    };
    text = toteCode
      ? t("mechanic.taskDetail.parts.partReadyTote", counts)
      : t("mechanic.taskDetail.parts.partReady", counts);
  } else if (staged && toteCode) {
    text = t("mechanic.taskDetail.parts.tote", { code: toteCode });
  }
  return text ? (
    <span className="text-sm font-medium text-success">{text}</span>
  ) : null;
}

function PartLineName({
  lineItem,
  toteCode,
}: {
  lineItem: PartLine;
  toteCode?: string | null;
}) {
  const { description, requestedText } = lineItem;
  return (
    <div className="flex min-w-0 flex-col">
      <span className="text-sm font-medium">{stripLeadingNoBrand(description)}</span>
      <RequestedTextNote
        requestedText={requestedText}
        description={description}
      />
      <PartLinePlace lineItem={lineItem} toteCode={toteCode} />
    </div>
  );
}

/** Something of the line lies ready and the task still waits for it. */
function isReceivable(lineItem: PartLine) {
  return (
    lineItem.blocksCompletion &&
    (lineItem.partExecutionStatus === "STAGED" ||
      partReadyQuantity(lineItem) !== null)
  );
}

/** "Teile erhalten", or "1 Stk. erhalten" while only a part of the quantity lies ready (AUT-4106). */
function ReceivePartButton({
  lineItem,
  disabled,
  onReceivePart,
}: {
  lineItem: PartLine;
  disabled: boolean;
  onReceivePart: (lineItemId: string) => void;
}) {
  const { t, i18n } = useTranslation("workshop");
  const unitLabel = useUnitLabel();
  const quantity = partReadyQuantity(lineItem);
  const amount = quantity?.partial
    ? `${formatQuantityLocalized(quantity.ready, i18n.language)} ${unitLabel(lineItem.unit)}`.trim()
    : null;
  return (
    <Button
      className="min-h-11"
      disabled={disabled}
      aria-label={
        amount
          ? t("mechanic.taskDetail.parts.receiveQtyAria", {
              qty: amount,
              description: lineItem.description,
            })
          : t("mechanic.taskDetail.parts.receiveAria", {
              description: lineItem.description,
            })
      }
      onClick={() => onReceivePart(lineItem.id)}
    >
      {amount
        ? t("mechanic.taskDetail.parts.receiveQty", { qty: amount })
        : t("mechanic.taskDetail.parts.receive")}
    </Button>
  );
}

type PartLineButtonsProps = Pick<
  PartLineRowProps,
  | "lineItem"
  | "isDone"
  | "onReceivePart"
  | "receivingLineId"
  | "onCancelRequest"
  | "cancelingLineId"
>;

function PartLineButtons({
  lineItem,
  isDone,
  onReceivePart,
  receivingLineId,
  onCancelRequest,
  cancelingLineId,
}: PartLineButtonsProps) {
  const { t } = useTranslation("workshop");
  // An open free-text request can be withdrawn by the assigned mechanic; the parts desk would otherwise have to act.
  const canCancel = lineItem.partExecutionStatus === "REQUESTED" && !isDone;
  const canReceive = !isDone && isReceivable(lineItem);
  return (
    <>
      {canCancel ? (
        <Button
          variant="outline"
          className="min-h-11"
          disabled={cancelingLineId !== null}
          aria-label={t("partBlockers.cancelAria", {
            label: stripLeadingNoBrand(lineItem.description),
          })}
          onClick={() => onCancelRequest(lineItem.id)}
        >
          {t("partBlockers.cancel")}
        </Button>
      ) : null}
      {canReceive ? (
        <ReceivePartButton
          lineItem={lineItem}
          disabled={receivingLineId !== null}
          onReceivePart={onReceivePart}
        />
      ) : null}
    </>
  );
}

function PartLineStatus({
  lineItem,
  isDone,
}: Pick<PartLineRowProps, "lineItem" | "isDone">) {
  const { t, i18n } = useTranslation("workshop");
  const status = lineItem.partExecutionStatus;
  // One status per line; "blocks completion" is shown by the warning tone, not by a second word. No status, no chip.
  const blocking =
    lineItem.blocksCompletion && !isDone && status !== "STAGED";
  return (
    <>
      <span className="text-sm text-muted-foreground">
        {t("mechanic.taskDetail.parts.qty", { qty: formatQuantityLocalized(lineItem.qty, i18n.language) })}
      </span>
      {status ? (
        <StatusBadge
          status={blocking ? "WAITING_PARTS" : status}
          label={t(`mechanic.taskDetail.parts.status.${status}`)}
          className={cn("whitespace-nowrap", status === "CANCELLED" && "line-through")}
        />
      ) : null}
    </>
  );
}

/** AUT-2308: one tap books every staged line; only offered when more than one line is staged. */
function ReceiveAllButton({
  partItems,
  isDone,
  onReceiveAll,
  disabled,
}: {
  partItems: PartLine[];
  isDone: boolean;
  onReceiveAll?: () => void;
  disabled: boolean;
}) {
  const { t } = useTranslation("workshop");
  // The server books every line with something staged, partly staged ones included.
  const count = partItems.filter(isReceivable).length;
  if (!onReceiveAll || isDone || count < 2) {
    return null;
  }
  return (
    <div className="pb-3">
      <Button
        className="min-h-11 w-full sm:w-auto"
        disabled={disabled}
        onClick={onReceiveAll}
      >
        {t("mechanic.taskDetail.parts.receiveAll", { count })}
      </Button>
    </div>
  );
}

function PartLineRow({
  lineItem,
  stagingToteCode,
  isDone,
  ...actions
}: PartLineRowProps) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-3">
      <PartLineName lineItem={lineItem} toteCode={stagingToteCode} />
      <div className="flex min-w-0 max-w-full flex-wrap items-center gap-3">
        <PartLineStatus lineItem={lineItem} isDone={isDone} />
        <PartLineButtons lineItem={lineItem} isDone={isDone} {...actions} />
      </div>
    </li>
  );
}

function PartsList({
  partItems,
  stagingToteCode,
  isDone,
  onReceivePart,
  receivingLineId,
  onReceiveAll,
  receivingAll,
  onCancelRequest,
  cancelingLineId,
}: Omit<PartsSectionProps, "blockedByParts" | "onRequestPart">) {
  const { t } = useTranslation("workshop");
  if (partItems.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">
        {t("mechanic.taskDetail.parts.empty")}
      </p>
    );
  }
  return (
    <>
      <ReceiveAllButton
        partItems={partItems}
        isDone={isDone}
        onReceiveAll={onReceiveAll}
        disabled={receivingAll || receivingLineId !== null}
      />
      <ul className="divide-y divide-border">
        {partItems.map((lineItem) => (
          <PartLineRow
            key={lineItem.id}
            lineItem={lineItem}
            stagingToteCode={stagingToteCode}
            isDone={isDone}
            onReceivePart={onReceivePart}
            receivingLineId={receivingAll ? "all" : receivingLineId}
            onCancelRequest={onCancelRequest}
            cancelingLineId={cancelingLineId}
          />
        ))}
      </ul>
    </>
  );
}

export function PartsSection({
  partItems,
  stagingToteCode,
  isDone,
  blockedByParts,
  onRequestPart,
  onReceivePart,
  receivingLineId,
  onReceiveAll,
  receivingAll,
  onCancelRequest,
  cancelingLineId,
}: PartsSectionProps) {
  const { t } = useTranslation("workshop");
  // "Confirm receipt" only promises completion when nothing else (e.g. a pending pick) still blocks it.
  const blockers = partItems.filter((lineItem) => lineItem.blocksCompletion);
  const onlyStagedBlocks =
    blockers.length > 0 &&
    blockers.every((lineItem) => lineItem.partExecutionStatus === "STAGED");

  return (
    <Card>
      <CardHeader className="pb-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <CardTitle className="text-base">
              {t("mechanic.taskDetail.parts.title")}
            </CardTitle>
            {blockedByParts && !isDone ? (
              <InfoHint label={t("mechanic.taskDetail.parts.blockedHintLabel")}>
                {t(
                  onlyStagedBlocks
                    ? "mechanic.taskDetail.parts.stagedHint"
                    : "mechanic.taskDetail.parts.blockedHint",
                )}
              </InfoHint>
            ) : null}
          </div>
          {!isDone && (
            <Button
              variant="outline"
              className="min-h-11 gap-1"
              onClick={onRequestPart}
            >
              <Plus className="h-3.5 w-3.5" />
              {t("mechanic.taskDetail.parts.request")}
            </Button>
          )}
        </div>
      </CardHeader>
      <CardContent>
        <PartsList
          partItems={partItems}
          stagingToteCode={stagingToteCode}
          isDone={isDone}
          onReceivePart={onReceivePart}
          receivingLineId={receivingLineId}
          onReceiveAll={onReceiveAll}
          receivingAll={receivingAll}
          onCancelRequest={onCancelRequest}
          cancelingLineId={cancelingLineId}
        />
      </CardContent>
    </Card>
  );
}
