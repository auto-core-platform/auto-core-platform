import { useEffect, useMemo, useRef, useState } from "react";
import { useTranslation } from "react-i18next";
import type { Access } from "@/access/access";
import { toast } from "sonner";
import { downloadWarrantyClaimPdf } from "@/api/warranty-claims";
import { ClaimStaleNotice } from "./ClaimStaleNotice";
import { useClaimSaving } from "./use-claim-saving";
import { ENTITY_ACTION_IDS } from "@/features/actions/entity-action";
import { RegistryActionByIdButton } from "@/features/actions/RegistryActionButton";
import { warrantyClaimActionId } from "@/features/actions/warranty-claim-actions";
import { useWarrantyClaimActions, WarrantyClaimStatusActions, WarrantyClaimSubmitReason } from "./use-warranty-claim-actions";
import type {
  UpdateWarrantyClaimPayload,
  WarrantyClaim,
  WarrantyClaimStatus,
  WorkshopTask,
} from "@/api/types";
import { DocumentSaveIndicator } from "@/components/document-save/DocumentSaveIndicator";
import { Empty, EmptyDescription } from "@/components/ui/empty";
import { Checkbox } from "@/components/ui/checkbox";
import { WarrantyClaimTypeField } from "./WarrantyClaimTypeField";
import { WarrantyClaimDeadlineFields } from "./WarrantyClaimDeadlineFields";
import { DeleteWarrantyClaimDialog } from "./DeleteWarrantyClaimDialog";
import { useDeleteWarrantyClaimDraft } from "./use-delete-warranty-claim-draft";
import { DateField } from "@/components/ui/date-field"
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useDebouncedAutoSave } from "@/hooks/useDebouncedAutoSave";
import { triggerBlobDownload } from "@/lib/download";
import { getErrorMessage } from "@/lib/error-utils";
import { formatDate } from "@/lib/format";
import {
  TEXTAREA_CLASS_NAME,
  buildClaimLineRows,
  buildClaimPatch,
  draftPromisedAmountIssue,
  formatEur,
  isWarrantyClaimContentEditable,
  isWarrantyClaimMetadataEditable,
  parseClaimedAmount,
  selectedNetCents,
  warrantyClaimPdfFileName,
  warrantyClaimTypeLabel,
  dialogDraft,
  type WarrantyClaimDraft,
} from "./warranty-claim-form";
import {
  WarrantyClaimDecisionDialog,
  type WarrantyClaimDecisionOutcome,
  type WarrantyClaimDecisionValues,
} from "./WarrantyClaimDecisionDialog";
import { Textarea } from '@/components/ui/textarea'
import { ClaimPayerPanel } from "./ClaimPayerPanel";
import type { OrderBilling } from "./claim-billing";
import { useClaimPayer } from "./use-claim-payer";
import { holdsForInvalidDate } from '@/components/ui/date-guard'
import { ClaimBrandSection } from "@/components/warranty/ClaimBrandSection";
import { ClaimInvoices } from "./ClaimInvoices";
import { ClaimAftercareDialogs } from "./ClaimAftercareDialogs";
import { ClaimRefileLinks } from "./ClaimRefileLinks";
import { useClaimAftercare } from "./use-claim-aftercare";
import { ClaimDocuments } from "./ClaimDocuments";
import { ClaimDifference, ClaimStatusBadges } from "./ClaimDifference";
import { dropFieldAmountsFor, usePromisedAmountSync } from "./use-promised-amount-sync";
import { CloseWarrantyClaimDialog } from "./CloseWarrantyClaimDialog";
import { ClaimPromisedAmount, usePromisedAmountMessage } from "./ClaimPromisedAmount";
import { useClaimBrand } from "./use-claim-brand";

type WarrantyClaimEditorProps = {
  orderId: string;
  orderNumber: string;
  claim: WarrantyClaim;
  tasks: WorkshopTask[];
  /** The order's billing state: billed lines cannot change their payer any more. */
  order?: OrderBilling;
  /** Line id to the label of the other open claim that already covers it. Those lines cannot be picked. */
  lineClaimedElsewhere: ReadonlyMap<string, string>;
  /** The member's access: the claim actions are gated like their Cmd+K entries. */
  access: Access;
  /** All claims of the order, to link a claim and the one filed again from it. */
  claims?: WarrantyClaim[];
};

