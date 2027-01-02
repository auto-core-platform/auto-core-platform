import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { translateEnumWithGenericFallback } from "@/lib/i18n/enum-labels";
import { setSessionInspectionContext } from "@/lib/i18n/inspection-wording";
import { formatVehicleNoticeType } from "@/pages/vehicles/vehicle-notice-model";
import deEnums from "../../../../../locales/de/enums.json";
import { useInspectionTranslation } from "@/lib/i18n/inspection-wording";

describe("HU/AU wording (AUT-4309)", () => {
  afterEach(() => {
    cleanup();
    setSessionInspectionContext(undefined);
  });

  it("WHEN the session turns German THEN texts with a HU/AU variant change and all others stay", () => {
    const { result } = renderHook(() => useInspectionTranslation("vehicles"));
    const austrian = [
      result.current.t("pickerlDue.title"),
      result.current.t("pickerlDue.recordContact"),
    ];

    act(() => setSessionInspectionContext("huAu"));

    expect(austrian).toEqual(["Pickerl fällig", "Kontakt erfassen"]);
    expect(result.current.t("pickerlDue.title")).toBe("HU/AU fällig");
    expect(result.current.t("pickerlDue.recordContact")).toBe(
      "Kontakt erfassen",
    );
    expect(result.current.t("pickerlDue.unknownHint", { count: 2 })).toBe(
      "2 Fahrzeuge ohne HU/AU-Datum",
    );
  });

  it("names the reminder consent and the notice type", () => {
    expect(
      translateEnumWithGenericFallback("consentPurpose", "PICKERL_REMINDER"),
    ).toBe(deEnums.consentPurpose.PICKERL_REMINDER);
    setSessionInspectionContext("huAu");

    expect(
      translateEnumWithGenericFallback("consentPurpose", "PICKERL_REMINDER"),
    ).toBe("HU/AU-Erinnerung");
    expect(formatVehicleNoticeType("HU_AU_DUE")).toBe("HU/AU fällig");
  });
});
