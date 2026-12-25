import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  DEFAULT_DOCUMENT_BRAND_THEME,
  useConfirmDocumentBranding,
  useDiscardDocumentBrandDraft,
  type DocumentBrandTheme,
} from "@/api/document-branding";
import { getErrorMessage } from "@/lib/error-utils";
import { generateId } from "@/lib/id";
import type { BrandingDraft } from "./use-branding-draft";

/** What the user does with the draft as a whole: confirm, discard, reset to the defaults or take over a proposal. */
export function useBrandingActions(
  legalEntityId: string,
  { profileQuery, themeState, autoSave }: BrandingDraft,
  resetPreview: () => void,
) {
  const { t } = useTranslation("settings");
  const confirm = useConfirmDocumentBranding("confirm");
  const reset = useConfirmDocumentBranding("reset");
  const discard = useDiscardDocumentBrandDraft();
  const profile = profileQuery.data;
  const { theme } = themeState;

  const reportFailure = (title: string, error: unknown, fallback: string) => {
    toast.error(title, { description: getErrorMessage(error, fallback) });
  };

  const confirmDraft = async () => {
    if (!profile || !theme) return;
    autoSave.clearPendingSave();
    try {
      if (themeState.differsFromSaved(theme)) {
        const draft = await themeState.storeDraft(theme);
        themeState.markStored(draft.revision, draft.draftTheme);
      }
      const updated = await confirm.mutateAsync({
        legalEntityId,
        expectedRevision: themeState.getRevision(),
        idempotencyKey: generateId(),
      });
      themeState.adoptTheme(updated.revision, updated.activeTheme);
      toast.success(t("documentBranding.toast.confirmed"));
    } catch (confirmError) {
      reportFailure(
        t("documentBranding.toast.confirmFailed"),
        confirmError,
        t("documentBranding.toast.reviewDraftFallback"),
      );
    }
  };

  const discardDraft = async () => {
    if (!profile || !window.confirm(t("documentBranding.confirmDiscard"))) return;
    autoSave.clearPendingSave();
    autoSave.abortInFlightSave();
    try {
      const updated = await discard.mutateAsync({
        legalEntityId,
        expectedRevision: themeState.getRevision(),
      });
      themeState.adoptTheme(updated.revision, updated.activeTheme);
      toast.success(t("documentBranding.toast.draftDiscarded"));
    } catch (discardError) {
      reportFailure(
        t("documentBranding.toast.discardFailed"),
        discardError,
        t("documentBranding.toast.reviewRevisionFallback"),
      );
    }
  };

  const resetToDefaults = async () => {
    if (!profile || !window.confirm(t("documentBranding.confirmReset"))) return;
    try {
      const updated = await reset.mutateAsync({
        legalEntityId,
        expectedRevision: themeState.getRevision(),
        idempotencyKey: generateId(),
      });
      themeState.adoptTheme(updated.revision, DEFAULT_DOCUMENT_BRAND_THEME);
      autoSave.markSaved();
      toast.success(t("documentBranding.toast.defaultsConfirmed"));
    } catch (resetError) {
      reportFailure(
        t("documentBranding.toast.defaultsFailed"),
        resetError,
        t("documentBranding.toast.reviewRevisionFallback"),
      );
    }
  };

  const applyProposal = async (
    proposal: DocumentBrandTheme,
    extractionId: string,
  ) => {
    try {
      const updated = await themeState.storeDraft(proposal, { extractionId });
      themeState.adoptTheme(updated.revision, updated.draftTheme ?? proposal);
      autoSave.markSaved();
      autoSave.setDraftError(null);
      resetPreview();
      toast.success(t("documentBranding.toast.suggestionsSaved"), {
        description: t("documentBranding.toast.suggestionsSavedDescription"),
      });
    } catch (applyError) {
      reportFailure(
        t("documentBranding.toast.proposalFailed"),
        applyError,
        t("documentBranding.toast.proposalFallback"),
      );
    }
  };

  return {
    confirmDraft,
    isConfirming: confirm.isPending,
    discardDraft,
    isDiscarding: discard.isPending,
    resetToDefaults,
    isResetting: reset.isPending,
    applyProposal,
  };
}

export type BrandingActions = ReturnType<typeof useBrandingActions>;
