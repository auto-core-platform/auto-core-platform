import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type { DocumentBrandTheme } from "@/api/document-branding";
import {
  hasDocumentBrandThemeFieldErrors,
  validateDocumentBrandThemeFields,
} from "@/api/document-branding-theme-validation";
import { useDebouncedAutoSave } from "@/hooks/useDebouncedAutoSave";
import { getErrorMessage, getErrorStatus } from "@/lib/error-utils";
import type { BrandThemeState } from "./use-brand-theme-state";

/**
 * Stores valid theme edits as the draft and remembers why storing failed. A revision conflict pauses the autosave
 * until the user chose which version wins.
 */
export function useBrandingAutoSave(
  themeState: BrandThemeState,
  {
    entityActive,
    decorativeTextMaxCodePoints,
  }: { entityActive: boolean; decorativeTextMaxCodePoints: number },
) {
  const { t } = useTranslation("settings");
  const { theme, differsFromSaved, markStored, storeDraft } = themeState;
  const [draftError, setDraftError] = React.useState<string | null>(null);
  const [revisionConflict, setRevisionConflict] = React.useState(false);

  const clearDraftFailure = React.useCallback(() => {
    setDraftError(null);
    setRevisionConflict(false);
  }, []);

  const reportDraftFailure = React.useCallback(
    (failure: unknown, fallback: string) => {
      const message = getErrorMessage(failure, fallback);
      setDraftError(message);
      toast.error(t("documentBranding.toast.saveFailed"), {
        description: message,
      });
    },
    [t],
  );

  const save = React.useCallback(
    async (snapshot: DocumentBrandTheme, signal: AbortSignal) => {
      const updated = await storeDraft(snapshot, { signal });
      markStored(updated.revision, updated.draftTheme);
      clearDraftFailure();
    },
    [clearDraftFailure, markStored, storeDraft],
  );

  const {
    saveStatus,
    triggerAutoSave,
    clearPendingSave,
    abortInFlightSave,
    markIdle,
    markSaved,
  } = useDebouncedAutoSave({
    enabled: Boolean(theme) && entityActive && !revisionConflict,
    debounceMs: 750,
    save,
    shouldSave: (snapshot) =>
      !hasDocumentBrandThemeFieldErrors(
        validateDocumentBrandThemeFields(snapshot, decorativeTextMaxCodePoints),
      ) && differsFromSaved(snapshot),
    onError: (saveError) => {
      if (getErrorStatus(saveError) === 409) {
        setRevisionConflict(true);
      }
      reportDraftFailure(
        saveError,
        t("documentBranding.toast.draftValidationFallback"),
      );
    },
  });

  return {
    saveStatus,
    triggerAutoSave,
    clearPendingSave,
    abortInFlightSave,
    markIdle,
    markSaved,
    draftError,
    setDraftError,
    revisionConflict,
    clearDraftFailure,
    reportDraftFailure,
  };
}

export type BrandingAutoSave = ReturnType<typeof useBrandingAutoSave>;
