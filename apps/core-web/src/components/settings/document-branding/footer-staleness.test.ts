import { describe, expect, it } from "vitest";
import { outdatedFooterValues, sellerFooterValues } from "./footer-staleness";

const entity = {
  id: "e1",
  name: "Default Workshop",
  address_street: "Mariahilfer Straße 99",
  address_zip: "1010",
  address_city: "Wien",
  vat_id: "ATU12345678",
};
const replaced = ["Hauptstraße 1"];

describe("outdatedFooterValues", () => {
  it.each([
    ["old street in the footer", "Default Workshop · Hauptstraße 1 · 1010 Wien · UID ATU12345678", true],
    ["new street in the footer", "Default Workshop · Mariahilfer Straße 99 · 1010 Wien", false],
    ["name only", "Default Workshop – Ihr Meisterbetrieb seit 1990", false],
    ["name and UID without address", "Default Workshop · UID ATU12345678", false],
    ["name and city", "Default Workshop · 1010 Wien", false],
    ["empty footer", "", false],
  ])("%s", (_label, footer, expected) => {
    expect(outdatedFooterValues(footer, replaced, entity).length > 0).toBe(expected);
  });

  it("ignores a replaced value that is current again", () => {
    expect(
      outdatedFooterValues("Hauptstraße 1", replaced, { ...entity, address_street: "Hauptstraße 1" }),
    ).toEqual([]);
  });

  it("ignores partial intermediate edits", () => {
    expect(outdatedFooterValues("Default Workshop · Hauptstraße 1", ["Haupt"], entity)).toEqual([]);
  });
});

describe("sellerFooterValues", () => {
  it("builds name, street, zip city and UID", () => {
    expect(sellerFooterValues(entity)).toEqual([
      "Default Workshop",
      "Mariahilfer Straße 99",
      "1010 Wien",
      "ATU12345678",
    ]);
  });
});
