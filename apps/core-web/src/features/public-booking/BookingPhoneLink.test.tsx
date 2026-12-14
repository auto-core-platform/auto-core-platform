import { describe, expect, it } from "vitest";
import { telHref } from "./BookingPhoneLink";

describe("telHref", () => {
  it.each([
    ["+43 1 234567", "tel:+431234567"],
    [" 01/234 56-7 ", "tel:01234567"],
    ["+43 (0) 660 1234", "tel:+4306601234"],
  ])("%s -> %s", (input, expected) => {
    expect(telHref(input)).toBe(expected);
  });
});
