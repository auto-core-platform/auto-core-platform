import deSettings from "../../../../../locales/de/settings.json";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { MarginRulePreview } from "@/api/types";
import * as marginRulesApi from "@/api/margin-rules";
import {
  MarginRulePreviewCard,
  parseDecimalInput,
} from "./MarginRulePreviewCard";

vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
vi.mock("@/api/margin-rules", () => ({ usePreviewMarginRule: vi.fn() }));

const copy = deSettings.marginRules.preview;
const mutate = vi.fn();

function mockPreview(data?: MarginRulePreview, variables?: { cost: number }) {
  (
    marginRulesApi.usePreviewMarginRule as ReturnType<typeof vi.fn>
  ).mockReturnValue({
    mutate,
    isPending: false,
    data,
    variables,
  });
}

function renderCard() {
  return render(
    <MarginRulePreviewCard
      brands={[{ id: 1, name: "Bosch" }]}
      revenueGroups={[]}
    />,
  );
}

describe("MarginRulePreviewCard", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockPreview();
  });
  afterEach(cleanup);

  it("parses comma and dot decimals", () => {
    expect(parseDecimalInput("12,35")).toBe(12.35);
    expect(parseDecimalInput("")).toBeNull();
    expect(parseDecimalInput("abc")).toBeNull();
  });

  it("sends the sample cost to the server", () => {
    renderCard();
    fireEvent.change(screen.getByLabelText(copy.cost), {
      target: { value: "12,35" },
    });
    fireEvent.click(screen.getByRole("button", { name: copy.submit }));
    expect(mutate).toHaveBeenCalledWith({ cost: 12.35 }, expect.any(Object));
  });

  it("rejects an empty cost without calling the server", () => {
    renderCard();
    fireEvent.click(screen.getByRole("button", { name: copy.submit }));
    expect(screen.getByText(copy.costInvalid)).toBeInTheDocument();
    expect(mutate).not.toHaveBeenCalled();
  });

  it("shows rule, calculation and rounded retail price", () => {
    mockPreview(
      {
        matched: true,
        rule_id: "r1",
        rule_name: "Kleinteile",
        basis: "COST",
        markup_percent: 60,
        raw_price: 19.76,
        rounding: "ROUND_90",
        retail_price: 19.9,
      },
      { cost: 12.35 },
    );
    renderCard();
    const result = screen.getByRole("status");
    expect(result).toHaveTextContent("Kleinteile");
    expect(result).toHaveTextContent("1,60");
    expect(result).toHaveTextContent("19,76");
    expect(result).toHaveTextContent("19,90");
  });

  it("shows the empty state when no rule applies", () => {
    mockPreview({
      matched: false,
      rule_id: null,
      rule_name: null,
      basis: null,
      markup_percent: null,
      raw_price: null,
      rounding: null,
      retail_price: null,
    });
    renderCard();
    expect(screen.getByRole("status")).toHaveTextContent(copy.resultNoRule);
  });
});
