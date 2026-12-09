import { describe, expect, it } from "vitest";
import { isFooterTextStale } from "./footer-staleness";

const entity = {
  name: "Default Workshop",
  address_street: "Mariahilfer Straße 99",
  address_zip: "1010",
  address_city: "Wien",
  vat_id: "ATU12345678",
};

describe("isFooterTextStale", () => {
  it("is stale when the street changed after the footer was derived", () => {
    expect(
      isFooterTextStale(
        "Default Workshop · Hauptstraße 1 · 1010 Wien · UID ATU12345678",
        entity,
      ),
    ).toBe(true);
  });
  it("is current when all values are contained", () => {
    expect(
      isFooterTextStale(
        "Default Workshop · Mariahilfer Straße 99 · 1010 Wien · UID ATU12345678",
        entity,
      ),
    ).toBe(false);
  });
  it("ignores empty and unrelated free text", () => {
    expect(isFooterTextStale("", entity)).toBe(false);
    expect(isFooterTextStale("Danke für Ihr Vertrauen", entity)).toBe(false);
  });
});
