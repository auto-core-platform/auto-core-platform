import { describe, expect, it } from "vitest";
import i18next from "i18next";
import deAgent from "../../../../../locales/de/agent.json";
import enAgent from "../../../../../locales/en/agent.json";
import backendActionTypes from "./known-action-types.json";
import { resolveActionLabel } from "./agent-action-label";

const KNOWN_ACTION_TYPES = [
  "workshop_order.add_line",
  "workshop_order.propose_line",
  "workshop_order.create",
  "workshop_order.complete",
  "workshop_order.mechanic_finding",
  "workshop_order.propose_mechanic_finding",
  "workshop.booking_package",
  "workshop.public_appointment",
  "workshop.media_upload_slot",
  "workshop_estimate.send",
  "estimate.send_customer_message",
  "invoice.create_draft_from_workshop_order",
  "invoice.issue",
  "customer.create",
  "customer.update",
  "vehicle.create",
  "vehicle.update",
  "vehicle_notice.create",
  "sales_order.apply_discount",
  "purchase_order.propose_draft",
  "registration_intake.apply",
  "payment.refund_customer",
];

const tFor = async (lng: "de" | "en") => {
  const instance = i18next.createInstance();
  await instance.init({
    lng,
    resources: { de: { agent: deAgent }, en: { agent: enAgent } },
    ns: ["agent"],
    defaultNS: "agent",
    interpolation: { escapeValue: false },
  });
  return instance.getFixedT(lng, "agent");
};

describe("resolveActionLabel", () => {
  it.each(KNOWN_ACTION_TYPES)(
    "has a DE and EN label for %s that is not the raw type",
    (type) => {
      const key = type.replace(/\./g, "_");
      const de = (
        deAgent.actionTypes as unknown as Record<string, { label: string }>
      )[key]?.label;
      const en = (
        enAgent.actionTypes as unknown as Record<string, { label: string }>
      )[key]?.label;
      expect(de).toBeTruthy();
      expect(en).toBeTruthy();
      expect(de).not.toContain(type);
      expect(en).not.toContain(type);
    },
  );

  it.each(backendActionTypes)(
    "labels backend action type %s in DE and EN",
    (type) => {
      const key = type.replace(/\./g, "_");
      for (const bundle of [deAgent, enAgent]) {
        const entry = (
          bundle.actionTypes as unknown as Record<string, { label?: string }>
        )[key];
        expect(entry?.label, type).toBeTruthy();
        expect(entry?.label).not.toContain(type);
      }
    },
  );

  it("names the order for invoice.finalize in DE and EN", async () => {
    expect(
      resolveActionLabel(await tFor("de"), "invoice.finalize", "WO-2026-0049"),
    ).toBe("Rechnung zu WO-2026-0049 abschließen");
    expect(
      resolveActionLabel(await tFor("en"), "invoice.finalize", "WO-2026-0049"),
    ).toBe("Finalize invoice for WO-2026-0049");
    expect(resolveActionLabel(await tFor("de"), "payment.record")).toBe(
      "Zahlung erfassen",
    );
  });

  it("falls back to the generic label for an unknown type", async () => {
    const t = await tFor("de");
    expect(resolveActionLabel(t, "brand_new.thing")).toBe(
      deAgent.actionTypes.generic,
    );
  });

  it("names the order in EN and DE for line actions", async () => {
    expect(
      resolveActionLabel(await tFor("en"), "workshop_order.add_line", "WO-1"),
    ).toBe("Add line to WO-1");
    expect(
      resolveActionLabel(await tFor("de"), "workshop_order.add_line", "WO-1"),
    ).toBe("Position zu WO-1 hinzufügen");
  });
});
