import { describe, expect, it } from "vitest";

import {
  isHolidayDateTaken,
  needsPastDateConfirmation,
} from "./workshop-holiday-form";

const NOW = new Date("2026-12-13T23:30:00.000Z");

describe("workshop holiday form helpers", () => {
  it("asks for confirmation only for a one-off date before today", () => {
    expect(
      needsPastDateConfirmation("2020-01-01", false, "Europe/Vienna", NOW),
    ).toBe(true);
    expect(
      needsPastDateConfirmation("2026-12-13", false, "Europe/Vienna", NOW),
    ).toBe(true);
    expect(
      needsPastDateConfirmation("2026-12-14", false, "Europe/Vienna", NOW),
    ).toBe(false);
    expect(
      needsPastDateConfirmation("2020-01-01", true, "Europe/Vienna", NOW),
    ).toBe(false);
    expect(needsPastDateConfirmation("", false, "Europe/Vienna", NOW)).toBe(
      false,
    );
  });

  it("recognises the date-taken error code", () => {
    expect(
      isHolidayDateTaken({
        response: {
          status: 409,
          data: { code: "WORKSHOP_HOLIDAY_DATE_TAKEN" },
        },
      }),
    ).toBe(true);
    expect(
      isHolidayDateTaken({
        response: { status: 409, data: { code: "OTHER" } },
      }),
    ).toBe(false);
  });
});
