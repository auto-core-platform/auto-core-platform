import { describe, expect, it } from "vitest";
import { firstFormIssue, isValidCode } from "./booking-validation";

const CONTACT = {
  name: "Erika Muster",
  email: "erika@example.com",
  plate: "W-1",
  phone: "",
  vehicleLabel: "",
  message: "",
};

describe("firstFormIssue", () => {
  it("reports the first missing field in form order", () => {
    expect(firstFormIssue(null, null, CONTACT)).toBe("type");
    expect(firstFormIssue("t", null, CONTACT)).toBe("slot");
    expect(firstFormIssue("t", "s", { ...CONTACT, name: " " })).toBe("name");
    expect(
      firstFormIssue("t", "s", { ...CONTACT, email: "not-an-email" }),
    ).toBe("email");
    expect(firstFormIssue("t", "s", { ...CONTACT, plate: "" })).toBe("plate");
  });

  it("accepts a complete form without the optional fields", () => {
    expect(firstFormIssue("t", "s", CONTACT)).toBeNull();
  });
});

describe("isValidCode", () => {
  it("needs exactly six digits", () => {
    expect(isValidCode("123456")).toBe(true);
    expect(isValidCode("12345")).toBe(false);
    expect(isValidCode("12345a")).toBe(false);
  });
});
