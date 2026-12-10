import { describe, expect, it } from "vitest";
import { validateLoanerProtocol } from "./loaner-protocol-validation";

describe("validateLoanerProtocol", () => {
  it("treats empty and whitespace input as missing, not 0", () => {
    expect(validateLoanerProtocol({ odometer: "", fuel: " " })).toEqual({
      odometer: "odometerRequired",
      fuel: "fuelRequired",
    });
  });
  it("accepts an explicit 0", () => {
    expect(validateLoanerProtocol({ odometer: "0", fuel: "0" })).toEqual({});
  });
  it("rejects fuel out of range and negative km", () => {
    expect(validateLoanerProtocol({ odometer: "-1", fuel: "101" })).toEqual({
      odometer: "odometerInvalid",
      fuel: "fuelRange",
    });
  });
  it("rejects decimal km and decimal fuel", () => {
    expect(validateLoanerProtocol({ odometer: "1.5", fuel: "50.5" })).toEqual({
      odometer: "odometerInvalid",
      fuel: "fuelRange",
    });
  });
  it("requires the licence only when it is part of the form", () => {
    expect(
      validateLoanerProtocol({
        odometer: "1",
        fuel: "1",
        licenceChecked: false,
      }),
    ).toEqual({
      licence: "licenceRequired",
    });
  });
  it("rejects a return reading below the hand-over odometer", () => {
    expect(validateLoanerProtocol({ odometer: "17999", fuel: "50", minOdometer: 18000 })).toEqual({
      odometer: "odometerBelowOut",
    });
    expect(validateLoanerProtocol({ odometer: "18000", fuel: "50", minOdometer: 18000 })).toEqual({});
  });
});