export function WarrantyClaimEditor({
  orderId,
  orderNumber,
  claim,
  tasks,
  order = {},
  lineClaimedElsewhere,
  access,
  claims = [],
}: WarrantyClaimEditorProps) {
  const { t } = useTranslation("workshop");
  const promisedMessage = usePromisedAmountMessage();

  const statusChangeLabel = (status: Exclude<WarrantyClaimStatus, "DRAFT">) => {
    const key: Record<
      Exclude<WarrantyClaimStatus, "DRAFT">,
      | 'warranty.editor.statusSubmitted'
      | 'warranty.editor.statusApproved'
      | 'warranty.editor.statusRejected'
      | 'warranty.editor.statusClosed'
    > = {
      SUBMITTED_EXTERNALLY: 'warranty.editor.statusSubmitted',
      APPROVED: 'warranty.editor.statusApproved',
      REJECTED: 'warranty.editor.statusRejected',
      CLOSED: 'warranty.editor.statusClosed',
    }
    return t(key[status])
  }
  const saving = useClaimSaving(orderId, claim);
  const { draft, setDraft, savedDraftRef, latestDraftRef } = saving;
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [decisionOutcome, setDecisionOutcome] = useState<WarrantyClaimDecisionOutcome | null>(null);
  const [closeConfirmOpen, setCloseConfirmOpen] = useState(false);

  const rows = useMemo(() => buildClaimLineRows(tasks, claim.lines), [tasks, claim.lines]);
  const contentEditable = isWarrantyClaimContentEditable(claim.status);
  const metadataEditable = isWarrantyClaimMetadataEditable(claim.status);
  const amount = parseClaimedAmount(draft.claimedAmount);
  const selectedCents = selectedNetCents(rows, draft.lineItemIds);
  const hasCancelledLine = rows.some(
    (row) => row.cancelledOnOrder && draft.lineItemIds.includes(row.id),
  );
  const deletion = useDeleteWarrantyClaimDraft(orderId, claim.id);
  const aftercare = useClaimAftercare(orderId, claim.id);
  const isBusy = busyAction !== null || deletion.isDeleting || aftercare.isPending;
  const isSavingDecision = decisionOutcome !== null && busyAction === decisionOutcome;
  // Locked while a status change or a decision is in flight, so an edit cannot be sent to a claim that is about to lock.
  const contentLocked = !contentEditable || isBusy;
  const metadataLocked = !metadataEditable || isBusy;

  // The diff is taken when a save runs, against the last draft the API acknowledged. The draft is read then
  // too: since this save was queued, an import or a reload may have changed fields (AUT-4236).
  const sendDraft = async () => {
    const acknowledged = savedDraftRef.current;
    const current = latestDraftRef.current;
    // An amount the server would refuse stays out, like an unreadable claimed amount.
    const sendable = draftPromisedAmountIssue(claim, current.approvedAmount)
      ? { ...current, approvedAmount: acknowledged.approvedAmount }
      : current;
    const payload = buildClaimPatch(acknowledged, sendable);
    if (!payload) return;
    await saving.send(payload);
    // An amount that cannot be read is left out of the payload, so the acknowledged amount stays the old one.
    savedDraftRef.current = parseClaimedAmount(sendable.claimedAmount).valid
      ? sendable
      : { ...sendable, claimedAmount: acknowledged.claimedAmount };
  };

  // Saves run one after another, so a slow earlier save cannot land after a newer one.
  const saveQueueRef = useRef<Promise<void>>(Promise.resolve());
  const persistDraft = (): Promise<void> => {
    const run = saveQueueRef.current.then(sendDraft);
    saveQueueRef.current = run.catch(() => undefined);
    return run;
  };

  const { saveStatus, triggerAutoSave, clearPendingSave } = useDebouncedAutoSave<WarrantyClaimDraft>({
    save: persistDraft,
    // This editor saves on unmount itself (below).
    saveOnLeave: false,
    // A refused save shows the notice instead of a toast.
    onError: (error) => {
      if (!saving.isHeld()) toast.error(getErrorMessage(error, t("warranty.editor.saveFailed")));
    },
  });

  usePromisedAmountSync(claim, savedDraftRef, latestDraftRef, saving.baseRef, setDraft);

  const updateDraft = (patch: Partial<WarrantyClaimDraft>) => {
    const next = { ...latestDraftRef.current, ...patch };
    saving.show(next);
    void triggerAutoSave(next);
  };

  /**
   * Saves the pending edits now. Returns false when they did not save, and then the caller must not
   * go on: a status change or a PDF would otherwise use a version that lacks the edits.
   */
  const flushPendingChanges = async (): Promise<boolean> => {
    if (holdsForInvalidDate()) return false;
    clearPendingSave();
    const snapshot = latestDraftRef.current;
    if (!parseClaimedAmount(snapshot.claimedAmount).valid) {
      toast.error(t("warranty.editor.fixAmount"));
      return false;
    }
    const promised = promisedMessage(draftPromisedAmountIssue(claim, snapshot.approvedAmount), claim.claimedAmountNet);
    if (promised) {
      toast.error(promised);
      return false;
    }
    try {
      await persistDraft();
      return true;
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t("warranty.editor.saveFailed")));
      return false;
    }
  };

  // The autosave timer is cleared when the editor unmounts, for example when the advisor picks another
  // claim within 750 ms. Save what is still waiting here instead. The request outlives the component.
  const saveOnUnmount = useRef<() => void>(() => undefined);
  useEffect(() => {
    saveOnUnmount.current = () => {
      // A refused draft is kept for the next editor of this claim; there is nothing to send.
      if (saving.isHeld()) return;
      const snapshot = latestDraftRef.current;
      // The save leaves an amount that cannot be read out, so the other edits still go through. The
      // advisor is told, because this editor is gone and cannot show the field error any more.
      if (!parseClaimedAmount(snapshot.claimedAmount).valid) {
        toast.error(t("warranty.editor.amountUnreadable"));
      }
      const promised = promisedMessage(draftPromisedAmountIssue(claim, snapshot.approvedAmount), claim.claimedAmountNet);
      if (promised) toast.error(promised);
      persistDraft().catch((error: unknown) => {
        toast.error(getErrorMessage(error, t("warranty.editor.saveFailed")));
      });
    };
  });
  const { isDiscarded } = deletion;
  useEffect(
    () => () => {
      if (!isDiscarded.current) saveOnUnmount.current();
    },
    [isDiscarded],
  );

  const deleteDraft = () =>
    deletion.confirm({
      stop: () => {
        clearPendingSave();
        return saveQueueRef.current;
      },
      resume: () => void triggerAutoSave(latestDraftRef.current),
    });

  const toggleLine = (lineId: string, checked: boolean) => {
    const current = latestDraftRef.current.lineItemIds.filter((id) => id !== lineId);
    updateDraft({ lineItemIds: checked ? [...current, lineId] : current });
  };

  const changeStatus = async (
    status: Exclude<WarrantyClaimStatus, "DRAFT">,
    extra: Pick<
      UpdateWarrantyClaimPayload,
      "decisionDate" | "decisionNote" | "externalReference" | "approvedAmountNet" | "differenceBearer"
    > = {},
  ): Promise<boolean> => {
    setBusyAction(status);
    dropFieldAmountsFor(extra, savedDraftRef, latestDraftRef, setDraft);
    try {
      const saved = await flushPendingChanges();
      if (!saved) return false;
      await saving.send({ status, ...extra });
      const partly =
        status === "APPROVED" &&
        extra.approvedAmountNet != null &&
        extra.approvedAmountNet < Number(claim.claimedAmountNet);
      const label = partly ? t("warranty.editor.statusPartlyApproved") : statusChangeLabel(status);
      toast.success(t("warranty.editor.statusChanged", { status: label }));
      return true;
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t("warranty.editor.updateStatusFailed")));
      return false;
    } finally {
      // Refused as outdated: what the dialog asked for stays in the form, and the notice takes over.
      if (saving.isHeld()) {
        saving.keepRefused(dialogDraft(extra));
        setDecisionOutcome(null);
        claimBrand.setSubmitOpen(false);
      }
      setBusyAction(null);
    }
  };

  const handleDecision = async (values: WarrantyClaimDecisionValues) => {
    if (!decisionOutcome) return;
    const saved = await changeStatus(decisionOutcome, values);
    if (saved) setDecisionOutcome(null);
  };

  const handlePrint = async () => {
    setBusyAction("PDF");
    const toastId = toast.loading(t("warranty.editor.pdfLoading"));
    try {
      const saved = await flushPendingChanges();
      if (!saved) {
        toast.dismiss(toastId);
        return;
      }
      const blob = await downloadWarrantyClaimPdf(orderId, claim.id);
      triggerBlobDownload(blob, warrantyClaimPdfFileName(claim, orderNumber));
      toast.success(t("warranty.editor.pdfDownloaded"), { id: toastId });
    } catch (error: unknown) {
      toast.error(getErrorMessage(error, t("warranty.editor.pdfFailed")), { id: toastId });
    } finally {
      setBusyAction(null);
    }
  };

  const payer = useClaimPayer({ orderId, claim, tasks, order });
  const claimBrand = useClaimBrand(orderId, claim, flushPendingChanges, (externalReference) => {
    // The number goes with the status change, so the draft must not send its older one afterwards.
    if (externalReference !== undefined) updateDraft({ externalReference });
    return changeStatus("SUBMITTED_EXTERNALLY", externalReference === undefined ? {} : { externalReference });
  });

  const { buttonProps: claimActionButtonProps, submitBlockedReason } = useWarrantyClaimActions({
    orderId,
    claim,
    access,
    isBusy,
    draft,
    hasCancelledLine,
    handlers: {
      print: () => void handlePrint(),
      submit: claimBrand.submit,
      approve: () => setDecisionOutcome("APPROVED"),
      reject: () => setDecisionOutcome("REJECTED"),
      close: () => setCloseConfirmOpen(true),
      delete: () => deletion.setOpen(true),
      ...aftercare.handlers,
      useLinesTotal: () => updateDraft({ claimedAmount: (selectedCents / 100).toFixed(2) }),
      ...claimBrand.handlers,
      ...payer.handlers,
    },
  });

  const statusNotice = !contentEditable
    ? claim.status === "CLOSED"
      ? t("warranty.editor.closedReadOnly")
      : t("warranty.editor.lockedAfterSubmit")
    : null;

  return (
    <section aria-labelledby="warranty-claim-heading" className="space-y-6">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id="warranty-claim-heading" className="text-lg font-semibold tracking-tight">
              {t("warranty.editor.heading", { type: warrantyClaimTypeLabel(claim.type) })}
            </h2>
            <ClaimStatusBadges claim={claim} />
          </div>
          <p className="text-sm text-muted-foreground">
            {t("warranty.editor.orderMeta", { orderNumber })}
            {claim.submittedAt
              ? t("warranty.editor.submitted", { date: formatDate(claim.submittedAt) })
              : ""}
            {claim.closedAt ? t("warranty.editor.closed", { date: formatDate(claim.closedAt) }) : ""}
          </p>
          <ClaimDifference claim={claim} />
          <ClaimRefileLinks claim={claim} claims={claims} />
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <div className="flex flex-wrap items-center justify-end gap-2">
            <DocumentSaveIndicator status={contentEditable || metadataEditable ? saveStatus : "idle"} />
            <WarrantyClaimStatusActions
              claim={claim}
              isBusy={isBusy}
              submitBlockedReason={submitBlockedReason}
              buttonProps={claimActionButtonProps}
            />
          </div>
          <WarrantyClaimSubmitReason claim={claim} reason={submitBlockedReason} />
        </div>
      </div>

      <ClaimPayerPanel claim={claim} payer={payer} buttonProps={claimActionButtonProps} />
      {payer.dialog}

      <ClaimStaleNotice
        stale={saving.stale}
        mine={draft}
        rows={rows}
        // Through the autosave, so the indicator of the refused save follows this one.
        onSave={() => void triggerAutoSave(latestDraftRef.current, { immediate: true })}
      />

      {statusNotice && <p className="rounded-md bg-muted/50 px-4 py-3 text-sm text-muted-foreground">{statusNotice}</p>}

      <div className="grid gap-6 lg:grid-cols-2">
        <div className="space-y-5">
          <WarrantyClaimTypeField
            id="warranty-claim-type"
            label={t("warranty.editor.claimType")}
            ariaLabel={t("warranty.editor.claimTypeAria")}
            value={draft.type}
            onChange={(type) => updateDraft({ type })}
            disabled={contentLocked}
          />

          <div className="space-y-1.5">
            <Label htmlFor="warranty-claim-complaint">{t("warranty.editor.complaint")}</Label>
            <Textarea
              id="warranty-claim-complaint"
              className={TEXTAREA_CLASS_NAME}
              value={draft.complaint}
              maxLength={4000}
              disabled={contentLocked}
              onChange={(event) => updateDraft({ complaint: event.target.value })}
              placeholder={t("warranty.editor.complaintPlaceholder")}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="warranty-claim-cause">{t("warranty.editor.cause")}</Label>
            <Textarea
              id="warranty-claim-cause"
              className={TEXTAREA_CLASS_NAME}
              value={draft.causeCorrection}
              maxLength={4000}
              disabled={contentLocked}
              onChange={(event) => updateDraft({ causeCorrection: event.target.value })}
              placeholder={t("warranty.editor.causePlaceholder")}
            />
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="warranty-claim-amount">{t("warranty.editor.amountLabel")}</Label>
            <div className="flex items-center gap-2">
              <Input
                id="warranty-claim-amount"
                inputMode="decimal"
                className="tabular-nums"
                value={draft.claimedAmount}
                disabled={contentLocked}
                aria-invalid={!amount.valid}
                aria-describedby={amount.valid ? undefined : "warranty-claim-amount-error"}
                onChange={(event) => updateDraft({ claimedAmount: event.target.value })}
                placeholder={t("warranty.editor.amountPlaceholder")}
              />
              <RegistryActionByIdButton
                {...claimActionButtonProps}
                actionId={warrantyClaimActionId(ENTITY_ACTION_IDS.warrantyClaimUseLinesTotal, claim.id)}
                whenUnavailable="disable"
                variant="ghost"
                size="sm"
                disabled={contentLocked || draft.lineItemIds.length === 0}
                label={t("warranty.editor.useLinesTotal")}
              />
            </div>
            {!amount.valid && (
              <p id="warranty-claim-amount-error" role="alert" className="text-sm text-destructive">
                {t("warranty.editor.amountInvalid")}
              </p>
            )}
          </div>

          <ClaimPromisedAmount
            claim={claim}
            draft={draft}
            forBrand={Boolean(claimBrand.brand)}
            disabled={metadataLocked}
            onChange={updateDraft}
          />
        </div>

        <div className="space-y-5">
          <fieldset className="space-y-1.5">
            <legend className="text-sm font-medium leading-none">{t("warranty.editor.affectedLines")}</legend>
            {rows.length === 0 ? (
              <Empty className="border p-4 md:p-4">
                <EmptyDescription>{t("warranty.editor.noLines")}</EmptyDescription>
              </Empty>
            ) : (
              <ul className="max-h-72 divide-y overflow-y-auto rounded-md border">
                {rows.map((row) => {
                  const claimedBy = lineClaimedElsewhere.get(row.id);
                  const checked = draft.lineItemIds.includes(row.id);
                  const disabled =
                    contentLocked || (!checked && (Boolean(claimedBy) || row.cancelledOnOrder));
                  return (
                    <li key={row.id} className="flex items-start gap-3 px-3 py-2.5">
                      <Checkbox
                        id={`warranty-line-${row.id}`}
                        className="mt-1"
                        checked={checked}
                        disabled={disabled}
                        onCheckedChange={(value) => toggleLine(row.id, value === true)}
                      />
                      <label htmlFor={`warranty-line-${row.id}`} className="flex-1 space-y-0.5 text-sm">
                        <span className="block font-medium text-foreground">
                          {row.itemNo} · {row.description}
                        </span>
                        <span className="block text-muted-foreground">
                          {row.type === "LABOR"
                            ? t("warranty.editor.lineTypeLabor")
                            : t("warranty.editor.lineTypePart")}
                          {row.taskTitle ? ` · ${row.taskTitle}` : ""} · {row.quantity} ×{" "}
                          {formatEur(row.unitPrice)} = {formatEur(row.netCents / 100)}
                        </span>
                        {row.cancelledOnOrder && (
                          <span className="block text-xs text-destructive">
                            {t("warranty.editor.cancelledOnOrder")}
                          </span>
                        )}
                        {claimedBy && !checked && (
                          <span className="block text-xs text-warning">
                            {t("warranty.editor.alreadyOn", { claim: claimedBy })}
                          </span>
                        )}
                      </label>
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="text-sm text-muted-foreground">
              {t("warranty.editor.selectedLinesNet")}{" "}
              <span className="font-medium tabular-nums">{formatEur(selectedCents / 100)}</span>
            </p>
          </fieldset>

          <div className="space-y-1.5">
            <Label htmlFor="warranty-claim-reference">{t("warranty.editor.oemReference")}</Label>
            <Input
              id="warranty-claim-reference"
              value={draft.externalReference}
              maxLength={120}
              disabled={metadataLocked}
              onChange={(event) => updateDraft({ externalReference: event.target.value })}
              placeholder={t("warranty.editor.oemReferencePlaceholder")}
            />
          </div>

          <WarrantyClaimDeadlineFields
            status={claim.status}
            submitByDate={draft.submitByDate}
            followUpDate={draft.followUpDate}
            disabled={metadataLocked}
            onChange={updateDraft}
          />

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="warranty-claim-decision-date">{t("warranty.editor.decisionDate")}</Label>
              <DateField
                id="warranty-claim-decision-date"
                value={draft.decisionDate}
                disabled={metadataLocked}
                onChange={(decisionDate) => updateDraft({ decisionDate })}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="warranty-claim-decision-note">{t("warranty.editor.decisionNote")}</Label>
              <Input
                id="warranty-claim-decision-note"
                value={draft.decisionNote}
                maxLength={2000}
                disabled={metadataLocked}
                onChange={(event) => updateDraft({ decisionNote: event.target.value })}
              />
            </div>
          </div>
        </div>
      </div>

      <ClaimDocuments orderId={orderId} orderNumber={orderNumber} claim={claim} access={access} />

      <ClaimInvoices invoices={claim.invoices} />

      <ClaimBrandSection
        claim={claim}
        claimBrand={claimBrand}
        draft={draft}
        locked={contentLocked}
        busyAction={busyAction}
        isBusy={isBusy}
        buttonProps={claimActionButtonProps}
        onChange={updateDraft}
      />

      <WarrantyClaimDecisionDialog
        key={decisionOutcome ?? "closed"}
        outcome={decisionOutcome}
        initialDecisionDate={draft.decisionDate}
        initialDecisionNote={draft.decisionNote}
        claimType={claim.type}
        claimedAmount={claim.claimedAmountNet}
        initialApprovedAmount={draft.approvedAmount}
        initialBearer={draft.differenceBearer}
        isSubmitting={isSavingDecision}
        onOpenChange={(open) => {
          if (open) return;
          // Closing mid-save would drop the entries, so the close is refused and the advisor is told why.
          if (isSavingDecision) {
            toast.message(t("warranty.editor.decisionSaving"));
            return;
          }
          setDecisionOutcome(null);
        }}
        onConfirm={(values) => void handleDecision(values)}
      />

      <ClaimAftercareDialogs aftercare={aftercare} claimType={claim.type} save={flushPendingChanges} />

      <DeleteWarrantyClaimDialog
        open={deletion.open}
        isDeleting={deletion.isDeleting}
        reopensRejected={Boolean(claim.refiledFromClaimId)}
        onOpenChange={deletion.setOpen}
        onConfirm={() => void deleteDraft()}
      />

      <CloseWarrantyClaimDialog
        open={closeConfirmOpen}
        onOpenChange={setCloseConfirmOpen}
        claim={claim}
        bearer={draft.differenceBearer}
        isClosing={busyAction === "CLOSED"}
        onConfirm={() => changeStatus("CLOSED")}
      />
    </section>
  );
}
