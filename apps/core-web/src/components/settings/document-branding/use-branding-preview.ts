import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  usePreviewDocumentBranding,
  type DocumentBrandTheme,
} from "@/api/document-branding";
import type { LegalEntityRecord } from "@/api/site-admin";
import { getErrorMessage } from "@/lib/error-utils";

/** Renders a sample document of the entity's country with a theme that need not be saved yet. */
export function useBrandingPreview(entity: LegalEntityRecord) {
  const { t } = useTranslation("settings");
  const preview = usePreviewDocumentBranding();

  const createPreview = async (theme: DocumentBrandTheme) => {
    try {
      await preview.mutateAsync({
        legalEntityId: entity.id,
        theme,
        sample: entity.country_iso === "AT" ? "AT_STANDARD" : "DE_STANDARD",
      });
    } catch (previewError) {
      toast.error(t("documentBranding.toast.previewFailed"), {
        description: getErrorMessage(
          previewError,
          t("documentBranding.toast.tryAgain"),
        ),
      });
    }
  };

  return {
    sample: preview.data,
    isPreparing: preview.isPending,
    createPreview,
    resetPreview: preview.reset,
  };
}
