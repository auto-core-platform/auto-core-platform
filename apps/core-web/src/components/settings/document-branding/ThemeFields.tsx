import * as React from "react";
import { useTranslation } from "react-i18next";
import type { DocumentBrandTheme } from "@/api/document-branding";
import {
  countDecorativeTextCodePoints,
  type DocumentBrandThemeFieldErrors,
} from "@/api/document-branding-theme-validation";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";

function FieldError({ id, message }: { id: string; message: string | undefined }) {
  if (!message) return null;
  return (
    <p id={id} role="alert" className="text-xs text-destructive">
      {message}
    </p>
  );
}

type ColorFieldProps = {
  id: string;
  label: string;
  value: string;
  error: string | undefined;
  disabled: boolean;
  onChange: (color: string) => void;
};

function ColorField({ id, label, value, error, disabled, onChange }: ColorFieldProps) {
  const errorId = `${id}-error`;
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        type="color"
        value={value}
        disabled={disabled}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? errorId : undefined}
        onChange={(event) => onChange(event.target.value.toUpperCase())}
      />
      <FieldError id={errorId} message={error} />
    </div>
  );
}

type BandFieldProps = {
  id: string;
  label: string;
  value: DocumentBrandTheme["headerBand"];
  disabled: boolean;
  onChange: (band: string) => void;
};

function BandField({ id, label, value, disabled, onChange }: BandFieldProps) {
  const { t } = useTranslation("settings");
  return (
    <div className="grid gap-2">
      <Label htmlFor={id}>{label}</Label>
      <Select value={value} disabled={disabled} onValueChange={onChange}>
        <SelectTrigger id={id}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value="none">{t("documentBranding.fields.bandNone")}</SelectItem>
          <SelectItem value="primary">{t("documentBranding.fields.bandPrimary")}</SelectItem>
          <SelectItem value="secondary">{t("documentBranding.fields.bandSecondary")}</SelectItem>
        </SelectContent>
      </Select>
    </div>
  );
}

type DecorativeTextFieldProps = {
  id: string;
  label: string;
  value: string;
  maxCodePoints: number;
  error: string | undefined;
  /** The input or textarea; it carries `id` and is described by `<id>-counter <id>-error`. */
  control: React.ReactNode;
  notice?: React.ReactNode;
};

function DecorativeTextField({
  id,
  label,
  value,
  maxCodePoints,
  error,
  control,
  notice,
}: DecorativeTextFieldProps) {
  return (
    <div className="grid gap-2 sm:col-span-2">
      <div className="flex items-baseline justify-between gap-2">
        <Label htmlFor={id}>{label}</Label>
        <span
          className="text-xs text-muted-foreground"
          aria-live="polite"
          id={`${id}-counter`}
        >
          {countDecorativeTextCodePoints(value)}/{maxCodePoints}
        </span>
      </div>
      {control}
      <FieldError id={`${id}-error`} message={error} />
      {notice}
    </div>
  );
}

type ThemeFieldsProps = {
  theme: DocumentBrandTheme;
  errors: DocumentBrandThemeFieldErrors;
  decorativeTextMaxCodePoints: number;
  disabled: boolean;
  onChange: (field: keyof DocumentBrandTheme, value: string) => void;
  footerNotice: React.ReactNode;
};

/** Colors, bands and decorative texts of the theme, as cells of the surrounding form grid. */
export function ThemeFields({
  theme,
  errors,
  decorativeTextMaxCodePoints,
  disabled,
  onChange,
  footerNotice,
}: ThemeFieldsProps) {
  const { t } = useTranslation("settings");
  return (
    <>
      <ColorField
        id="brand-primary-color"
        label={t("documentBranding.fields.primaryColor")}
        value={theme.primaryColor}
        error={errors.primaryColor}
        disabled={disabled}
        onChange={(color) => onChange("primaryColor", color)}
      />
      <ColorField
        id="brand-secondary-color"
        label={t("documentBranding.fields.secondaryColor")}
        value={theme.secondaryColor}
        error={errors.secondaryColor}
        disabled={disabled}
        onChange={(color) => onChange("secondaryColor", color)}
      />
      <BandField
        id="brand-header-band"
        label={t("documentBranding.fields.headerBand")}
        value={theme.headerBand}
        disabled={disabled}
        onChange={(band) => onChange("headerBand", band)}
      />
      <BandField
        id="brand-footer-band"
        label={t("documentBranding.fields.footerBand")}
        value={theme.footerBand}
        disabled={disabled}
        onChange={(band) => onChange("footerBand", band)}
      />
      <DecorativeTextField
        id="brand-header-text"
        label={t("documentBranding.fields.headerText", {
          max: decorativeTextMaxCodePoints,
        })}
        value={theme.headerText}
        maxCodePoints={decorativeTextMaxCodePoints}
        error={errors.headerText}
        control={
          <Textarea
            id="brand-header-text"
            maxLength={decorativeTextMaxCodePoints}
            rows={2}
            className="w-full rounded-md border border-input px-3 py-2 text-base md:text-sm"
            value={theme.headerText}
            disabled={disabled}
            aria-invalid={Boolean(errors.headerText)}
            aria-describedby="brand-header-text-counter brand-header-text-error"
            onChange={(event) => onChange("headerText", event.target.value)}
          />
        }
      />
      <DecorativeTextField
        id="brand-footer-text"
        label={t("documentBranding.fields.footerText", {
          max: decorativeTextMaxCodePoints,
        })}
        value={theme.footerText}
        maxCodePoints={decorativeTextMaxCodePoints}
        error={errors.footerText}
        control={
          <Input
            id="brand-footer-text"
            maxLength={decorativeTextMaxCodePoints}
            value={theme.footerText}
            disabled={disabled}
            aria-invalid={Boolean(errors.footerText)}
            aria-describedby="brand-footer-text-counter brand-footer-text-error brand-footer-text-placeholders"
            onChange={(event) => onChange("footerText", event.target.value)}
          />
        }
        notice={
          <>
            <p id="brand-footer-text-placeholders" className="text-xs text-muted-foreground">
              {t("documentBranding.footerStale.placeholders")}
            </p>
            {footerNotice}
          </>
        }
      />
    </>
  );
}
