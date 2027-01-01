import { useState } from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { DateField } from "@/components/ui/date-field"
import { Label } from "@/components/ui/label";
import { TEXTAREA_CLASS_NAME } from "./warranty-claim-form";
import { Textarea } from '@/components/ui/textarea'
import { guardDateSave } from '@/components/ui/date-guard'
import type { WarrantyClaimType } from '@/api/types'
import { DisabledReason, disabledReasonDescribedBy } from '@/components/ui/disabled-reason'
import { MoneyInput } from '@/components/ui/money-input'
import { amountToText, readAmount } from '@/lib/amount-input'
import type { DifferenceBearer } from './claim-billing'
import { DifferenceBearerField, usePromisedAmountMessage } from './ClaimPromisedAmount'
import { formatEur, parseClaimedAmount, promisedAmountIssue, toCents } from './warranty-claim-form'

export type WarrantyClaimDecisionOutcome = "APPROVED" | "REJECTED";

export type WarrantyClaimDecisionValues = {
  decisionDate: string;
  decisionNote: string | null;
  /** AUT-4229: on an approval only. */
  approvedAmountNet?: number;
  differenceBearer?: DifferenceBearer;
};

type WarrantyClaimDecisionDialogProps = {
  outcome: WarrantyClaimDecisionOutcome | null;
  /** The claim's decision date and note as the editor holds them, so the dialog does not overwrite them. */
  initialDecisionDate: string;
  initialDecisionNote: string;
  claimType: WarrantyClaimType;
  claimedAmount: string | null;
  /** The promised amount as the editor holds it; empty takes the claimed one. */
  initialApprovedAmount: string;
  initialBearer: DifferenceBearer | "";
  isSubmitting: boolean;
  onOpenChange: (open: boolean) => void;
  onConfirm: (values: WarrantyClaimDecisionValues) => void;
};

function initialAmountText(approved: string, claimed: string | null): string {
  const text = approved || (claimed ?? "");
  const parsed = parseClaimedAmount(text);
  return parsed.valid ? amountToText(parsed.value) : text;
}

const REASON_ID = "warranty-decision-reason";

function todayIsoDay(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

/**
 * The editor mounts this dialog with a key per opening, so the fields start from the claim's current
 * values each time it opens.
 */
export function WarrantyClaimDecisionDialog({
  outcome,
  initialDecisionDate,
  initialDecisionNote,
  claimType,
  claimedAmount,
  initialApprovedAmount,
  initialBearer,
  isSubmitting,
  onOpenChange,
  onConfirm,
}: WarrantyClaimDecisionDialogProps) {
  const { t } = useTranslation("workshop");
  const [decisionDate, setDecisionDate] = useState(() => initialDecisionDate || todayIsoDay());
  const [decisionNote, setDecisionNote] = useState(initialDecisionNote);

  const isApproval = outcome === "APPROVED";
  const title = isApproval ? t("warranty.decisionDialog.approveTitle") : t("warranty.decisionDialog.rejectTitle");

  const [amountText, setAmountText] = useState(() => initialAmountText(initialApprovedAmount, claimedAmount));
  const [bearer, setBearer] = useState<DifferenceBearer | "">(initialBearer);
  const promisedMessage = usePromisedAmountMessage();
  const amount = readAmount(amountText);
  const claimed = claimedAmount === null ? null : Number(claimedAmount);
  const issue = isApproval ? promisedAmountIssue(amount, claimed, claimed !== null) : null;
  const differenceCents =
    isApproval && !issue && amount != null && claimed !== null ? toCents(claimed) - toCents(amount) : 0;
  const blockedReason = () => {
    if (decisionDate === "") return t("warranty.decisionDialog.dateMissing");
    if (issue) return promisedMessage(issue, claimedAmount);
    return differenceCents > 0 && bearer === "" ? t("warranty.difference.bearerMissing") : undefined;
  };
  const reason = blockedReason();

  const confirm = () =>
    onConfirm({
      decisionDate,
      decisionNote: decisionNote.trim() === "" ? null : decisionNote.trim(),
      ...(isApproval && amount != null ? { approvedAmountNet: amount } : {}),
      ...(differenceCents > 0 && bearer !== "" ? { differenceBearer: bearer } : {}),
    });

  return (
    <Dialog open={outcome !== null} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{t("warranty.decisionDialog.description")}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="warranty-decision-date">{t("warranty.decisionDialog.date")}</Label>
            <DateField id="warranty-decision-date" value={decisionDate} onChange={setDecisionDate} required />
          </div>
          {isApproval && (
            <div className="space-y-1.5">
              <Label htmlFor="warranty-decision-amount">{t("warranty.difference.promisedLabel")}</Label>
              <MoneyInput
                id="warranty-decision-amount"
                className="min-h-11 tabular-nums"
                value={amountText}
                required={claimed !== null}
                onValueChange={(text) => setAmountText(text)}
              />
              {differenceCents > 0 && (
                <p className="text-sm font-medium text-warning" role="status">
                  {t("warranty.difference.amount", { amount: formatEur(differenceCents / 100) })}
                </p>
              )}
            </div>
          )}
          {differenceCents > 0 && (
            <DifferenceBearerField id="warranty-decision-bearer" type={claimType} value={bearer} onChange={setBearer} />
          )}
          <div className="space-y-1.5">
            <Label htmlFor="warranty-decision-note">{t("warranty.decisionDialog.note")}</Label>
            <Textarea
              id="warranty-decision-note"
              className={TEXTAREA_CLASS_NAME}
              value={decisionNote}
              maxLength={2000}
              onChange={(event) => setDecisionNote(event.target.value)}
              placeholder={
                isApproval
                  ? t("warranty.decisionDialog.approvePlaceholder")
                  : t("warranty.decisionDialog.rejectPlaceholder")
              }
            />
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)} disabled={isSubmitting}>
            {t("warranty.decisionDialog.cancel")}
          </Button>
          <div className="flex flex-col items-stretch gap-1 sm:items-end">
            <Button
              onClick={guardDateSave(confirm)}
              disabled={isSubmitting || reason !== undefined}
              aria-describedby={disabledReasonDescribedBy(REASON_ID, reason)}
            >
              {isApproval ? t("warranty.decisionDialog.approve") : t("warranty.decisionDialog.reject")}
            </Button>
            <DisabledReason id={REASON_ID} reason={reason} />
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
