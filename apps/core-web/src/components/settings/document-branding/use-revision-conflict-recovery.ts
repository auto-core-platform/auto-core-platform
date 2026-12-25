import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import type {
  DocumentBrandProfile,
  useDocumentBrandProfile,
} from "@/api/document-branding";
import { getErrorMessage } from "@/lib/error-utils";
import type { BrandThemeState } from "./use-brand-theme-state";
import type { BrandingAutoSave } from "./use-branding-autosave";

/**
 * The two ways out of a revision conflict: take the newest server version, or store the local edits on top of it.
 */
export function useRevisionConflictRecovery(
  entityId: string,
  refetchProfile: ReturnType<typeof useDocumentBrandProfile>["refetch"],
  themeState: BrandThemeState,
  autoSave: BrandingAutoSave,
) {
  const { t } = useTranslation("settings");
  const { theme } = themeState;
  const { revisionConflict, triggerAutoSave } = autoSave;
  const entityIdRef = React.useRef(entityId);
  const recoveryRequestRef = React.useRef(0);
  const [reapplyingConflict, setReapplyingConflict] = React.useState(false);
  const [needsPostConflictAutosave, setNeedsPostConflictAutosave] =
    React.useState(false);

  React.useEffect(() => {
    entityIdRef.current = entityId;
  }, [entityId]);

  // Edits typed while the local version was being stored are saved once the autosave runs again.
  React.useEffect(() => {
    if (
      !needsPostConflictAutosave ||
      revisionConflict ||
      reapplyingConflict ||
      !theme
    ) {
      return;
    }
    setNeedsPostConflictAutosave(false);
    void triggerAutoSave(theme);
  }, [
    needsPostConflictAutosave,
    revisionConflict,
    reapplyingConflict,
    theme,
    triggerAutoSave,
  ]);

  const cancelRecovery = React.useCallback(() => {
    recoveryRequestRef.current += 1;
    setReapplyingConflict(false);
    setNeedsPostConflictAutosave(false);
  }, []);

  /**
   * Shared prologue of both recovery paths: cancel the pending save, read the newest profile and
   * hand it to the caller, dropping the result once the entity changed or a newer recovery started.
   */
  const recoverLatestProfile = async (
    onProfileUnavailable: (error: unknown) => void,
    onLatestProfile: (
      latest: DocumentBrandProfile,
      isCurrent: () => boolean,
    ) => Promise<void>,
  ) => {
    const requestId = ++recoveryRequestRef.current;
    const isCurrent = () =>
      requestId === recoveryRequestRef.current &&
      entityIdRef.current === entityId;
    setReapplyingConflict(true);
    autoSave.clearPendingSave();
    autoSave.abortInFlightSave();
    try {
      const result = await refetchProfile();
      if (!isCurrent()) return;
      if (!result.isSuccess || !result.data) {
        onProfileUnavailable(result.error);
        return;
      }
      await onLatestProfile(result.data, isCurrent);
    } finally {
      if (isCurrent()) {
        setReapplyingConflict(false);
      }
    }
  };

  const reloadLatestBranding = () =>
    recoverLatestProfile(
      (error) => {
        const message = getErrorMessage(
          error,
          t("documentBranding.toast.loadLatestFallback"),
        );
        autoSave.setDraftError(message);
        toast.error(t("documentBranding.toast.reloadFailed"), {
          description: message,
        });
      },
      async (latestProfile) => {
        themeState.adoptProfileTheme(latestProfile);
        autoSave.clearDraftFailure();
        autoSave.markIdle();
        toast.message(t("documentBranding.toast.reloaded"));
      },
    );

  const reapplyEditsOnLatestRevision = async () => {
    const themeToSave = themeState.getLatestTheme();
    if (!themeToSave) return;
    await recoverLatestProfile(
      (error) =>
        autoSave.reportDraftFailure(
          error,
          t("documentBranding.toast.loadLatestFallback"),
        ),
      async (latestProfile, isCurrent) => {
        themeState.setRevision(latestProfile.revision);
        try {
          const updated = await themeState.storeDraft(
            themeState.getLatestTheme() ?? themeToSave,
          );
          if (!isCurrent()) return;
          themeState.markStored(
            updated.revision,
            updated.draftTheme ?? themeState.getLatestTheme() ?? themeToSave,
          );
          autoSave.clearDraftFailure();
          setNeedsPostConflictAutosave(true);
          autoSave.markSaved();
          toast.success(t("documentBranding.toast.reapplied"));
        } catch (reapplyError) {
          if (!isCurrent()) return;
          autoSave.reportDraftFailure(
            reapplyError,
            t("documentBranding.toast.reapplyFallback"),
          );
        }
      },
    );
  };

  return {
    reapplyingConflict,
    reloadLatestBranding,
    reapplyEditsOnLatestRevision,
    cancelRecovery,
  };
}
