import * as React from "react";
import { useTranslation } from "react-i18next";
import { toast } from "sonner";
import {
  useDocumentBrandAsset,
  useUploadDocumentBrandAsset,
  type DocumentBrandProfile,
  type DocumentBrandTheme,
} from "@/api/document-branding";
import { getErrorMessage } from "@/lib/error-utils";
import {
  describeBrandAssetFailure,
  logoInterpolationParams,
  uploadInterpolationParams,
} from "./letterhead-source-messages";

/** Uploads a logo, waits for its validation and then puts the validated asset into the theme. */
export function useLogoUpload(
  legalEntityId: string,
  uploadCapabilities: DocumentBrandProfile["capabilities"]["uploads"] | undefined,
  updateTheme: (field: keyof DocumentBrandTheme, value: string) => void,
) {
  const { t } = useTranslation("settings");
  const assetUpload = useUploadDocumentBrandAsset();
  const [pendingLogoId, setPendingLogoId] = React.useState<string | null>(null);
  const logoAsset = useDocumentBrandAsset(legalEntityId, pendingLogoId);

  const previousEntityIdRef = React.useRef(legalEntityId);
  React.useEffect(() => {
    if (previousEntityIdRef.current === legalEntityId) return;
    previousEntityIdRef.current = legalEntityId;
    setPendingLogoId(null);
  }, [legalEntityId]);

  React.useEffect(() => {
    if (!logoAsset.data || logoAsset.data.state === "QUARANTINED") return;
    if (logoAsset.data.state === "READY") {
      updateTheme("logoAssetId", logoAsset.data.id);
      toast.success(t("documentBranding.toast.logoValidated"));
    } else if (logoAsset.data.state === "REJECTED") {
      toast.error(t("documentBranding.toast.logoRejected"), {
        description: describeBrandAssetFailure(
          logoAsset.data.failureCode,
          t("documentBranding.errors.logoRejected"),
          logoInterpolationParams(uploadCapabilities),
        ),
      });
    }
    setPendingLogoId(null);
  }, [logoAsset.data, uploadCapabilities, t, updateTheme]);

  const uploadLogo = async (file: File | undefined) => {
    if (!file) return;
    try {
      const asset = await assetUpload.mutateAsync({
        legalEntityId,
        purpose: "LOGO",
        file,
      });
      setPendingLogoId(asset.id);
      toast.message(t("documentBranding.toast.logoUploaded"));
    } catch (uploadError) {
      toast.error(t("documentBranding.toast.logoUploadFailed"), {
        description: getErrorMessage(
          uploadError,
          t("documentBranding.errors.uploadFailed"),
          uploadInterpolationParams(uploadCapabilities, "LOGO"),
        ),
      });
    }
  };

  return {
    uploadLogo,
    isUploading: assetUpload.isPending,
    isAwaitingValidation: Boolean(pendingLogoId),
    isQuarantined: logoAsset.data?.state === "QUARANTINED",
    validationTimedOut: logoAsset.pollTimedOut,
    isRefreshingStatus: logoAsset.isFetching,
    refreshStatus: () => void logoAsset.refetch(),
  };
}

export type LogoUpload = ReturnType<typeof useLogoUpload>;
