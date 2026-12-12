import { useTranslation } from "react-i18next";

import { useDocumentBrandAsset } from "@/api/document-branding";
import { Button } from "@/components/ui/button";

import { useLetterheadPreviewUrl } from "./use-letterhead-preview-url";

type LogoPreviewProps = {
  legalEntityId: string;
  assetId: string;
  disabled: boolean;
  onReplace: () => void;
  onRemove: () => void;
};

export function LogoPreview({
  legalEntityId,
  assetId,
  disabled,
  onReplace,
  onRemove,
}: LogoPreviewProps) {
  const { t } = useTranslation("settings");
  const asset = useDocumentBrandAsset(legalEntityId, assetId);
  const imageUrl = useLetterheadPreviewUrl(
    `/api/legal-entities/${legalEntityId}/document-branding/assets/${assetId}/content`,
  );
  const name =
    asset.data?.originalFilename?.trim() || t("documentBranding.logo.fallbackName");
  const width = asset.data?.pixelWidth;
  const height = asset.data?.pixelHeight;

  return (
    <div
      className="flex flex-col gap-3 sm:flex-row sm:items-center"
      data-testid="brand-logo-preview"
    >
      <div className="flex h-24 w-40 shrink-0 items-center justify-center rounded-md border bg-muted/30 p-2">
        {imageUrl ? (
          <img
            src={imageUrl}
            alt={t("documentBranding.logo.previewAlt", { name })}
            className="max-h-full max-w-full object-contain"
          />
        ) : null}
      </div>
      <div className="grid min-w-0 gap-1">
        <p className="truncate text-sm font-medium" title={name}>
          {name}
        </p>
        {width && height ? (
          <p className="text-xs text-muted-foreground">
            {t("documentBranding.logo.dimensions", { width, height })}
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="max-sm:min-h-11"
            disabled={disabled}
            onClick={onReplace}
          >
            {t("documentBranding.logo.replace")}
          </Button>
          <Button
            type="button"
            variant="outline"
            size="sm"
            className="max-sm:min-h-11"
            disabled={disabled}
            onClick={onRemove}
          >
            {t("documentBranding.logo.remove")}
          </Button>
        </div>
      </div>
    </div>
  );
}
