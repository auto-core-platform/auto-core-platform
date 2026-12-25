import { useTranslation } from "react-i18next";
import {
  useDocumentBrandAsset,
  type DocumentBrandProfile,
} from "@/api/document-branding";
import {
  hasDocumentBrandThemeFieldErrors,
  validateDocumentBrandThemeFields,
} from "@/api/document-branding-theme-validation";
import type { LegalEntityRecord } from "@/api/site-admin";
import { DocumentSaveIndicator } from "@/components/document-save/DocumentSaveIndicator";
import { Button } from "@/components/ui/button";
import { getErrorMessage } from "@/lib/error-utils";
import { BrandingActionBar } from "./BrandingActionBar";
import { BrandingPreview } from "./BrandingPreview";
import {
  outdatedFooterValues,
  useReplacedSellerValues,
} from "./footer-staleness";
import { uploadMaxMiB, uploadTypeLabels } from "./letterhead-source-messages";
import { LetterheadImport } from "./LetterheadImport";
import { LetterheadSourceAsset } from "./LetterheadSourceAsset";
import { LogoField } from "./LogoField";
import { ThemeFields } from "./ThemeFields";
import { useBrandingActions } from "./use-branding-actions";
import { useBrandingDraft } from "./use-branding-draft";
import { useBrandingPreview } from "./use-branding-preview";
import { useLogoUpload } from "./use-logo-upload";

/** The draft's letterhead source once it is validated: only then can suggestions be extracted from it. */
function useExtractionSourceId(
  legalEntityId: string,
  profile: DocumentBrandProfile | undefined,
): string | null {
  const sourceAsset = useDocumentBrandAsset(
    legalEntityId,
    profile?.draftSourceAssetId ?? null,
  );
  if (sourceAsset.data?.state === "READY") return sourceAsset.data.id;
  return profile?.draftSourceAsset?.state === "READY"
    ? profile.draftSourceAssetId
    : null;
}

function StaleFooterNotice() {
  const { t } = useTranslation("settings");
  return (
    <div
      role="status"
      data-testid="brand-footer-stale-hint"
      className="flex flex-wrap items-center gap-2 rounded-md border border-warning/40 bg-warning/10 p-2 text-sm text-warning"
    >
      <span>{t("documentBranding.footerStale.message")}</span>
      <Button
        type="button"
        variant="outline"
        size="sm"
        className="min-h-11"
        onClick={() => document.getElementById("brand-footer-text")?.focus()}
      >
        {t("documentBranding.footerStale.action")}
      </Button>
    </div>
  );
}

function RevisionConflictNotice({
  draftError,
  reapplying,
  canKeepEdits,
  onReload,
  onKeepEdits,
}: {
  draftError: string | null;
  reapplying: boolean;
  canKeepEdits: boolean;
  onReload: () => void;
  onKeepEdits: () => void;
}) {
  const { t } = useTranslation("settings");
  return (
    <div
      role="alert"
      className="space-y-2 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm text-warning"
    >
      <p>
        {t("documentBranding.conflict.message")}
        {draftError ? ` ${draftError}` : ""}
      </p>
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={reapplying}
          onClick={onReload}
        >
          {t("documentBranding.conflict.reload")}
        </Button>
        <Button
          type="button"
          size="sm"
          disabled={reapplying || !canKeepEdits}
          onClick={onKeepEdits}
        >
          {reapplying
            ? t("documentBranding.conflict.reapplying")
            : t("documentBranding.conflict.keep")}
        </Button>
      </div>
    </div>
  );
}

function RevisionStatus({ profile }: { profile: DocumentBrandProfile | undefined }) {
  const { t } = useTranslation("settings");
  return (
    <p role="status" className="text-sm text-muted-foreground">
      {[
        profile?.activeRevision
          ? t("documentBranding.status.activeRevision", {
              revision: profile.activeRevision,
            })
          : t("documentBranding.status.activeDefaults"),
        profile?.draftTheme
          ? t("documentBranding.status.draft")
          : t("documentBranding.status.noDraft"),
      ].join(" · ")}
    </p>
  );
}

