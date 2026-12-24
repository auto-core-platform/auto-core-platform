import * as React from "react";
import {
  useSaveDocumentBrandDraft,
  type DocumentBrandProfile,
  type DocumentBrandTheme,
} from "@/api/document-branding";

/**
 * The theme being edited, the theme the server holds, and the profile revision the next write is based on.
 * Loads both themes from the profile once per legal entity; later refetches never replace local edits.
 */
export function useBrandThemeState(
  entityId: string,
  profile: DocumentBrandProfile | undefined,
) {
  const saveDraft = useSaveDocumentBrandDraft();
  const revisionRef = React.useRef(0);
  const loadedEntityIdRef = React.useRef("");
  const themeRef = React.useRef<DocumentBrandTheme | null>(null);
  const [theme, setTheme] = React.useState<DocumentBrandTheme | null>(null);
  const [savedTheme, setSavedTheme] = React.useState<DocumentBrandTheme | null>(
    null,
  );

  const setRevision = React.useCallback((revision: number) => {
    revisionRef.current = revision;
  }, []);
  const getRevision = React.useCallback(() => revisionRef.current, []);
  const getLatestTheme = React.useCallback(() => themeRef.current, []);

  /** The server stored `storedTheme`; edits made in the meantime stay in the form. */
  const markStored = React.useCallback(
    (revision: number, storedTheme: DocumentBrandTheme | null) => {
      revisionRef.current = revision;
      setSavedTheme(storedTheme);
    },
    [],
  );

  /** Replaces the edited theme with a theme the server holds. */
  const adoptTheme = React.useCallback(
    (revision: number, nextTheme: DocumentBrandTheme) => {
      markStored(revision, nextTheme);
      setTheme(nextTheme);
    },
    [markStored],
  );

  const adoptProfileTheme = React.useCallback(
    (nextProfile: DocumentBrandProfile) =>
      adoptTheme(
        nextProfile.revision,
        nextProfile.draftTheme ?? nextProfile.activeTheme,
      ),
    [adoptTheme],
  );

  const clearTheme = React.useCallback(() => {
    setTheme(null);
    setSavedTheme(null);
    loadedEntityIdRef.current = "";
    revisionRef.current = 0;
  }, []);

  React.useEffect(() => {
    if (!profile) return;
    if (loadedEntityIdRef.current !== entityId || theme === null) {
      adoptProfileTheme(profile);
      loadedEntityIdRef.current = entityId;
    }
  }, [adoptProfileTheme, entityId, profile, theme]);

  React.useEffect(() => {
    themeRef.current = theme;
  }, [theme]);

  /** Sends a draft based on the current revision. The caller decides what the answer changes. */
  const storeDraft = React.useCallback(
    (
      draftTheme: DocumentBrandTheme,
      options?: { signal?: AbortSignal; extractionId?: string },
    ) =>
      saveDraft.mutateAsync({
        legalEntityId: entityId,
        expectedRevision: revisionRef.current,
        theme: draftTheme,
        ...options,
      }),
    [entityId, saveDraft],
  );

  return {
    theme,
    setTheme,
    differsFromSaved: (snapshot: DocumentBrandTheme) =>
      JSON.stringify(snapshot) !== JSON.stringify(savedTheme),
    getLatestTheme,
    getRevision,
    setRevision,
    markStored,
    adoptTheme,
    adoptProfileTheme,
    clearTheme,
    storeDraft,
    isStoringDraft: saveDraft.isPending,
  };
}

export type BrandThemeState = ReturnType<typeof useBrandThemeState>;
