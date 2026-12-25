import { useTranslation } from "react-i18next";
import { PdfFrame } from "@/components/pdf/PdfFrame";
import { translateEnumWithGenericFallback } from "@/lib/i18n/enum-labels";

/** The rendered sample document in a sandboxed frame, with what may not fit on it. */
export function BrandingPreview({
  sample,
}: {
  sample: { pdf: Blob; warnings: string[] };
}) {
  const { t } = useTranslation("settings");
  return (
    <div className="overflow-hidden rounded-md border">
      {sample.warnings.length > 0 ? (
        <ul
          aria-label={t("documentBranding.preview.warningsAria")}
          className="list-disc px-8 py-3 text-sm text-warning"
        >
          {sample.warnings.map((warning) => (
            <li key={warning}>
              {translateEnumWithGenericFallback(
                "documentBrandPreviewWarning",
                warning,
              )}
            </li>
          ))}
        </ul>
      ) : null}
      <PdfFrame
        pdf={sample.pdf}
        title={t("documentBranding.preview.iframeTitle")}
        className="mx-auto aspect-[210/297] max-w-xl rounded-none border-0"
        testId="document-branding-preview"
      />
    </div>
  );
}
