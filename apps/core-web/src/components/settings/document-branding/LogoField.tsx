import * as React from "react";
import { useTranslation } from "react-i18next";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { LogoPreview } from "./LogoPreview";
import type { LogoUpload } from "./use-logo-upload";

type LogoFieldProps = {
  legalEntityId: string;
  logoAssetId: string | null;
  /** Accepted types and size; empty until the profile reports the upload limits. */
  hint: string | null;
  accept: string;
  disabled: boolean;
  upload: LogoUpload;
  onRemove: () => void;
};

export function LogoField({
  legalEntityId,
  logoAssetId,
  hint,
  accept,
  disabled,
  upload,
  onRemove,
}: LogoFieldProps) {
  const { t } = useTranslation("settings");
  const inputRef = React.useRef<HTMLInputElement>(null);

  return (
    <div className="grid gap-2 sm:col-span-2">
      <Label htmlFor="brand-logo">{t("documentBranding.logo.label")}</Label>
      {hint !== null ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
      <Input
        id="brand-logo"
        ref={inputRef}
        type="file"
        accept={accept}
        disabled={disabled || upload.isUploading || upload.isAwaitingValidation}
        onChange={(event) => void upload.uploadLogo(event.target.files?.[0])}
      />
      {logoAssetId ? (
        <LogoPreview
          legalEntityId={legalEntityId}
          assetId={logoAssetId}
          disabled={disabled}
          onReplace={() => inputRef.current?.click()}
          onRemove={onRemove}
        />
      ) : null}
      {upload.isUploading || upload.isQuarantined ? (
        <p role="status" className="text-sm text-muted-foreground">
          {t("documentBranding.logo.uploading")}
        </p>
      ) : null}
      {upload.validationTimedOut ? (
        <Button
          type="button"
          variant="link"
          className="h-auto justify-start px-0"
          disabled={upload.isRefreshingStatus}
          onClick={upload.refreshStatus}
        >
          {t("documentBranding.logo.refreshStatus")}
        </Button>
      ) : null}
    </div>
  );
}
