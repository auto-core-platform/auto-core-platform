import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import type { BrandingActions } from "./use-branding-actions";

type BrandingActionBarProps = {
  entityActive: boolean;
  hasStoredDraft: boolean;
  canConfirm: boolean;
  isPreparingPreview: boolean;
  onPreview: () => void;
  actions: BrandingActions;
};

/** Preview, confirm, discard and reset, for the draft as a whole. */
export function BrandingActionBar({
  entityActive,
  hasStoredDraft,
  canConfirm,
  isPreparingPreview,
  onPreview,
  actions,
}: BrandingActionBarProps) {
  const { t } = useTranslation("settings");
  return (
    <div className="flex flex-wrap items-center gap-2">
      <Button
        type="button"
        variant="outline"
        disabled={!entityActive || isPreparingPreview}
        onClick={onPreview}
      >
        {isPreparingPreview
          ? t("documentBranding.actions.preparingPreview")
          : t("documentBranding.actions.previewSample")}
      </Button>
      <Button
        type="button"
        disabled={!canConfirm}
        onClick={() => void actions.confirmDraft()}
      >
        {actions.isConfirming
          ? t("documentBranding.actions.confirming")
          : t("documentBranding.actions.confirm")}
      </Button>
      {hasStoredDraft ? (
        <Button
          type="button"
          variant="outline"
          disabled={!entityActive || actions.isDiscarding}
          onClick={() => void actions.discardDraft()}
        >
          {actions.isDiscarding
            ? t("documentBranding.actions.discarding")
            : t("documentBranding.actions.discardDraft")}
        </Button>
      ) : null}
      <Button
        type="button"
        variant="outline"
        disabled={!entityActive || actions.isResetting}
        onClick={() => void actions.resetToDefaults()}
      >
        {actions.isResetting
          ? t("documentBranding.actions.resetting")
          : t("documentBranding.actions.confirmDefaults")}
      </Button>
    </div>
  );
}