export function DocumentBrandingSettings({
  entity,
}: {
  entity: LegalEntityRecord;
}) {
  const { t } = useTranslation("settings");
  const preview = useBrandingPreview(entity);
  const draft = useBrandingDraft(entity, preview.resetPreview);
  const { themeState, autoSave, recovery, updateTheme } = draft;
  const { data: profile, isLoading, error } = draft.profileQuery;
  const uploads = profile?.capabilities.uploads;
  const logoUpload = useLogoUpload(entity.id, uploads, updateTheme);
  const actions = useBrandingActions(entity.id, draft, preview.resetPreview);
  const extractionSourceId = useExtractionSourceId(entity.id, profile);
  const replacedSellerValues = useReplacedSellerValues(entity);

  if (isLoading)
    return (
      <p className="text-sm text-muted-foreground">{t("documentBranding.loading")}</p>
    );
  if (error)
    return (
      <p role="alert" className="text-sm text-destructive">
        {getErrorMessage(error, t("documentBranding.loadFailed"))}
      </p>
    );
  const { theme } = themeState;
  if (!theme) return null;

  const themeFieldErrors = validateDocumentBrandThemeFields(
    theme,
    draft.decorativeTextMaxCodePoints,
  );
  const hasThemeValidationErrors =
    hasDocumentBrandThemeFieldErrors(themeFieldErrors);
  const { draftError, revisionConflict, saveStatus } = autoSave;
  const themeEditingDisabled = !entity.is_active || recovery.reapplyingConflict;
  const extractionAvailable = Boolean(profile?.capabilities.extractionAvailable);
  const hasStoredDraft = Boolean(profile?.draftTheme);
  const footerIsStale =
    outdatedFooterValues(theme.footerText, replacedSellerValues, entity).length > 0;
  const canConfirm =
    entity.is_active &&
    !themeState.isStoringDraft &&
    !actions.isConfirming &&
    saveStatus !== "saving" &&
    !draftError &&
    !revisionConflict &&
    !hasThemeValidationErrors &&
    (hasStoredDraft || themeState.differsFromSaved(theme));

  return (
    <section
      className="space-y-4 rounded-lg border bg-card p-6"
      aria-labelledby="document-branding-title"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="document-branding-title" className="text-lg font-medium">
            {t("documentBranding.title")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t("documentBranding.subtitle")}
          </p>
        </div>
        <DocumentSaveIndicator
          status={hasThemeValidationErrors ? "idle" : saveStatus}
        />
      </div>

      {!entity.is_active ? (
        <p role="status" className="text-sm text-warning">
          {t("documentBranding.inactiveEntity")}
        </p>
      ) : null}

      <div className="grid gap-4 sm:grid-cols-2">
        <LogoField
          legalEntityId={entity.id}
          logoAssetId={theme.logoAssetId}
          hint={
            uploads
              ? t("documentBranding.logo.hint", {
                  types: uploadTypeLabels(uploads.logo.mimeTypes),
                  maxMiB: uploadMaxMiB(uploads.logo.maxBytes),
                })
              : null
          }
          accept={uploads?.logo.accept ?? "image/png,.png"}
          disabled={themeEditingDisabled}
          upload={logoUpload}
          onRemove={() => updateTheme("logoAssetId", null)}
        />
        <LetterheadSourceAsset
          legalEntityId={entity.id}
          entityActive={entity.is_active}
          getExpectedRevision={themeState.getRevision}
          draftSourceAssetId={profile?.draftSourceAssetId ?? null}
          initialAsset={profile?.draftSourceAsset ?? null}
          extractionAvailable={extractionAvailable}
          onProfileUpdated={(updated) => themeState.setRevision(updated.revision)}
        />
        <div className="sm:col-span-2">
          <LetterheadImport
            legalEntityId={entity.id}
            sourceAssetId={extractionSourceId}
            expectedRevision={profile?.revision ?? 0}
            enabled={extractionAvailable && !themeEditingDisabled}
            onApply={actions.applyProposal}
          />
        </div>
        <ThemeFields
          theme={theme}
          errors={themeFieldErrors}
          decorativeTextMaxCodePoints={draft.decorativeTextMaxCodePoints}
          disabled={themeEditingDisabled}
          onChange={updateTheme}
          footerNotice={footerIsStale ? <StaleFooterNotice /> : null}
        />
      </div>

      {revisionConflict ? (
        <RevisionConflictNotice
          draftError={draftError}
          reapplying={recovery.reapplyingConflict}
          canKeepEdits={!hasThemeValidationErrors}
          onReload={() => void recovery.reloadLatestBranding()}
          onKeepEdits={() => void recovery.reapplyEditsOnLatestRevision()}
        />
      ) : null}
      {draftError && !revisionConflict ? (
        <p role="alert" className="text-sm text-destructive">
          {t("documentBranding.draftFailed")}
        </p>
      ) : null}
      <RevisionStatus profile={profile} />
      <BrandingActionBar
        entityActive={entity.is_active}
        hasStoredDraft={hasStoredDraft}
        canConfirm={canConfirm}
        isPreparingPreview={preview.isPreparing}
        onPreview={() => void preview.createPreview(theme)}
        actions={actions}
      />
      {preview.sample ? <BrandingPreview sample={preview.sample} /> : null}
    </section>
  );
}
