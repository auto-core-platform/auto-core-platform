import * as React from "react";
import {
  useDocumentBrandProfile,
  type DocumentBrandTheme,
} from "@/api/document-branding";
import type { LegalEntityRecord } from "@/api/site-admin";
import { useBrandThemeState } from "./use-brand-theme-state";
import { useBrandingAutoSave } from "./use-branding-autosave";
import { useRevisionConflictRecovery } from "./use-revision-conflict-recovery";

const DEFAULT_DECORATIVE_TEXT_MAX_CODE_POINTS = 120;

/**
 * The branding draft of one legal entity: loaded from the profile, edited locally, stored by the autosave and
 * recovered after a revision conflict. `onEdit` runs on every edit, before the autosave is scheduled.
 */
export function useBrandingDraft(entity: LegalEntityRecord, onEdit: () => void) {
  const profileQuery = useDocumentBrandProfile(entity.id);
  const profile = profileQuery.data;
  const decorativeTextMaxCodePoints =
    profile?.capabilities.theme.decorativeTextMaxCodePoints ??
    DEFAULT_DECORATIVE_TEXT_MAX_CODE_POINTS;
  const themeState = useBrandThemeState(entity.id, profile);
  const autoSave = useBrandingAutoSave(themeState, {
    entityActive: entity.is_active,
    decorativeTextMaxCodePoints,
  });
  const recovery = useRevisionConflictRecovery(
    entity.id,
    profileQuery.refetch,
    themeState,
    autoSave,
  );

  const { setTheme, clearTheme } = themeState;
  const {
    triggerAutoSave,
    clearPendingSave,
    abortInFlightSave,
    clearDraftFailure,
  } = autoSave;
  const { cancelRecovery } = recovery;

  // Stays below the hooks above: their effects may still schedule a save of the previous entity's theme in the
  // commit that shows another entity, and that save has to be cancelled here.
  const previousEntityIdRef = React.useRef(entity.id);
  React.useEffect(() => {
    if (previousEntityIdRef.current === entity.id) return;
    previousEntityIdRef.current = entity.id;
    cancelRecovery();
    clearPendingSave();
    abortInFlightSave();
    clearTheme();
    clearDraftFailure();
  }, [
    entity.id,
    cancelRecovery,
    clearPendingSave,
    abortInFlightSave,
    clearTheme,
    clearDraftFailure,
  ]);

  const updateTheme = React.useCallback(
    (field: keyof DocumentBrandTheme, value: string | null) => {
      setTheme((current) => {
        if (!current) return current;
        const next = { ...current, [field]: value } as DocumentBrandTheme;
        onEdit();
        void triggerAutoSave(next);
        return next;
      });
    },
    [onEdit, setTheme, triggerAutoSave],
  );

  return {
    profileQuery,
    decorativeTextMaxCodePoints,
    themeState,
    autoSave,
    recovery,
    updateTheme,
  };
}

export type BrandingDraft = ReturnType<typeof useBrandingDraft>;
