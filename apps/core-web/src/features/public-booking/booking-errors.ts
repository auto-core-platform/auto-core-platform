import { i18n } from "@/lib/i18n";
import { PublicBookingError } from "@/api/public-online-booking";
import { ONLINE_BOOKING_SLOT_TAKEN } from "./booking-codes";

/** Customer-facing text of a failed call: the registered error code first, then the HTTP status, then a generic line. */
export function bookingErrorMessage(error: unknown): string {
  const generic = i18n.t("workshop:publicBooking.errors.default");
  if (!(error instanceof PublicBookingError)) return generic;
  const byCode = error.code
    ? i18n.t(`errors:codes.${error.code}`, { defaultValue: "" })
    : "";
  return (
    byCode ||
    i18n.t(`workshop:publicBooking.errors.${error.status}`, {
      defaultValue: generic,
    })
  );
}

export function isSlotTaken(error: unknown): boolean {
  return (
    error instanceof PublicBookingError &&
    error.status === 409 &&
    error.code === ONLINE_BOOKING_SLOT_TAKEN
  );
}
