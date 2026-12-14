import type { PublicBookingProfile } from "@/api/public-online-booking";

/**
 * The appointment type named by `?type=<id>` in a booking link (the season-swap reminder links the tyre change type).
 * An id the site does not offer online is ignored, so a stale link falls back to the plain type picker.
 */
export function preselectedBookingTypeId(
  search: string,
  profile: PublicBookingProfile,
): string | null {
  const id = new URLSearchParams(search).get("type");
  return id && profile.appointmentTypes.some((type) => type.id === id)
    ? id
    : null;
}
