import { useTranslation } from "react-i18next";

/** `tel:` target of a display number: digits and a leading plus only. */
export function telHref(phone: string): string {
  const trimmed = phone.trim();
  const digits = trimmed.replace(/\D/g, "");
  return `tel:${trimmed.startsWith("+") ? "+" : ""}${digits}`;
}

/** The workshop number as a tap target (at least 44px high); nothing when no number is maintained. */
export function BookingPhoneLink({
  phone,
  className,
}: {
  phone: string | null;
  className?: string;
}) {
  const { t } = useTranslation("workshop");
  if (!phone?.trim()) return null;
  return (
    <a
      href={telHref(phone)}
      aria-label={t("publicBooking.callAria", { phone })}
      data-testid="booking-phone-link"
      className={`inline-flex min-h-11 items-center font-medium text-primary underline underline-offset-2 ${className ?? ""}`}
    >
      {phone.trim()}
    </a>
  );
}
