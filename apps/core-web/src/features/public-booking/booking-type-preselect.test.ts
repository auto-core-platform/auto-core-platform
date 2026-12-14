import { describe, expect, it } from "vitest";

import type { PublicBookingProfile } from "@/api/public-online-booking";

import { preselectedBookingTypeId } from "./booking-type-preselect";

const profile = {
  appointmentTypes: [
    { id: "type-service", name: "Service", durationMinutes: 120 },
    { id: "type-tyre", name: "Reifenwechsel", durationMinutes: 30 },
  ],
} as unknown as PublicBookingProfile;

describe("preselectedBookingTypeId (AUT-2100)", () => {
  it("returns the offered type named in the link", () => {
    expect(preselectedBookingTypeId("?type=type-tyre", profile)).toBe(
      "type-tyre",
    );
  });

  it.each(["", "?type=unknown", "?type=", "?other=type-tyre"])(
    "returns null for %p",
    (search) => {
      expect(preselectedBookingTypeId(search, profile)).toBeNull();
    },
  );
});
